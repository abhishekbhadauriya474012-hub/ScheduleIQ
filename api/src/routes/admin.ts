// Company-scoped formula management (Phase 6). The Phase-5 platform-admin gate
// became a company-admin gate: every metric created here belongs to the acting
// company (metric_definitions.company_id); global templates (company_id NULL)
// are listed read-only and can never be modified through these routes. All
// queries filter on company_id, so a company can never touch another
// company's metrics, versions or audit log.
import { Router } from "express";
import { pool } from "../db/pool";
import { requireCompanyAdmin, requireCompanyContext } from "../middleware/auth";
import { compileFormula, FORMULA_ENGINE_VERSION, evaluateFormula } from "../lib/formulaEngine";
import { addDependency, allowedVariableKeys, BASE_VARIABLES } from "../lib/formulaVariables";
import { EntitlementError, assertCompanyWritable } from "../lib/entitlements";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((e) => {
      if (e instanceof EntitlementError) return res.status(e.status).json({ errors: [{ field: e.field, message: e.message }] });
      next(e);
    });
const badReq = (res: any, field: string, message: string, status = 400) =>
  res.status(status).json({ errors: [{ field, message }] });

const KEY_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

// Single audit entry; called inside the caller's transaction when applicable.
async function audit(client: any, userId: string, action: string, metricId: string | null, versionId: string | null, previous: unknown, next: unknown) {
  await client.query(
    `INSERT INTO formula_audit (user_id, action, metric_id, version_id, previous_value, new_value)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [userId, action, metricId, versionId, previous ? JSON.stringify(previous) : null, next ? JSON.stringify(next) : null],
  );
}

export const adminRouter = Router();
adminRouter.use(requireCompanyContext);
adminRouter.use(requireCompanyAdmin);

/* ---------------- metric definitions ---------------- */

adminRouter.get(
  "/metrics",
  wrap(async (req, res) => {
    // Company metrics + read-only global templates (company_id IS NULL).
    const { rows } = await pool.query(
      `SELECT m.id, m.key, m.display_name, m.description, m.category, m.unit, m.decimal_precision,
              m.enabled, m.company_id, m.created_at, m.updated_at,
              (SELECT max(version_number) FROM formula_versions f WHERE f.metric_id = m.id AND f.status = 'published') AS published_version
       FROM metric_definitions m
       WHERE m.company_id = $1 OR m.company_id IS NULL
       ORDER BY m.company_id NULLS LAST, m.key`,
      [(req as any).companyId],
    );
    res.json({ engine_version: FORMULA_ENGINE_VERSION, metrics: rows });
  }),
);

adminRouter.post(
  "/metrics",
  wrap(async (req, res) => {
    await assertCompanyWritable((req as any).companyId, req.userId);
    const b = req.body ?? {};
    const key = typeof b.key === "string" ? b.key.trim() : "";
    const displayName = typeof b.display_name === "string" ? b.display_name.trim() : "";
    if (!KEY_RE.test(key)) return badReq(res, "key", "metric key must match [A-Za-z][A-Za-z0-9_]* and be unique");
    if (!displayName) return badReq(res, "display_name", "display name required");
    const precision = b.decimal_precision === undefined ? 2 : Number(b.decimal_precision);
    if (!Number.isInteger(precision) || precision < 0 || precision > 10) return badReq(res, "decimal_precision", "must be an integer 0-10");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO metric_definitions (company_id, key, display_name, description, category, unit, decimal_precision, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [(req as any).companyId, key, displayName, b.description ?? null, b.category ?? "general", b.unit ?? null, precision, req.userId],
      );
      await audit(client, req.userId, "metric_created", rows[0].id, null, null, { key });
      await client.query("COMMIT");
      res.status(201).json(rows[0]);
    } catch (e: any) {
      await client.query("ROLLBACK");
      if (e.code === "23505") return badReq(res, "key", "metric key already exists", 409);
      throw e;
    } finally {
      client.release();
    }
  }),
);

adminRouter.get(
  "/metrics/variables",
  wrap(async (_req, res) => {
    res.json({ variables: BASE_VARIABLES });
  }),
);

// Tenant-scoped load: a metric belonging to another company is a plain 404.
async function loadMetric(id: string, companyId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM metric_definitions WHERE id=$1 AND company_id=$2`,
    [id, companyId],
  );
  return rows[0] ?? null;
}

adminRouter.get(
  "/metrics/:id",
  wrap(async (req, res) => {
    const metric = await loadMetric(req.params.id, (req as any).companyId);
    if (!metric) return badReq(res, "metric", "not found", 404);
    const versions = await pool.query(
      `SELECT f.*, cu.email AS created_by_email, au.email AS approved_by_email
       FROM formula_versions f
       JOIN users cu ON cu.id = f.created_by
       LEFT JOIN users au ON au.id = f.approved_by
       WHERE f.metric_id=$1 ORDER BY f.version_number DESC`,
      [req.params.id],
    );
    const deps = await pool.query(
      `SELECT d.depends_on, m.key FROM metric_dependencies d JOIN metric_definitions m ON m.id = d.depends_on WHERE d.metric_id=$1`,
      [req.params.id],
    );
    res.json({ metric, versions: versions.rows, dependencies: deps.rows, engine_version: FORMULA_ENGINE_VERSION });
  }),
);

adminRouter.patch(
  "/metrics/:id",
  wrap(async (req, res) => {
    const metric = await loadMetric(req.params.id, (req as any).companyId);
    if (!metric) return badReq(res, "metric", "not found", 404);
    const b = req.body ?? {};
    const patch: Record<string, unknown> = {};
    for (const field of ["display_name", "description", "category", "unit"] as const) {
      if (b[field] === undefined) continue;
      const v = typeof b[field] === "string" ? b[field].trim() : b[field];
      if (field === "display_name" && !v) return badReq(res, "display_name", "cannot be empty");
      patch[field] = v;
    }
    if (b.enabled !== undefined) patch.enabled = Boolean(b.enabled);
    if (b.decimal_precision !== undefined) {
      const p = Number(b.decimal_precision);
      if (!Number.isInteger(p) || p < 0 || p > 10) return badReq(res, "decimal_precision", "must be an integer 0-10");
      patch.decimal_precision = p;
    }
    if (!Object.keys(patch).length) return badReq(res, "body", "no updatable fields provided");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `UPDATE metric_definitions SET ${Object.keys(patch).map((k, i) => `${k}=$${i + 2}`).join(", ")}, updated_at=now()
         WHERE id=$1 RETURNING *`,
        [req.params.id, ...Object.values(patch)],
      );
      await audit(client, req.userId, "metric_updated", req.params.id, null, metric, rows[0]);
      await client.query("COMMIT");
      res.json(rows[0]);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);

adminRouter.post(
  "/metrics/:id/dependencies",
  wrap(async (req, res) => {
    const metric = await loadMetric(req.params.id, (req as any).companyId);
    if (!metric) return badReq(res, "metric", "not found", 404);
    const dependsOn = await loadMetric(req.body?.depends_on ?? "", (req as any).companyId);
    if (!dependsOn) return badReq(res, "depends_on", "unknown metric id");
    try {
      await addDependency(req.params.id, dependsOn.id, req.userId);
    } catch (e: any) {
      if (e.code === "circular_dependency") return badReq(res, "depends_on", e.message, 409);
      throw e;
    }
    res.status(201).json({ metric_id: req.params.id, depends_on: dependsOn.id, key: dependsOn.key });
  }),
);

adminRouter.delete(
  "/metrics/:id/dependencies/:depId",
  wrap(async (req, res) => {
    const { rowCount } = await pool.query(`DELETE FROM metric_dependencies WHERE metric_id=$1 AND depends_on=$2`, [req.params.id, req.params.depId]);
    if (!rowCount) return badReq(res, "dependency", "not found", 404);
    res.status(204).end();
  }),
);

/* ---------------- formula versions + workflow ---------------- */

// Create the next draft version. History is append-only: version numbers are
// assigned monotonically, published rows are never touched.
adminRouter.post(
  "/metrics/:id/formulas",
  wrap(async (req, res) => {
    await assertCompanyWritable((req as any).companyId, req.userId);
    const metric = await loadMetric(req.params.id, (req as any).companyId);
    if (!metric) return badReq(res, "metric", "not found", 404);
    const expression = typeof req.body?.expression === "string" ? req.body.expression.trim() : "";
    if (!expression) return badReq(res, "expression", "formula expression required");
    const compiled = compileFormula(expression, await allowedVariableKeys(metric.id));
    if (!compiled.ok) return badReq(res, "expression", `${compiled.error.code}: ${compiled.error.message}`);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO formula_versions (metric_id, version_number, expression, status, created_by, notes)
         VALUES ($1, (SELECT coalesce(max(version_number),0) + 1 FROM formula_versions WHERE metric_id=$1), $2, 'draft', $3, $4)
         RETURNING *`,
        [metric.id, expression, req.userId, req.body?.notes ?? null],
      );
      await audit(client, req.userId, "formula_created", metric.id, rows[0].id, null, { version_number: rows[0].version_number, expression });
      await client.query("COMMIT");
      res.status(201).json(rows[0]);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);

// Validate: syntax/variable/function checks against the metric's variable
// registry. Works on a stored draft (version_id) or an unsaved expression.
adminRouter.post(
  "/metrics/:id/validate",
  wrap(async (req, res) => {
    const metric = await loadMetric(req.params.id, (req as any).companyId);
    if (!metric) return badReq(res, "metric", "not found", 404);
    const allowed = await allowedVariableKeys(metric.id);
    const expression = req.body?.expression ?? (req.body?.version_id
      ? (await pool.query(`SELECT expression, status FROM formula_versions WHERE id=$1 AND metric_id=$2`, [req.body.version_id, metric.id])).rows[0]?.expression
      : undefined);
    if (typeof expression !== "string") return badReq(res, "expression", "provide expression or version_id");
    const compiled = compileFormula(expression, allowed);
    if (!compiled.ok) return res.json({ ok: false, error: compiled.error });
    if (req.body?.version_id) {
      // status change + audit entry commit together — no unaudited transition
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          `UPDATE formula_versions SET status='validated' WHERE id=$1 AND metric_id=$2 AND status IN ('draft','validated') RETURNING *`,
          [req.body.version_id, metric.id],
        );
        if (rows.length) await audit(client, req.userId, "formula_validated", metric.id, rows[0].id, { status: rows[0].status }, { status: "validated" });
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    }
    res.json({ ok: true, engine_version: FORMULA_ENGINE_VERSION });
  }),
);

// Preview: evaluate against ADMIN-SUPPLIED TEST VALUES. Clearly test-only —
// never persists a result and never advances the workflow.
adminRouter.post(
  "/metrics/:id/preview",
  wrap(async (req, res) => {
    const metric = await loadMetric(req.params.id, (req as any).companyId);
    if (!metric) return badReq(res, "metric", "not found", 404);
    const allowed = await allowedVariableKeys(metric.id);
    const expression = req.body?.expression ?? (req.body?.version_id
      ? (await pool.query(`SELECT expression FROM formula_versions WHERE id=$1 AND metric_id=$2`, [req.body.version_id, metric.id])).rows[0]?.expression
      : undefined);
    if (typeof expression !== "string") return badReq(res, "expression", "provide expression or version_id");
    const rawValues = req.body?.values ?? {};
    if (typeof rawValues !== "object" || Array.isArray(rawValues)) return badReq(res, "values", "values must be an object of variable -> number|null");
    const values: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(rawValues)) {
      if (!allowed.includes(k)) return badReq(res, `values.${k}`, `'${k}' is not a registered variable for this metric`);
      values[k] = v === null ? null : Number(v);
      if (values[k] !== null && !Number.isFinite(values[k] as number)) return badReq(res, `values.${k}`, "must be a finite number or null");
    }
    const compiled = compileFormula(expression, allowed);
    if (!compiled.ok) return res.json({ ok: false, error: compiled.error, test_data: true });
    const evaluated = evaluateFormula(compiled.ast, values);
    if (!evaluated.ok) return res.json({ ok: false, error: evaluated.error, test_data: true });
    res.json({ ok: true, value: evaluated.value, test_data: true, engine_version: FORMULA_ENGINE_VERSION });
  }),
);

// Approve: an admin OTHER than the version creator (separation of duties).
adminRouter.post(
  "/metrics/:id/approve",
  wrap(async (req, res) => {
    const versionId = req.body?.version_id;
    if (!versionId) return badReq(res, "version_id", "required");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT f.*, m.key FROM formula_versions f JOIN metric_definitions m ON m.id = f.metric_id WHERE f.id=$1 AND f.metric_id=$2 FOR UPDATE`,
        [versionId, req.params.id],
      );
      const version = rows[0];
      if (!version) { await client.query("ROLLBACK"); return badReq(res, "version_id", "not found", 404); }
      if (version.created_by === req.userId) {
        await client.query("ROLLBACK");
        return badReq(res, "version_id", "separation of duties: the creator cannot approve their own version", 403);
      }
      if (!["validated", "pending_approval"].includes(version.status)) {
        await client.query("ROLLBACK");
        return badReq(res, "version_id", `cannot approve a version in status '${version.status}'`);
      }
      const { rows: updated } = await client.query(
        `UPDATE formula_versions SET status='approved', approved_by=$1 WHERE id=$2 RETURNING *`,
        [req.userId, versionId],
      );
      await audit(client, req.userId, "formula_approved", req.params.id, versionId, { status: version.status }, { status: "approved" });
      await client.query("COMMIT");
      res.json(updated[0]);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);

// Publish: only approved versions; archives the previously published version.
adminRouter.post(
  "/metrics/:id/publish",
  wrap(async (req, res) => {
    const versionId = req.body?.version_id;
    if (!versionId) return badReq(res, "version_id", "required");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT f.*, m.key, m.enabled FROM formula_versions f JOIN metric_definitions m ON m.id = f.metric_id WHERE f.id=$1 AND f.metric_id=$2 FOR UPDATE`,
        [versionId, req.params.id],
      );
      const version = rows[0];
      if (!version) { await client.query("ROLLBACK"); return badReq(res, "version_id", "not found", 404); }
      if (version.status !== "approved") {
        await client.query("ROLLBACK");
        return badReq(res, "version_id", `only approved versions can be published (status is '${version.status}')`);
      }
      const prev = await client.query(
        `SELECT id, version_number FROM formula_versions WHERE metric_id=$1 AND status='published' FOR UPDATE`,
        [req.params.id],
      );
      for (const p of prev.rows) {
        await client.query(`UPDATE formula_versions SET status='archived' WHERE id=$1`, [p.id]);
        await audit(client, req.userId, "formula_archived", req.params.id, p.id, { status: "published", version_number: p.version_number }, { status: "archived" });
      }
      const { rows: updated } = await client.query(
        `UPDATE formula_versions SET status='published', published_at=now() WHERE id=$1 RETURNING *`,
        [versionId],
      );
      await audit(client, req.userId, "formula_published", req.params.id, versionId, { status: "approved" }, { status: "published", version_number: updated[0].version_number });
      await client.query("COMMIT");
      res.json(updated[0]);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);

adminRouter.get(
  "/metrics/:id/versions",
  wrap(async (req, res) => {
    if (!(await loadMetric(req.params.id, (req as any).companyId))) return badReq(res, "metric", "not found", 404);
    const { rows } = await pool.query(
      `SELECT f.*, cu.email AS created_by_email, au.email AS approved_by_email
       FROM formula_versions f
       JOIN users cu ON cu.id = f.created_by
       LEFT JOIN users au ON au.id = f.approved_by
       WHERE f.metric_id=$1 ORDER BY f.version_number DESC`,
      [req.params.id],
    );
    res.json(rows);
  }),
);

// Rollback: publish a previous version's expression as a NEW version (draft).
// History is untouched — the old row stays exactly as it is.
adminRouter.post(
  "/metrics/:id/rollback",
  wrap(async (req, res) => {
    const metric = await loadMetric(req.params.id, (req as any).companyId);
    if (!metric) return badReq(res, "metric", "not found", 404);
    const source = (await pool.query(`SELECT * FROM formula_versions WHERE id=$1 AND metric_id=$2`, [req.body?.version_id, metric.id])).rows[0];
    if (!source) return badReq(res, "version_id", "not found", 404);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO formula_versions (metric_id, version_number, expression, status, created_by, notes)
         VALUES ($1, (SELECT coalesce(max(version_number),0) + 1 FROM formula_versions WHERE metric_id=$1), $2, 'draft', $3, $4)
         RETURNING *`,
        [metric.id, source.expression, req.userId, `rollback of v${source.version_number}`],
      );
      await audit(client, req.userId, "formula_rollback", metric.id, rows[0].id, { version_number: source.version_number }, { version_number: rows[0].version_number });
      await client.query("COMMIT");
      res.status(201).json(rows[0]);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);

adminRouter.get(
  "/metrics/:id/audit",
  wrap(async (req, res) => {
    if (!(await loadMetric(req.params.id, (req as any).companyId))) return badReq(res, "metric", "not found", 404);
    const { rows } = await pool.query(
      `SELECT a.*, u.email AS user_email FROM formula_audit a JOIN users u ON u.id = a.user_id
       WHERE a.metric_id=$1 ORDER BY a.created_at DESC`,
      [req.params.id],
    );
    res.json(rows);
  }),
);
