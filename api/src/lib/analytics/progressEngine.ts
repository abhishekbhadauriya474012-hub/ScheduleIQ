import { OverdueActivity, ProgressAnalyticsData } from "./types";
import { LoadedAnalyticsContext } from "./loader";

/**
 * Computes progress and performance analytics, duration-weighted completion,
 * overdue activity detection, and Earned Value availability disclosure.
 */
export function computeProgressAnalytics(ctx: LoadedAnalyticsContext): ProgressAnalyticsData {
  const { activities, schedule } = ctx;
  const total = activities.length;

  let completedCount = 0;
  let inProgressCount = 0;
  let notStartedCount = 0;

  let sumPct = 0;
  let weightedProgressSum = 0;
  let totalDurationSum = 0;

  const dataDateStr = schedule?.data_date;
  const dataDateMs = dataDateStr ? new Date(dataDateStr).getTime() : null;

  const overdueList: OverdueActivity[] = [];

  for (const a of activities) {
    if (a.status === "completed") {
      completedCount++;
    } else if (a.status === "in_progress") {
      inProgressCount++;
    } else {
      notStartedCount++;
    }

    const pct = a.pct_value ?? 0;
    sumPct += pct;

    const dur = a.duration_hours;
    if (dur !== null && dur > 0) {
      weightedProgressSum += (pct / 100) * dur;
      totalDurationSum += dur;
    }

    // Overdue check: activity is not finished, but its planned finish is before the project status date
    if (a.status !== "completed" && a.planned_finish && dataDateMs !== null) {
      const finishMs = new Date(a.planned_finish).getTime();
      if (!isNaN(finishMs) && finishMs < dataDateMs) {
        const slipDays = Math.round(((dataDateMs - finishMs) / (24 * 3600 * 1000)) * 10) / 10;
        overdueList.push({
          activity_id: a.source_id,
          code: a.code,
          name: a.name,
          planned_finish: a.planned_finish,
          data_date: dataDateStr ?? null,
          slip_days: slipDays,
          pct_value: a.pct_value,
        });
      }
    }
  }

  // Sort overdue activities descending by slip days
  overdueList.sort((a, b) => (b.slip_days ?? 0) - (a.slip_days ?? 0));

  const calcPct = (cnt: number) => (total > 0 ? Math.round((cnt / total) * 1000) / 10 : 0);

  const unweightedAvg = total > 0 ? Math.round((sumPct / total) * 10) / 10 : 0;
  const durationWeightedPct =
    totalDurationSum > 0 ? Math.round((weightedProgressSum / totalDurationSum) * 1000) / 10 : null;

  return {
    total_activities: total,
    completed_count: completedCount,
    in_progress_count: inProgressCount,
    not_started_count: notStartedCount,
    completed_pct: calcPct(completedCount),
    in_progress_pct: calcPct(inProgressCount),
    not_started_pct: calcPct(notStartedCount),
    unweighted_average_progress_pct: unweightedAvg,
    duration_weighted_progress_pct: durationWeightedPct,
    overdue_activities_count: overdueList.length,
    overdue_activities: overdueList.slice(0, 50),
    data_date: dataDateStr ?? null,
    earned_value_available: false,
    earned_value_disclaimer:
      "Cost-based Earned Value metrics (SPI/CPI) are not available because the source schedule export does not carry cost loading (BAC/PV/EV/AC). Duration-weighted progress is provided as the verified schedule progress indicator.",
  };
}
