import { Router } from "express";
import { pool } from "../db/pool";
import { requireCompanyContext } from "../middleware/auth";
import { assertCompanyWritable, EntitlementError } from "../lib/entitlements";
import { loadScheduleAnalyticsData } from "../lib/analytics/loader";
import { runScheduleSimulation } from "../lib/simulation/simulationEngine";
import {
  listScenarios,
  getScenario,
  createScenario,
  deleteScenario,
} from "../lib/simulation/scenarioService";

export const simulationRouter = Router();
simulationRouter.use(requireCompanyContext);

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((e) => {
      if (e instanceof EntitlementError) {
        return res.status(e.status).json({ errors: [{ field: e.field, message: e.message }] });
      }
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

async function resolveUploadId(projectId: string, rawUploadId?: string): Promise<string | null> {
  if (rawUploadId && typeof rawUploadId === "string" && rawUploadId.trim().length > 0) {
    const { rows } = await pool.query(
      `SELECT id FROM uploads WHERE id=$1 AND project_id=$2 AND status='parsed'`,
      [rawUploadId.trim(), projectId],
    );
    return rows[0]?.id ?? null;
  }
  const { rows } = await pool.query(
    `SELECT id FROM uploads WHERE project_id=$1 AND status='parsed' ORDER BY created_at DESC LIMIT 1`,
    [projectId],
  );
  return rows[0]?.id ?? null;
}

// POST /api/projects/:id/simulation/run
simulationRouter.post(
  "/:id/simulation/run",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.body?.upload_id);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId);
    const overrides = req.body?.overrides ?? {};
    const result = runScheduleSimulation(ctx, overrides);

    res.json({
      project_id: projectId,
      upload_id: uploadId,
      result,
    });
  }),
);

// GET /api/projects/:id/scenarios
simulationRouter.get(
  "/:id/scenarios",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const scenarios = await listScenarios(projectId, companyId);
    res.json({ scenarios });
  }),
);

// GET /api/projects/:id/scenarios/:scenarioId
simulationRouter.get(
  "/:id/scenarios/:scenarioId",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const scenarioId = req.params.scenarioId;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const scenario = await getScenario(scenarioId, projectId, companyId);
    if (!scenario) {
      return badReq(res, "scenario", "not found", 404);
    }

    res.json(scenario);
  }),
);

// POST /api/projects/:id/scenarios
simulationRouter.post(
  "/:id/scenarios",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;
    const userId = (req as any).userId as string | undefined;

    await assertCompanyWritable(companyId, userId ?? null);

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const name = req.body?.name;
    if (!name || typeof name !== "string" || name.trim().length === 0) {
      return badReq(res, "name", "Scenario name is required");
    }

    const uploadId = await resolveUploadId(projectId, req.body?.base_upload_id);
    if (!uploadId) {
      return badReq(res, "base_upload_id", "no parsed schedule found for this project", 404);
    }

    const overrides = req.body?.overrides ?? {};
    let simulationResult = req.body?.simulation_result;

    if (!simulationResult) {
      const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId);
      simulationResult = runScheduleSimulation(ctx, overrides);
    }

    const created = await createScenario({
      projectId,
      companyId,
      baseUploadId: uploadId,
      name: name.trim(),
      description: req.body?.description ?? null,
      overrides,
      simulationResult,
      createdBy: userId,
    });

    res.status(201).json(created);
  }),
);

// DELETE /api/projects/:id/scenarios/:scenarioId
simulationRouter.delete(
  "/:id/scenarios/:scenarioId",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const scenarioId = req.params.scenarioId;
    const companyId = (req as any).companyId as string;
    const userId = (req as any).userId as string | undefined;

    await assertCompanyWritable(companyId, userId ?? null);

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const deleted = await deleteScenario(scenarioId, projectId, companyId);
    if (!deleted) {
      return badReq(res, "scenario", "not found", 404);
    }

    res.status(204).end();
  }),
);
