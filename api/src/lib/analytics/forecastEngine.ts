import { ForecastAnalyticsData, ProjectCompletionProvenance } from "./types";
import { LoadedAnalyticsContext } from "./loader";

function parseDateMs(str: string | null | undefined): number | null {
  if (!str) return null;
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d.getTime();
}

/**
 * Computes deterministic completion forecasting combining project header declarations,
 * CPM calculations, latest activity finishes, and velocity run-rates.
 */
export function computeCompletionForecast(ctx: LoadedAnalyticsContext): ForecastAnalyticsData {
  const { schedule, baseline, latestActivityFinish, cpmResult, activities } = ctx;

  const baseHeaderFinish = baseline?.planned_finish ?? null;
  const currHeaderFinish = schedule?.planned_finish ?? null;
  const baseLatestFinish = baseline?.latest_activity_finish ?? null;
  const currLatestFinish = latestActivityFinish;

  // Determine completion date source
  let completionSource: ProjectCompletionProvenance = "none";
  let sourceNote = "";

  if (baseHeaderFinish !== null && currHeaderFinish !== null) {
    completionSource = "project_header";
    sourceNote = "Project finish dates verified from schedule header declarations.";
  } else if (baseline?.cpm_project_finish_hours !== null && cpmResult.projectFinish !== null) {
    completionSource = "cpm_calculated";
    sourceNote = "Project finish hours computed from deterministic CPM network logic.";
  } else if (baseLatestFinish !== null && currLatestFinish !== null) {
    completionSource = "latest_activity_finish";
    sourceNote =
      "Project finish dates derived from latest activity finish dates (schedule header did not declare project-level finish).";
  } else {
    completionSource = "none";
    sourceNote = "Project completion date is not specified in schedule headers or activity dates.";
  }

  // Calculate variance days
  const effectiveBaseFinish =
    completionSource === "project_header" ? baseHeaderFinish : baseLatestFinish;
  const effectiveCurrFinish =
    completionSource === "project_header" ? currHeaderFinish : currLatestFinish;

  const baseMs = parseDateMs(effectiveBaseFinish);
  const currMs = parseDateMs(effectiveCurrFinish);
  let varianceDays: number | null = null;
  if (baseMs !== null && currMs !== null) {
    varianceDays = Math.round(((currMs - baseMs) / (24 * 3600 * 1000)) * 10) / 10;
  }

  // Velocity Ratio calculation
  // Expected progress to date vs actual progress
  const dataDateMs = parseDateMs(schedule?.data_date);
  let expectedProgressPct: number | null = null;
  let actualProgressPct = 0;

  let totalDuration = 0;
  let earnedDuration = 0;
  let plannedDurationToDataDate = 0;

  for (const a of activities) {
    const dur = a.duration_hours ?? 0;
    const pct = a.pct_value ?? 0;
    if (dur > 0) {
      totalDuration += dur;
      earnedDuration += (pct / 100) * dur;

      if (dataDateMs !== null && a.planned_start && a.planned_finish) {
        const startMs = parseDateMs(a.planned_start);
        const finishMs = parseDateMs(a.planned_finish);
        if (startMs !== null && finishMs !== null && finishMs > startMs) {
          if (dataDateMs >= finishMs) {
            plannedDurationToDataDate += dur;
          } else if (dataDateMs > startMs) {
            const ratio = (dataDateMs - startMs) / (finishMs - startMs);
            plannedDurationToDataDate += ratio * dur;
          }
        }
      }
    }
  }

  actualProgressPct = totalDuration > 0 ? (earnedDuration / totalDuration) * 100 : 0;
  expectedProgressPct = totalDuration > 0 && plannedDurationToDataDate > 0
    ? (plannedDurationToDataDate / totalDuration) * 100
    : null;

  let velocityRatio: number | null = null;
  let velocityStatus: ForecastAnalyticsData["velocity_status"] = "insufficient_data";

  if (expectedProgressPct !== null && expectedProgressPct > 5) {
    velocityRatio = Math.round((actualProgressPct / expectedProgressPct) * 100) / 100;
    if (velocityRatio >= 1.05) velocityStatus = "ahead";
    else if (velocityRatio >= 0.95) velocityStatus = "on_pace";
    else velocityStatus = "behind";
  }

  // Run-rate forecast finish date
  let runRateForecastFinish: string | null = null;
  let forecastSlippageDays: number | null = null;

  if (currMs !== null && velocityRatio !== null && velocityRatio > 0.2 && velocityRatio < 2.0 && dataDateMs !== null) {
    const remainingMs = Math.max(0, currMs - dataDateMs);
    const adjustedRemainingMs = remainingMs / velocityRatio;
    const forecastMs = dataDateMs + adjustedRemainingMs;
    runRateForecastFinish = new Date(forecastMs).toISOString().split("T")[0];
    forecastSlippageDays = Math.round(((forecastMs - currMs) / (24 * 3600 * 1000)) * 10) / 10;
  }

  // Confidence Rating
  let confidenceRating: ForecastAnalyticsData["confidence_rating"] = "low";
  let confidenceExplanation = "";

  if (!cpmResult.ok) {
    confidenceRating = "low";
    confidenceExplanation =
      "Low: Schedule network contains circular dependencies; forecast relies on activity date limits and empirical completion rate.";
  } else if (completionSource === "project_header" && baseline) {
    confidenceRating = "high";
    confidenceExplanation =
      "High: Schedule network is acyclic, verified CPM forward/backward passes match project header dates.";
  } else if (completionSource === "latest_activity_finish" && baseline) {
    confidenceRating = "medium";
    confidenceExplanation =
      "Medium: Derived from latest activity finish dates and baseline delta; project header dates were not explicitly declared.";
  } else {
    confidenceRating = "low";
    confidenceExplanation =
      "Low: Missing baseline or incomplete schedule dates prevent calibrated variance forecasting.";
  }

  return {
    project_completion_source: completionSource,
    source_note: sourceNote,
    baseline_completion_date: effectiveBaseFinish,
    current_projected_completion_date: effectiveCurrFinish,
    latest_activity_finish_date: currLatestFinish,
    completion_variance_days: varianceDays,
    velocity_ratio: velocityRatio,
    velocity_status: velocityStatus,
    run_rate_forecast_finish: runRateForecastFinish,
    forecast_slippage_days: forecastSlippageDays,
    confidence_rating: confidenceRating,
    confidence_explanation: confidenceExplanation,
  };
}
