import { Router } from "express";
import { pool } from "../db/pool";
import { requireCompanyContext } from "../middleware/auth";
import { EntitlementError, assertCompanyWritable } from "../lib/entitlements";
import {
  createBaseline,
  listProjectBaselines,
  getBaseline,
  archiveBaseline,
  compareBaselineWithUpload,
} from "../lib/comparison";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((e) => {
      if (e instanceof EntitlementError) return res.status(e.status).json({ errors: [{ field: e.field, message: e.message }] });
      next(e);
    });

const badReq = (res: any, field: string, message: string, status = 400) =>
  res.status(status).json({ errors: [{ field, message }] });

async function ownedProject(projectId: string, companyId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT id FROM projects WHERE id=$1 AND company_id=$2`,
    [projectId, companyId],
  );
  return rows.length > 0;
}

// Scoped to /api/projects in app.ts
export const projectBaselinesRouter = Router();
projectBaselinesRouter.use(requireCompanyContext);

// POST /api/projects/:id/baselines
projectBaselinesRouter.post(
  "/:id/baselines",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;
    const userId = (req as any).userId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    await assertCompanyWritable(companyId, userId);

    const { source_upload_id, name, description } = req.body ?? {};
    if (!name || typeof name !== "string" || !name.trim()) {
      return badReq(res, "name", "baseline name is required");
    }
    if (!source_upload_id || typeof source_upload_id !== "string") {
      return badReq(res, "source_upload_id", "source upload id is required");
    }

    try {
      const baseline = await createBaseline(
        projectId,
        companyId,
        source_upload_id.trim(),
        name.trim(),
        description,
        userId,
      );
      res.status(201).json(baseline);
    } catch (e: any) {
      if (e.message === "upload_not_found") {
        return badReq(res, "source_upload_id", "upload not found in project", 404);
      }
      if (e.message === "upload_not_parsed") {
        return badReq(res, "source_upload_id", "upload must be in parsed status", 400);
      }
      throw e;
    }
  }),
);

// GET /api/projects/:id/baselines
projectBaselinesRouter.get(
  "/:id/baselines",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const includeArchived = req.query.include_archived === "true";
    const baselines = await listProjectBaselines(projectId, companyId, includeArchived);
    res.json(baselines);
  }),
);

// GET /api/projects/:id/baselines/:baselineId
projectBaselinesRouter.get(
  "/:id/baselines/:baselineId",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const baseline = await getBaseline(req.params.baselineId, companyId);
    if (!baseline || baseline.project_id !== projectId) {
      return badReq(res, "baseline", "not found", 404);
    }

    res.json(baseline);
  }),
);

// PATCH /api/projects/:id/baselines/:baselineId/archive
projectBaselinesRouter.patch(
  "/:id/baselines/:baselineId/archive",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;
    const userId = (req as any).userId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    await assertCompanyWritable(companyId, userId);

    const baseline = await getBaseline(req.params.baselineId, companyId);
    if (!baseline || baseline.project_id !== projectId) {
      return badReq(res, "baseline", "not found", 404);
    }

    const archived = await archiveBaseline(req.params.baselineId, companyId);
    if (!archived) {
      return badReq(res, "baseline", "already archived or not found", 404);
    }

    res.json(archived);
  }),
);

// GET /api/projects/:id/compare?baseline_id=...&current_upload_id=...
projectBaselinesRouter.get(
  "/:id/compare",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const baselineId = typeof req.query.baseline_id === "string" ? req.query.baseline_id.trim() : "";
    const currentUploadId = typeof req.query.current_upload_id === "string" ? req.query.current_upload_id.trim() : "";

    if (!baselineId) {
      return badReq(res, "baseline_id", "baseline_id query parameter is required");
    }
    if (!currentUploadId) {
      return badReq(res, "current_upload_id", "current_upload_id query parameter is required");
    }

    try {
      const comparison = await compareBaselineWithUpload(
        baselineId,
        currentUploadId,
        projectId,
        companyId,
      );
      res.json(comparison);
    } catch (e: any) {
      if (e.message === "baseline_not_found") {
        return badReq(res, "baseline_id", "baseline not found in project", 404);
      }
      if (e.message === "upload_not_found") {
        return badReq(res, "current_upload_id", "current upload not found in project", 404);
      }
      if (e.message === "upload_not_parsed") {
        return badReq(res, "current_upload_id", "current upload must be in parsed status", 400);
      }
      throw e;
    }
  }),
);

// Direct /api/baselines router
export const baselinesRouter = Router();
baselinesRouter.use(requireCompanyContext);

baselinesRouter.get(
  "/:id",
  wrap(async (req, res) => {
    const companyId = (req as any).companyId as string;
    const baseline = await getBaseline(req.params.id, companyId);
    if (!baseline) {
      return badReq(res, "baseline", "not found", 404);
    }
    res.json(baseline);
  }),
);

baselinesRouter.patch(
  "/:id/archive",
  wrap(async (req, res) => {
    const companyId = (req as any).companyId as string;
    const userId = (req as any).userId as string;

    await assertCompanyWritable(companyId, userId);

    const archived = await archiveBaseline(req.params.id, companyId);
    if (!archived) {
      return badReq(res, "baseline", "already archived or not found", 404);
    }
    res.json(archived);
  }),
);
