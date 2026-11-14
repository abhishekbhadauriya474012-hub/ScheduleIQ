import { ExecutiveDashboardPayload } from "./types";
import { loadScheduleAnalyticsData } from "./loader";
import { computeScheduleHealth } from "./healthEngine";
import { computeCriticalRisk } from "./riskEngine";
import { computeProgressAnalytics } from "./progressEngine";
import { computeDelayAttribution } from "./attributionEngine";
import { computeCompletionForecast } from "./forecastEngine";
import { generateAIInsights } from "./aiInsightsService";
import { log } from "../logger";

export interface DashboardOptions {
  include_ai?: boolean;
}

/**
 * Builds the consolidated Executive Dashboard payload for a project schedule.
 */
export async function getExecutiveDashboard(
  projectId: string,
  uploadId: string,
  companyId: string,
  baselineId?: string,
  options?: DashboardOptions,
): Promise<ExecutiveDashboardPayload> {
  const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId, baselineId);

  const health = computeScheduleHealth(ctx);
  const risk = computeCriticalRisk(ctx);
  const progress = computeProgressAnalytics(ctx);
  const delays = computeDelayAttribution(ctx);
  const forecast = computeCompletionForecast(ctx);

  const payload: ExecutiveDashboardPayload = {
    project_id: ctx.project.id,
    project_name: ctx.project.name,
    upload_id: ctx.upload.id,
    filename: ctx.upload.filename,
    upload_date: ctx.upload.created_at,
    data_date: ctx.schedule?.data_date ?? null,
    baseline_id: ctx.baseline?.id ?? null,
    baseline_name: ctx.baseline?.name ?? null,
    data_quality: ctx.dataQuality,
    health,
    risk,
    progress,
    delays,
    forecast,
  };

  if (options?.include_ai) {
    try {
      payload.ai_insights = await generateAIInsights(payload);
    } catch (err: any) {
      log.warn("Failed to generate AI insights for dashboard", { error: err?.message });
    }
  }

  return payload;
}
