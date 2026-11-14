import { LoadedAnalyticsContext, LoadedAnalyticsActivity } from "./loader";
import { computeProgressAnalytics } from "./progressEngine";
import { computeCompletionForecast } from "./forecastEngine";

export interface SCurveDataPoint {
  date: string; // YYYY-MM-DD
  timestamp_ms: number;
  planned_early_pct: number; // 0.0 to 100.0
  planned_late_pct: number | null; // null if late dates unavailable (e.g. cycles)
  actual_pct: number | null; // null after data_date
  forecast_pct: number | null; // null before data_date
  baseline_pct: number | null; // null if no baseline
}

export interface SCurvePayload {
  project_id: string;
  upload_id: string;
  data_date: string | null;
  start_date: string;
  planned_finish_date: string | null;
  projected_finish_date: string | null;
  baseline_finish_date: string | null;
  granularity: "week" | "month";
  current_actual_progress_pct: number;
  points: SCurveDataPoint[];
  provenance: {
    has_late_dates: boolean;
    has_baseline: boolean;
    calculation_method: string;
    assumptions: string[];
  };
}

export interface SCurveOptions {
  granularity?: "week" | "month";
}

function parseMs(d: string | null | undefined): number | null {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : t;
}

function formatDate(ms: number): string {
  return new Date(ms).toISOString().split("T")[0];
}

/**
 * Computes deterministic multi-period cumulative progress S-Curves.
 * Enforces monotonicity (non-decreasing) and 0.0% to 100.0% bounds.
 */
export function computeSCurve(
  ctx: LoadedAnalyticsContext,
  options?: SCurveOptions,
): SCurvePayload {
  const granularity = options?.granularity ?? "week";
  const { activities, baseline, schedule, cpmResult } = ctx;

  const progress = computeProgressAnalytics(ctx);
  const forecast = computeCompletionForecast(ctx);

  const currentActualPct =
    progress.duration_weighted_progress_pct ??
    progress.unweighted_average_progress_pct;

  // 1. Determine timeline bounds
  const dataDateMs = parseMs(schedule?.data_date);
  const plannedStartMs = parseMs(schedule?.planned_start);
  const plannedFinishMs = parseMs(schedule?.planned_finish);
  const projectedFinishMs = parseMs(forecast.current_projected_completion_date);
  const baselineFinishMs = parseMs(baseline?.planned_finish ?? baseline?.latest_activity_finish);

  // Find min activity start and max activity finish across all activities
  let minStart = plannedStartMs ?? Number.POSITIVE_INFINITY;
  let maxFinish = plannedFinishMs ?? Number.NEGATIVE_INFINITY;

  for (const a of activities) {
    const s = parseMs(a.actual_start) ?? parseMs(a.planned_start);
    const f = parseMs(a.actual_finish) ?? parseMs(a.planned_finish);
    if (s !== null && s < minStart) minStart = s;
    if (f !== null && f > maxFinish) maxFinish = f;
  }

  if (projectedFinishMs && projectedFinishMs > maxFinish) maxFinish = projectedFinishMs;
  if (baselineFinishMs && baselineFinishMs > maxFinish) maxFinish = baselineFinishMs;

  if (minStart === Number.POSITIVE_INFINITY) {
    minStart = Date.now() - 30 * 86400000;
  }
  if (maxFinish === Number.NEGATIVE_INFINITY || maxFinish <= minStart) {
    maxFinish = minStart + 180 * 86400000;
  }

  // 2. Build time bucket intervals (weekly or monthly)
  const stepMs = granularity === "month" ? 30 * 86400000 : 7 * 86400000;
  const timeBuckets: number[] = [];
  let cur = minStart;
  while (cur < maxFinish) {
    timeBuckets.push(cur);
    cur += stepMs;
  }
  timeBuckets.push(maxFinish);

  // If dataDate exists and is within range, ensure it is included as an exact point
  if (dataDateMs && dataDateMs >= minStart && dataDateMs <= maxFinish) {
    if (!timeBuckets.some((t) => Math.abs(t - dataDateMs) < 86400000 / 2)) {
      timeBuckets.push(dataDateMs);
      timeBuckets.sort((a, b) => a - b);
    }
  }

  // 3. Weighting setup
  const totalDuration = activities.reduce((sum, a) => sum + (a.duration_hours && a.duration_hours > 0 ? a.duration_hours : 8), 0);
  const hasLateDates = cpmResult.ok && activities.some((a) => a.late_start_hours !== null && a.late_finish_hours !== null);

  // Helper for linear progress fraction of an activity at time t
  const activityFractionAt = (startMs: number | null, finishMs: number | null, t: number): number => {
    if (startMs === null || finishMs === null || finishMs <= startMs) return t >= (startMs ?? finishMs ?? 0) ? 1 : 0;
    if (t <= startMs) return 0;
    if (t >= finishMs) return 1;
    return (t - startMs) / (finishMs - startMs);
  };

  // 4. Calculate curve values for each time bucket
  const points: SCurveDataPoint[] = [];

  let lastPlannedEarly = 0;
  let lastPlannedLate = 0;
  let lastActual = 0;
  let lastBaseline = 0;

  // Baseline activities map
  const baselineActs = baseline ? Array.from(baseline.activities.values()) : [];
  const baselineTotalDuration = baselineActs.reduce((sum, a) => sum + (a.duration_hours && a.duration_hours > 0 ? a.duration_hours : 8), 0);

  for (let i = 0; i < timeBuckets.length; i++) {
    const t = timeBuckets[i];
    const isFirst = i === 0;
    const isLast = i === timeBuckets.length - 1;

    // A. Planned Early Progress
    let earlySum = 0;
    let lateSum = 0;

    for (const a of activities) {
      const d = a.duration_hours && a.duration_hours > 0 ? a.duration_hours : 8;
      const s = parseMs(a.planned_start) ?? minStart;
      const f = parseMs(a.planned_finish) ?? maxFinish;
      earlySum += d * activityFractionAt(s, f, t);

      if (hasLateDates) {
        // When CPM calculated late start/finish hours exist relative to minStart
        const lateStartMs = a.late_start_hours !== null ? minStart + a.late_start_hours * 3600000 : s;
        const lateFinishMs = a.late_finish_hours !== null ? minStart + a.late_finish_hours * 3600000 : f;
        lateSum += d * activityFractionAt(lateStartMs, lateFinishMs, t);
      }
    }

    let plannedEarly = isFirst ? 0 : isLast ? 100 : Math.round((earlySum / totalDuration) * 1000) / 10;
    plannedEarly = Math.max(lastPlannedEarly, Math.min(100, plannedEarly)); // enforce monotonicity
    lastPlannedEarly = plannedEarly;

    let plannedLate: number | null = null;
    if (hasLateDates) {
      let latePct = isFirst ? 0 : isLast ? 100 : Math.round((lateSum / totalDuration) * 1000) / 10;
      latePct = Math.max(lastPlannedLate, Math.min(100, Math.min(plannedEarly, latePct)));
      lastPlannedLate = latePct;
      plannedLate = latePct;
    }

    // B. Actual Progress (only for t <= dataDateMs)
    let actualPct: number | null = null;
    if (dataDateMs === null || t <= dataDateMs) {
      if (isFirst) {
        actualPct = 0;
      } else if (dataDateMs !== null && t === dataDateMs) {
        actualPct = currentActualPct;
      } else {
        // Cumulative progress earned up to t based on completed and in-progress tasks
        let actSum = 0;
        for (const a of activities) {
          const d = a.duration_hours && a.duration_hours > 0 ? a.duration_hours : 8;
          const aStart = parseMs(a.actual_start) ?? parseMs(a.planned_start);
          const aFinish = parseMs(a.actual_finish) ?? parseMs(a.planned_finish);

          if (a.status === "completed") {
            if (aFinish !== null && aFinish <= t) {
              actSum += d * 1.0;
            } else if (aStart !== null && aStart <= t) {
              actSum += d * activityFractionAt(aStart, aFinish, t);
            }
          } else if (a.status === "in_progress") {
            if (aStart !== null && aStart <= t) {
              const currentPct = (a.pct_value ?? 50) / 100;
              const frac = activityFractionAt(aStart, dataDateMs ?? t, t);
              actSum += d * Math.min(currentPct, frac * currentPct);
            }
          }
        }
        let calc = Math.round((actSum / totalDuration) * 1000) / 10;
        calc = Math.max(lastActual, Math.min(currentActualPct, calc));
        actualPct = calc;
      }
      lastActual = actualPct;
    }

    // C. Forecast Progress (starts from actual progress at data_date and projects to 100% at projected finish)
    let forecastPct: number | null = null;
    if (dataDateMs !== null && t >= dataDateMs) {
      if (t === dataDateMs) {
        forecastPct = currentActualPct;
      } else if (projectedFinishMs !== null && projectedFinishMs > dataDateMs) {
        if (t >= projectedFinishMs) {
          forecastPct = 100.0;
        } else {
          const progressFraction = (t - dataDateMs) / (projectedFinishMs - dataDateMs);
          const remainingPct = 100.0 - currentActualPct;
          forecastPct = Math.round((currentActualPct + remainingPct * progressFraction) * 10) / 10;
          forecastPct = Math.max(currentActualPct, Math.min(100, forecastPct));
        }
      } else {
        forecastPct = plannedEarly;
      }
    }

    // D. Baseline Progress
    let baselinePct: number | null = null;
    if (baseline && baselineActs.length > 0) {
      let bSum = 0;
      for (const ba of baselineActs) {
        const d = ba.duration_hours && ba.duration_hours > 0 ? ba.duration_hours : 8;
        const bs = parseMs(ba.planned_start) ?? minStart;
        const bf = parseMs(ba.planned_finish) ?? (baselineFinishMs ?? maxFinish);
        bSum += d * activityFractionAt(bs, bf, t);
      }
      let bCalc = isFirst ? 0 : isLast ? 100 : Math.round((bSum / baselineTotalDuration) * 1000) / 10;
      bCalc = Math.max(lastBaseline, Math.min(100, bCalc));
      lastBaseline = bCalc;
      baselinePct = bCalc;
    }

    points.push({
      date: formatDate(t),
      timestamp_ms: t,
      planned_early_pct: plannedEarly,
      planned_late_pct: plannedLate,
      actual_pct: actualPct,
      forecast_pct: forecastPct,
      baseline_pct: baselinePct,
    });
  }

  return {
    project_id: ctx.project.id,
    upload_id: ctx.upload.id,
    data_date: schedule?.data_date ?? null,
    start_date: formatDate(minStart),
    planned_finish_date: plannedFinishMs ? formatDate(plannedFinishMs) : null,
    projected_finish_date: projectedFinishMs ? formatDate(projectedFinishMs) : null,
    baseline_finish_date: baselineFinishMs ? formatDate(baselineFinishMs) : null,
    granularity,
    current_actual_progress_pct: currentActualPct,
    points,
    provenance: {
      has_late_dates: hasLateDates,
      has_baseline: Boolean(baseline),
      calculation_method: "duration_weighted_linear_segmentation",
      assumptions: [
        "Activity progress distributed linearly between start and finish dates.",
        "Total duration weighted by activity duration_hours (fallback 8h for zero-duration tasks).",
        "Forecast progress anchored to status date actual progress and projected to forecast completion date.",
        "Curves strictly enforce monotonicity and 0.0% to 100.0% bounds.",
      ],
    },
  };
}
