import { Router } from "express";
import { pool } from "../db/pool";
import { requireCompanyContext } from "../middleware/auth";
import { EntitlementError } from "../lib/entitlements";
import { getExecutiveDashboard } from "../lib/analytics/dashboardService";
import { loadScheduleAnalyticsData } from "../lib/analytics/loader";
import { computeScheduleHealth } from "../lib/analytics/healthEngine";
import { computeCriticalRisk } from "../lib/analytics/riskEngine";
import { computeProgressAnalytics } from "../lib/analytics/progressEngine";
import { computeDelayAttribution } from "../lib/analytics/attributionEngine";
import { computeCompletionForecast } from "../lib/analytics/forecastEngine";
import { computeSCurve } from "../lib/analytics/scurveEngine";
import { generateAIInsights } from "../lib/analytics/aiInsightsService";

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

async function resolveBaselineId(projectId: string, rawBaselineId?: string): Promise<string | null> {
  if (rawBaselineId && typeof rawBaselineId === "string" && rawBaselineId.trim().length > 0) {
    const { rows } = await pool.query(
      `SELECT id FROM baselines WHERE id=$1 AND project_id=$2 AND status='active'`,
      [rawBaselineId.trim(), projectId],
    );
    return rows[0]?.id ?? null;
  }
  const { rows } = await pool.query(
    `SELECT id FROM baselines WHERE project_id=$1 AND status='active' ORDER BY created_at DESC LIMIT 1`,
    [projectId],
  );
  return rows[0]?.id ?? null;
}

// Scoped to /api/projects in app.ts
export const projectAnalyticsRouter = Router();
projectAnalyticsRouter.use(requireCompanyContext);

// GET /api/projects/:id/dashboard
projectAnalyticsRouter.get(
  "/:id/dashboard",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.query.upload_id as string | undefined);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const baselineId = await resolveBaselineId(projectId, req.query.baseline_id as string | undefined);
    const includeAi = req.query.include_ai === "true" || req.query.include_ai === "1";

    const dashboard = await getExecutiveDashboard(
      projectId,
      uploadId,
      companyId,
      baselineId ?? undefined,
      { include_ai: includeAi },
    );

    res.json(dashboard);
  }),
);

// GET /api/projects/:id/analytics/health
projectAnalyticsRouter.get(
  "/:id/analytics/health",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.query.upload_id as string | undefined);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId);
    const health = computeScheduleHealth(ctx);

    res.json({
      project_id: projectId,
      upload_id: uploadId,
      data_quality: ctx.dataQuality,
      health,
    });
  }),
);

// GET /api/projects/:id/analytics/risk
projectAnalyticsRouter.get(
  "/:id/analytics/risk",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.query.upload_id as string | undefined);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId);
    const risk = computeCriticalRisk(ctx);

    res.json({
      project_id: projectId,
      upload_id: uploadId,
      risk,
    });
  }),
);

// GET /api/projects/:id/analytics/progress
projectAnalyticsRouter.get(
  "/:id/analytics/progress",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.query.upload_id as string | undefined);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId);
    const progress = computeProgressAnalytics(ctx);

    res.json({
      project_id: projectId,
      upload_id: uploadId,
      progress,
    });
  }),
);

// GET /api/projects/:id/analytics/delays
projectAnalyticsRouter.get(
  "/:id/analytics/delays",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.query.upload_id as string | undefined);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const baselineId = await resolveBaselineId(projectId, req.query.baseline_id as string | undefined);
    const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId, baselineId ?? undefined);
    const delays = computeDelayAttribution(ctx);

    res.json({
      project_id: projectId,
      upload_id: uploadId,
      baseline_id: baselineId,
      delays,
    });
  }),
);

// GET /api/projects/:id/analytics/forecast
projectAnalyticsRouter.get(
  "/:id/analytics/forecast",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.query.upload_id as string | undefined);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const baselineId = await resolveBaselineId(projectId, req.query.baseline_id as string | undefined);
    const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId, baselineId ?? undefined);
    const forecast = computeCompletionForecast(ctx);

    res.json({
      project_id: projectId,
      upload_id: uploadId,
      forecast,
    });
  }),
);

// GET /api/projects/:id/analytics/scurve
projectAnalyticsRouter.get(
  "/:id/analytics/scurve",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(projectId, req.query.upload_id as string | undefined);
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const baselineId = await resolveBaselineId(projectId, req.query.baseline_id as string | undefined);
    const granularity = req.query.granularity === "month" ? "month" : "week";

    const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId, baselineId ?? undefined);
    const scurve = computeSCurve(ctx, { granularity });

    res.json(scurve);
  }),
);

// POST /api/projects/:id/analytics/ai-insights
projectAnalyticsRouter.post(
  "/:id/analytics/ai-insights",
  wrap(async (req, res) => {
    const projectId = req.params.id;
    const companyId = (req as any).companyId as string;

    if (!(await ownedProject(projectId, companyId))) {
      return badReq(res, "project", "not found", 404);
    }

    const uploadId = await resolveUploadId(
      projectId,
      (req.body?.upload_id || req.query.upload_id) as string | undefined,
    );
    if (!uploadId) {
      return badReq(res, "upload_id", "no parsed schedule found for this project", 404);
    }

    const baselineId = await resolveBaselineId(
      projectId,
      (req.body?.baseline_id || req.query.baseline_id) as string | undefined,
    );

    const dashboard = await getExecutiveDashboard(
      projectId,
      uploadId,
      companyId,
      baselineId ?? undefined,
      { include_ai: false },
    );

    const insights = await generateAIInsights(dashboard);
    res.json(insights);
  }),
);
