import { Router } from "express";
import { pool } from "../db/pool";
import { requireCompanyContext } from "../middleware/auth";
import { assertCompanyWritable, EntitlementError } from "../lib/entitlements";
import { generateRollingLookahead } from "../lib/lookahead/lookaheadEngine";
import {
  CommitmentError,
  createProjectTrade,
  createWeeklyWorkPlan,
  deleteProjectTrade,
  getPlanCommitments,
  getProjectTrades,
  getWeeklyWorkPlans,
  addCommitmentsToPlan,
  updateCommitmentStatus,
} from "../lib/lookahead/commitmentService";
import { calculateLookaheadAnalytics } from "../lib/lookahead/ppcEngine";

export const lookaheadRouter = Router();
lookaheadRouter.use(requireCompanyContext);

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const badReq = (res: any, field: string, message: string, status = 400) =>
  res.status(status).json({ errors: [{ field, message }] });

async function ownedProject(projectId: string, companyId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
    [projectId, companyId],
  );
  return rows.length > 0;
}

async function resolveUploadId(projectId: string, rawUploadId?: string): Promise<string | null> {
  if (rawUploadId && typeof rawUploadId === "string" && rawUploadId.trim().length > 0) {
    const { rows } = await pool.query(
      `SELECT id FROM uploads WHERE id = $1 AND project_id = $2 AND status = 'parsed'`,
      [rawUploadId.trim(), projectId],
    );
    return rows[0]?.id ?? null;
  }
  const { rows } = await pool.query(
    `SELECT id FROM uploads WHERE project_id = $1 AND status = 'parsed' ORDER BY created_at DESC LIMIT 1`,
    [projectId],
  );
  return rows[0]?.id ?? null;
}

/**
 * GET /api/projects/:id/lookahead
 * Query params: upload_id, window_days (default: 21)
 */
lookaheadRouter.get(
  "/:id/lookahead",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.query.upload_id as string);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const windowDays = req.query.window_days ? Number(req.query.window_days) : 21;
    const result = await generateRollingLookahead(projectId, uploadId, companyId, windowDays);
    res.json(result);
  }),
);

/**
 * GET /api/projects/:id/trades
 */
lookaheadRouter.get(
  "/:id/trades",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const trades = await getProjectTrades(projectId, companyId);
    res.json({ trades });
  }),
);

/**
 * POST /api/projects/:id/trades
 */
lookaheadRouter.post(
  "/:id/trades",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    try {
      await assertCompanyWritable(companyId, (req as any).userId);
      const trade = await createProjectTrade(projectId, companyId, req.body || {});
      res.status(201).json(trade);
    } catch (err: any) {
      if (err instanceof EntitlementError) {
        return res.status(err.status).json({ errors: [{ field: err.field, message: err.message }] });
      }
      if (err instanceof CommitmentError) {
        return badReq(res, err.code, err.message, err.statusCode);
      }
      throw err;
    }
  }),
);

/**
 * DELETE /api/projects/:id/trades/:tradeId
 */
lookaheadRouter.delete(
  "/:id/trades/:tradeId",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;
    const tradeId = req.params.tradeId;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    try {
      await assertCompanyWritable(companyId, (req as any).userId);
      await deleteProjectTrade(tradeId, projectId, companyId);
      res.json({ ok: true, deleted_id: tradeId });
    } catch (err: any) {
      if (err instanceof EntitlementError) {
        return res.status(err.status).json({ errors: [{ field: err.field, message: err.message }] });
      }
      if (err instanceof CommitmentError) {
        return badReq(res, err.code, err.message, err.statusCode);
      }
      throw err;
    }
  }),
);

/**
 * GET /api/projects/:id/work-plans
 */
lookaheadRouter.get(
  "/:id/work-plans",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const workPlans = await getWeeklyWorkPlans(projectId, companyId);
    res.json({ work_plans: workPlans });
  }),
);

/**
 * POST /api/projects/:id/work-plans
 */
lookaheadRouter.post(
  "/:id/work-plans",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;
    const userId = (req as any).userId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.body?.upload_id);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    try {
      await assertCompanyWritable(companyId, userId);
      const plan = await createWeeklyWorkPlan(projectId, companyId, userId, {
        upload_id: uploadId,
        plan_week_start: req.body?.plan_week_start,
        plan_week_end: req.body?.plan_week_end,
        notes: req.body?.notes,
      });
      res.status(201).json(plan);
    } catch (err: any) {
      if (err instanceof EntitlementError) {
        return res.status(err.status).json({ errors: [{ field: err.field, message: err.message }] });
      }
      if (err instanceof CommitmentError) {
        return badReq(res, err.code, err.message, err.statusCode);
      }
      throw err;
    }
  }),
);

/**
 * GET /api/projects/:id/work-plans/:planId
 */
lookaheadRouter.get(
  "/:id/work-plans/:planId",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;
    const planId = req.params.planId;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    try {
      const commitments = await getPlanCommitments(planId, projectId, companyId);
      res.json({ commitments });
    } catch (err: any) {
      if (err instanceof CommitmentError) {
        return badReq(res, err.code, err.message, err.statusCode);
      }
      throw err;
    }
  }),
);

/**
 * POST /api/projects/:id/work-plans/:planId/commitments
 */
lookaheadRouter.post(
  "/:id/work-plans/:planId/commitments",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;
    const planId = req.params.planId;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const items = req.body?.items || (req.body?.activity_source_id ? [req.body] : []);
    if (!items || items.length === 0) {
      return badReq(res, "items", "at least one commitment item is required", 400);
    }

    try {
      await assertCompanyWritable(companyId, (req as any).userId);
      const created = await addCommitmentsToPlan(planId, projectId, companyId, items);
      res.status(201).json({ commitments: created });
    } catch (err: any) {
      if (err instanceof EntitlementError) {
        return res.status(err.status).json({ errors: [{ field: err.field, message: err.message }] });
      }
      if (err instanceof CommitmentError) {
        return badReq(res, err.code, err.message, err.statusCode);
      }
      throw err;
    }
  }),
);

/**
 * PATCH /api/projects/:id/commitments/:commitmentId
 */
lookaheadRouter.patch(
  "/:id/commitments/:commitmentId",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;
    const commitmentId = req.params.commitmentId;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    try {
      await assertCompanyWritable(companyId, (req as any).userId);
      const updated = await updateCommitmentStatus(commitmentId, projectId, companyId, req.body || {});
      res.json(updated);
    } catch (err: any) {
      if (err instanceof EntitlementError) {
        return res.status(err.status).json({ errors: [{ field: err.field, message: err.message }] });
      }
      if (err instanceof CommitmentError) {
        return badReq(res, err.code, err.message, err.statusCode);
      }
      throw err;
    }
  }),
);

/**
 * GET /api/projects/:id/lookahead/analytics
 */
lookaheadRouter.get(
  "/:id/lookahead/analytics",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    try {
      const analytics = await calculateLookaheadAnalytics(projectId, companyId);
      res.json(analytics);
    } catch (err: any) {
      if (err?.message === "project_not_found") {
        return badReq(res, "project", "not found", 404);
      }
      throw err;
    }
  }),
);
