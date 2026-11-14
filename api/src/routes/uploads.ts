import { Router } from "express";
import multer from "multer";
import { pool } from "../db/pool";
import { requireCompanyContext } from "../middleware/auth";
import { enqueue } from "../lib/jobs";
import { CPM_ENGINE_VERSION, computeUploadCpm, computeConfiguredMetrics, METRICS_LIMITATIONS } from "../lib/metrics";
import { removeStored, safeStoredKey, uploadRoot } from "../lib/storage";
import { EntitlementError, assertCompanyWritable, assertWithinLimit, getEntitlements, lockCompany } from "../lib/entitlements";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((e) => {
      if (e instanceof EntitlementError) return res.status(e.status).json({ errors: [{ field: e.field, message: e.message }] });
      next(e);
    });
const ALLOWED = new Set(["xer", "xml"]);
const badReq = (res: any, field: string, message: string, status = 400) =>
  res.status(status).json({ errors: [{ field, message }] });

// Common rule: every row is checked against the caller's ACTIVE company via
// the project join — cross-company access is a plain 404 (no existence leak).
async function ownedProject(req: any): Promise<string | null> {
  const { rows } = await pool.query(`SELECT id FROM projects WHERE id=$1 AND company_id=$2`, [req.params.id, (req as any).companyId]);
  return rows[0]?.id ?? null;
}

async function ownedUpload(req: any): Promise<Record<string, any> | null> {
  const { rows } = await pool.query(
    `SELECT u.id, u.filename, u.size_bytes, u.ext, u.status, u.error_log, u.created_at
     FROM uploads u JOIN projects p ON p.id = u.project_id
     WHERE u.id=$1 AND p.company_id=$2`,
    [req.params.id, (req as any).companyId],
  );
  return rows[0] ?? null;
}

// Scoped to /api/projects (in app.ts)
export const projectUploadsRouter = Router();
projectUploadsRouter.use(requireCompanyContext);

projectUploadsRouter.post(
  "/:id/uploads",
  wrap(async (req, res) => {
    if (!(await ownedProject(req))) return badReq(res, "project", "not found", 404);
    // Trial/subscription enforcement happens before any byte is stored.
    await assertCompanyWritable((req as any).companyId, (req as any).userId);
    const maxBytes = Number(process.env.UPLOAD_MAX_MB ?? 50) * 1024 * 1024;
    const storedKey = safeStoredKey((req as any).userId);

    const uploader = multer({
      storage: multer.diskStorage({ destination: uploadRoot(), filename: (_r, _f, cb) => cb(null, storedKey) }),
      // per-file size cap only; plan storage/limits are re-checked inside the
      // locked transaction below (race-free against concurrent uploads)
      limits: { fileSize: maxBytes, files: 1 },
      fileFilter: (_r, file, cb) => {
        const ext = /\.([a-z0-9]+)$/i.exec(file.originalname)?.[1]?.toLowerCase();
        if (!ext || !ALLOWED.has(ext)) return cb(new Error("unsupported-extension"));
        cb(null, true);
      },
    });

    uploader.single("file")(req, res, async (err: any) => {
      const file = (req as any).file as { originalname: string; size: number } | undefined;
      if (err)
        return badReq(
          res,
          "file",
          err.message === "unsupported-extension"
            ? `unsupported file type — allowed: ${[...ALLOWED].map((e) => "." + e).join(", ")}`
            : err.code === "LIMIT_FILE_SIZE"
              ? "file exceeds the remaining storage or size limit for your plan"
              : "upload rejected",
          400,
        );
      if (!file)
        return badReq(res, "file", `missing file — send multipart field "file" (.xer or .xml)`);
      if (file.size === 0) {
        await removeStored(storedKey);
        return badReq(res, "file", "empty files are not accepted");
      }

      const companyId = (req as any).companyId as string;
      const client = await pool.connect();
      try {
        // File row + parse job commit atomically, under the company lock:
        // monthly-upload and storage limits are re-checked here so concurrent
        // uploads cannot exceed the plan. A stored file always has exactly one
        // job, enqueued only after this commit.
        await client.query("BEGIN");
        await lockCompany(client, companyId);
        const ent = await getEntitlements(companyId, (req as any).userId);
        assertWithinLimit(ent, "monthly_uploads", ent.usage.monthly_uploads + 1);
        const storageLimitBytes = (ent.limits.storage_mb ?? 0) * 1024 * 1024;
        if (storageLimitBytes > 0 && ent.usage.storage_bytes + file.size > storageLimitBytes) {
          await client.query("ROLLBACK");
          await removeStored(storedKey);
          return badReq(res, "file", `plan storage limit reached (${ent.limits.storage_mb} MB) — upgrade to continue`, 403);
        }
        const { rows } = await client.query(
          `INSERT INTO uploads (project_id, filename, stored_key, size_bytes, ext)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, filename, status, created_at`,
          [req.params.id, file.originalname.slice(Math.max(file.originalname.lastIndexOf("/"), file.originalname.lastIndexOf("\\")) + 1), storedKey, file.size, /\.([a-z0-9]+)$/i.exec(file.originalname)![1].toLowerCase()],
        );
        await enqueue(client, "parse_upload", rows[0].id);
        await client.query("COMMIT");
        res.status(201).json(rows[0]);
      } catch (e) {
        await client.query("ROLLBACK");
        await removeStored(storedKey);
        throw e;
      } finally {
        client.release();
      }
    });
  }),
);

projectUploadsRouter.get(
  "/:id/uploads",
  wrap(async (req, res) => {
    if (!(await ownedProject(req))) return badReq(res, "project", "not found", 404);
    const { rows } = await pool.query(
      `SELECT id, filename, size_bytes, ext, status, created_at
       FROM uploads WHERE project_id=$1 ORDER BY created_at DESC`,
      [req.params.id],
    );
    res.json(rows);
  }),
);

// Scoped to /api/uploads (in app.ts)
export const uploadRouter = Router();
uploadRouter.use(requireCompanyContext);

uploadRouter.get(
  "/:id",
  wrap(async (req, res) => {
    const upload = await ownedUpload(req);
    if (!upload) return badReq(res, "upload", "not found", 404);
    const { error_log, ...rest } = upload;
    res.json(rest);
  }),
);

uploadRouter.get(
  "/:id/metrics",
  wrap(async (req, res) => {
    const upload = await ownedUpload(req);
    if (!upload) return badReq(res, "upload", "not found", 404);
    if (upload.status === "parse_failed")
      return res.status(422).json({ status: upload.status, error_log: upload.error_log });
    if (upload.status !== "parsed") return res.status(409).json({ status: upload.status });
    // CPM and dynamic configured formula metrics. If no formula versions are
    // published for this company/global template, metrics remains null.
    const [result, configured] = await Promise.all([
      computeUploadCpm(upload.id),
      computeConfiguredMetrics(upload.id),
    ]);
    res.json({
      status: upload.status,
      engine_version: CPM_ENGINE_VERSION,
      cpm: {
        ok: result.ok,
        project_finish_hours: result.projectFinish,
        issues: result.issues,
        excluded: result.excluded,
        activities: result.activities
          ? result.activities.map((a) => ({
              id: a.id,
              duration_hours: a.durationHours,
              early_start: a.earlyStart,
              early_finish: a.earlyFinish,
              late_start: a.lateStart,
              late_finish: a.lateFinish,
              total_float: a.totalFloat,
              free_float: a.freeFloat,
              is_critical: a.isCritical,
            }))
          : null,
      },
      metrics: configured.length ? configured : null,
      limitations: METRICS_LIMITATIONS,
    });
  }),
);

uploadRouter.get(
  "/:id/schedule",
  wrap(async (req, res) => {
    const upload = await ownedUpload(req);
    if (!upload) return badReq(res, "upload", "not found", 404);
    if (upload.status === "parse_failed")
      return res.status(422).json({ status: upload.status, error_log: upload.error_log });
    if (upload.status !== "parsed") return res.status(409).json({ status: upload.status });

    const [schedRes, actsRes, relsRes, wbsRes, cpmResult] = await Promise.all([
      pool.query(
        `SELECT project_id, project_code, project_name, planned_start, planned_finish, data_date
         FROM schedules WHERE upload_id=$1`,
        [upload.id],
      ),
      pool.query(
        `SELECT source_id, code, name, wbs_id, calendar_id, type, status,
                planned_start, planned_finish, actual_start, actual_finish,
                duration_hours, pct_value, pct_type, remaining_duration_hours,
                constraint_type_raw, constraint_date
         FROM activities WHERE upload_id=$1 ORDER BY source_id`,
        [upload.id],
      ),
      pool.query(
        `SELECT source_id, predecessor_id, successor_id, type, lag_value, lag_unit
         FROM relationships WHERE upload_id=$1 ORDER BY source_id`,
        [upload.id],
      ),
      pool.query(
        `SELECT source_id, parent_id, name, code, is_project_root
         FROM wbs_nodes WHERE upload_id=$1 ORDER BY source_id`,
        [upload.id],
      ),
      computeUploadCpm(upload.id),
    ]);

    const schedule = schedRes.rows[0] ?? null;

    const cpmMap = new Map<string, any>();
    if (cpmResult.activities) {
      for (const a of cpmResult.activities) {
        cpmMap.set(a.id, a);
      }
    }

    const actInfoMap = new Map<string, { code: string | null; name: string }>();
    for (const a of actsRes.rows) {
      actInfoMap.set(a.source_id, { code: a.code, name: a.name });
    }

    const predsByAct = new Map<string, any[]>();
    const succsByAct = new Map<string, any[]>();
    for (const r of relsRes.rows) {
      const predInfo = actInfoMap.get(r.predecessor_id);
      const succInfo = actInfoMap.get(r.successor_id);

      if (!predsByAct.has(r.successor_id)) predsByAct.set(r.successor_id, []);
      predsByAct.get(r.successor_id)!.push({
        relationship_id: r.source_id,
        activity_id: r.predecessor_id,
        code: predInfo?.code ?? null,
        name: predInfo?.name ?? r.predecessor_id,
        type: r.type,
        lag_value: r.lag_value,
        lag_unit: r.lag_unit,
      });

      if (!succsByAct.has(r.predecessor_id)) succsByAct.set(r.predecessor_id, []);
      succsByAct.get(r.predecessor_id)!.push({
        relationship_id: r.source_id,
        activity_id: r.successor_id,
        code: succInfo?.code ?? null,
        name: succInfo?.name ?? r.successor_id,
        type: r.type,
        lag_value: r.lag_value,
        lag_unit: r.lag_unit,
      });
    }

    let criticalCount = 0;
    const activities = actsRes.rows.map((row) => {
      const cpm = cpmMap.get(row.source_id);
      const isCritical = cpm ? !!cpm.isCritical : false;
      if (isCritical) criticalCount++;

      return {
        id: row.source_id,
        code: row.code,
        name: row.name,
        wbs_id: row.wbs_id,
        calendar_id: row.calendar_id,
        type: row.type,
        status: row.status,
        planned_start: row.planned_start,
        planned_finish: row.planned_finish,
        actual_start: row.actual_start,
        actual_finish: row.actual_finish,
        duration_hours: row.duration_hours,
        pct_value: row.pct_value,
        pct_type: row.pct_type,
        remaining_duration_hours: row.remaining_duration_hours,
        constraint_type_raw: row.constraint_type_raw,
        constraint_date: row.constraint_date,
        early_start_hours: cpm?.earlyStart ?? null,
        early_finish_hours: cpm?.earlyFinish ?? null,
        late_start_hours: cpm?.lateStart ?? null,
        late_finish_hours: cpm?.lateFinish ?? null,
        total_float_hours: cpm?.totalFloat ?? null,
        free_float_hours: cpm?.freeFloat ?? null,
        is_critical: isCritical,
        predecessors: predsByAct.get(row.source_id) ?? [],
        successors: succsByAct.get(row.source_id) ?? [],
      };
    });

    res.json({
      upload_id: upload.id,
      filename: upload.filename,
      status: upload.status,
      project_id: schedule?.project_id ?? null,
      project_code: schedule?.project_code ?? null,
      project_name: schedule?.project_name ?? null,
      planned_start: schedule?.planned_start ?? null,
      planned_finish: schedule?.planned_finish ?? null,
      data_date: schedule?.data_date ?? null,
      cpm: {
        ok: cpmResult.ok,
        project_finish_hours: cpmResult.projectFinish,
        critical_activities_count: criticalCount,
        total_activities_count: activities.length,
        issues: cpmResult.issues,
      },
      activities,
      relationships: relsRes.rows.map((r) => ({
        id: r.source_id,
        predecessor_id: r.predecessor_id,
        successor_id: r.successor_id,
        type: r.type,
        lag_value: r.lag_value,
        lag_unit: r.lag_unit,
      })),
      wbs_nodes: wbsRes.rows.map((w) => ({
        id: w.source_id,
        parent_id: w.parent_id,
        name: w.name,
        code: w.code,
        is_project_root: w.is_project_root,
      })),
    });
  }),
);
