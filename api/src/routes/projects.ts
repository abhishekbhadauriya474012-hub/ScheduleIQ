import { Router } from "express";
import { pool } from "../db/pool";
import { requireCompanyContext } from "../middleware/auth";
import { EntitlementError, assertCompanyWritable, assertWithinLimit, getEntitlements, lockCompany } from "../lib/entitlements";
import { removeStored } from "../lib/storage";
import { log } from "../lib/logger";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((e) => {
      if (e instanceof EntitlementError) return res.status(e.status).json({ errors: [{ field: e.field, message: e.message }] });
      next(e);
    });

export const projectsRouter = Router();
projectsRouter.use(requireCompanyContext);

// Every query is scoped to the caller's ACTIVE company (companyId from the
// membership-validated context). A project of another company is a plain 404
// (no existence leak). user_id remains as the creator reference.
projectsRouter.get(
  "/",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, created_at FROM projects WHERE company_id=$1 ORDER BY created_at DESC`,
      [(req as any).companyId],
    );
    res.json(rows);
  }),
);

projectsRouter.post(
  "/",
  wrap(async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name) return res.status(400).json({ errors: [{ field: "name", message: "project name required" }] });
    const companyId = (req as any).companyId as string;
    await assertCompanyWritable(companyId, (req as any).userId);
    // limit check + insert under the company lock: concurrent creations cannot
    // both pass the same check
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await lockCompany(client, companyId);
      const ent = await getEntitlements(companyId, (req as any).userId);
      assertWithinLimit(ent, "projects", ent.usage.projects + 1);
      const { rows } = await client.query(
        `INSERT INTO projects (company_id, user_id, name) VALUES ($1, $2, $3) RETURNING id, name, created_at`,
        [companyId, (req as any).userId, name],
      );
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

projectsRouter.get(
  "/:id",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, created_at FROM projects WHERE id=$1 AND company_id=$2`,
      [req.params.id, (req as any).companyId],
    );
    if (!rows.length) return res.status(404).json({ errors: [{ field: "project", message: "not found" }] });
    res.json(rows[0]);
  }),
);

projectsRouter.delete(
  "/:id",
  wrap(async (req, res) => {
    // Deleting requires a writable company; reading stays possible read-only.
    await assertCompanyWritable((req as any).companyId, (req as any).userId);
    const companyId = (req as any).companyId as string;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Collect stored_key values transactionally before deleting the project
      const { rows: files } = await client.query<{ stored_key: string }>(
        `SELECT u.stored_key FROM uploads u JOIN projects p ON p.id = u.project_id
         WHERE p.id = $1 AND p.company_id = $2`,
        [req.params.id, companyId],
      );
      const { rowCount } = await client.query(
        `DELETE FROM projects WHERE id = $1 AND company_id = $2`,
        [req.params.id, companyId],
      );
      if (!rowCount) {
        await client.query("ROLLBACK");
        return res.status(404).json({ errors: [{ field: "project", message: "not found" }] });
      }
      await client.query("COMMIT");

      // Physical files are removed ONLY after successful database commit
      for (const file of files) {
        try {
          await removeStored(file.stored_key);
        } catch (e: any) {
          log.warn("failed to remove stored file after project deletion", {
            error: String(e?.message ?? e),
          });
        }
      }
      res.status(204).end();
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);
