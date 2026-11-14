import { Router } from "express";
import { pool } from "../db/pool";
import { requireCompanyContext } from "../middleware/auth";
import { loadScheduleAnalyticsData } from "../lib/analytics/loader";
import {
  generateHealthAuditCsv,
  generateBaselineComparisonCsv,
  generateCriticalPathCsv,
} from "../lib/reporting/csvExport";
import { generateExecutiveHtmlReport } from "../lib/reporting/htmlReport";

export const reportsRouter = Router();
reportsRouter.use(requireCompanyContext);

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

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

// GET /api/projects/:id/reports/health.csv
reportsRouter.get(
  "/:id/reports/health.csv",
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
    const csv = generateHealthAuditCsv(ctx);

    const safeFilename = `health-audit-${ctx.project.name.toLowerCase().replace(/[^a-z0-9_-]/g, "_")}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
    res.send(csv);
  }),
);

// GET /api/projects/:id/reports/comparison.csv
reportsRouter.get(
  "/:id/reports/comparison.csv",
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
    const csv = generateBaselineComparisonCsv(ctx);

    const safeFilename = `baseline-comparison-${ctx.project.name.toLowerCase().replace(/[^a-z0-9_-]/g, "_")}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
    res.send(csv);
  }),
);

// GET /api/projects/:id/reports/critical-path.csv
reportsRouter.get(
  "/:id/reports/critical-path.csv",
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
    const csv = generateCriticalPathCsv(ctx);

    const safeFilename = `critical-path-${ctx.project.name.toLowerCase().replace(/[^a-z0-9_-]/g, "_")}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
    res.send(csv);
  }),
);

// GET /api/projects/:id/reports/executive-summary.html
reportsRouter.get(
  "/:id/reports/executive-summary.html",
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
    const html = generateExecutiveHtmlReport(ctx);

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  }),
);
