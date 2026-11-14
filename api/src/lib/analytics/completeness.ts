import { AnalyticsDataQuality } from "./types";
import type { CpmResult } from "../cpm";

export interface CompletenessInput {
  activities: Array<{
    source_id: string;
    planned_start: string | null;
    planned_finish: string | null;
    actual_start: string | null;
    actual_finish: string | null;
    duration_hours: number | null;
    pct_value: number | null;
    status: string | null;
    type: string | null;
    source_total_float_hours?: number | null;
    source_is_critical?: boolean | null;
  }>;
  relationships: Array<{
    source_id: string;
    predecessor_id: string;
    successor_id: string;
    type: string | null;
  }>;
  schedule: {
    planned_start: string | null;
    planned_finish: string | null;
    data_date: string | null;
  } | null;
  hasBaseline: boolean;
  cpmResult: CpmResult;
}

export function evaluateDataQuality(input: CompletenessInput): AnalyticsDataQuality {
  const { activities, relationships, schedule, hasBaseline, cpmResult } = input;
  const total = activities.length;
  const issues: string[] = [];

  if (total === 0) {
    return {
      total_activities: 0,
      total_relationships: relationships.length,
      has_baseline: hasBaseline,
      has_data_date: !!schedule?.data_date,
      has_planned_dates_pct: 0,
      has_actual_dates_pct: 0,
      has_durations_pct: 0,
      has_progress_pct: 0,
      has_float_data: false,
      has_circular_dependency: !cpmResult.ok,
      cpm_ok: cpmResult.ok,
      issues: ["Schedule contains 0 activities."],
      completeness_score: 0,
    };
  }

  // 1. Planned Dates Completeness
  const withPlannedDates = activities.filter((a) => a.planned_start !== null && a.planned_finish !== null).length;
  const plannedPct = Math.round((withPlannedDates / total) * 100);
  if (plannedPct < 100) {
    issues.push(`${total - withPlannedDates} activities lack complete planned start/finish dates.`);
  }

  // 2. Durations Completeness (excluding pure milestones which legitimately have 0)
  const withDurations = activities.filter((a) => a.duration_hours !== null).length;
  const durationsPct = Math.round((withDurations / total) * 100);
  if (durationsPct < 100) {
    issues.push(`${total - withDurations} activities have null duration.`);
  }

  // 3. Actual Dates for In-Progress / Completed
  const startedOrCompleted = activities.filter((a) => a.status === "in_progress" || a.status === "completed");
  let validActuals = 0;
  for (const a of startedOrCompleted) {
    if (a.status === "completed" && a.actual_start && a.actual_finish) validActuals++;
    else if (a.status === "in_progress" && a.actual_start) validActuals++;
  }
  const actualPct = startedOrCompleted.length > 0 ? Math.round((validActuals / startedOrCompleted.length) * 100) : 100;
  if (actualPct < 100) {
    issues.push(`${startedOrCompleted.length - validActuals} started/completed activities lack required actual dates.`);
  }

  // 4. Progress Values
  const withProgress = activities.filter((a) => a.pct_value !== null).length;
  const progressPct = Math.round((withProgress / total) * 100);

  // 5. Baseline availability
  if (!hasBaseline) {
    issues.push("No approved baseline snapshot established for this project; comparison analytics degraded.");
  }

  // 6. Data Date availability
  const hasDataDate = !!schedule?.data_date;
  if (!hasDataDate) {
    issues.push("Project status date (data_date) is missing from schedule header.");
  }

  // 7. Float & CPM Network Health
  const hasCpmFloat = cpmResult.ok && !!cpmResult.activities && cpmResult.activities.length > 0;
  const hasSourceFloat = activities.some((a) => a.source_total_float_hours !== null);
  const hasFloatData = hasCpmFloat || hasSourceFloat;

  const hasCycle = !cpmResult.ok && cpmResult.issues.some((i) => i.code === "circular_dependency");
  if (hasCycle) {
    issues.push("Network logic contains circular dependencies (CPM aborted). Criticality and float may be degraded.");
  }

  // 8. Relationships
  if (relationships.length === 0 && total > 1) {
    issues.push("No dependency relationships declared in schedule; network has zero logic links.");
  }

  // Calculate composite completeness score (0-100)
  // Weighted: planned dates (25%), durations (20%), logic presence (20%), CPM health (20%), data date (10%), baseline (5%)
  let score = 0;
  score += (plannedPct / 100) * 25;
  score += (durationsPct / 100) * 20;
  score += (relationships.length > 0 ? 1 : 0) * 20;
  score += (cpmResult.ok ? 1 : hasSourceFloat ? 0.6 : 0.2) * 20;
  score += (hasDataDate ? 1 : 0) * 10;
  score += (hasBaseline ? 1 : 0) * 5;

  return {
    total_activities: total,
    total_relationships: relationships.length,
    has_baseline: hasBaseline,
    has_data_date: hasDataDate,
    has_planned_dates_pct: plannedPct,
    has_actual_dates_pct: actualPct,
    has_durations_pct: durationsPct,
    has_progress_pct: progressPct,
    has_float_data: hasFloatData,
    has_circular_dependency: hasCycle,
    cpm_ok: cpmResult.ok,
    issues,
    completeness_score: Math.round(score),
  };
}

export const computeScheduleCompleteness = evaluateDataQuality;
