import { Router } from "express";
import { pool } from "../db/pool";
import { requireAuth } from "../middleware/auth";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

projectsRouter.get(
  "/",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, created_at FROM projects WHERE user_id=$1 ORDER BY created_at DESC`,
      [(req as any).userId],
    );
    res.json(rows);
  }),
);

projectsRouter.post(
  "/",
  wrap(async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name) return res.status(400).json({ errors: [{ field: "name", message: "project name required" }] });
    const { rows } = await pool.query(
      `INSERT INTO projects (user_id, name) VALUES ($1, $2) RETURNING id, name, created_at`,
      [(req as any).userId, name],
    );
    res.status(201).json(rows[0]);
  }),
);

// Ownership is enforced in every query via user_id — cross-account access gets
// a plain 404 (no existence leak).
projectsRouter.get(
  "/:id",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, created_at FROM projects WHERE id=$1 AND user_id=$2`,
      [req.params.id, (req as any).userId],
    );
    if (!rows.length) return res.status(404).json({ errors: [{ field: "project", message: "not found" }] });
    res.json(rows[0]);
  }),
);

projectsRouter.delete(
  "/:id",
  wrap(async (req, res) => {
    const { rowCount } = await pool.query(
      `DELETE FROM projects WHERE id=$1 AND user_id=$2`,
      [req.params.id, (req as any).userId],
    );
    if (!rowCount) return res.status(404).json({ errors: [{ field: "project", message: "not found" }] });
    res.status(204).end();
  }),
);
