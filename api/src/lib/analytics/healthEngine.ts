import { HealthIndicatorResult, ScheduleHealthData } from "./types";
import { LoadedAnalyticsContext, LoadedAnalyticsActivity } from "./loader";

/**
 * Evaluates schedule health using a deterministic, DCMA-inspired 10-point indicator system.
 */
export function computeScheduleHealth(ctx: LoadedAnalyticsContext): ScheduleHealthData {
  const { activities, relationships, baseline, cpmResult, schedule } = ctx;
  const total = activities.length;
  const indicators: HealthIndicatorResult[] = [];

  const activityIdsSet = new Set(activities.map((a) => a.source_id));
  const dataDateStr = schedule?.data_date;
  const dataDateMs = dataDateStr ? new Date(dataDateStr).getTime() : null;

  // 1. Missing Logic (Completely disconnected activities: 0 predecessors AND 0 successors)
  const nonMilestones = activities.filter((a) => !a.type?.includes("milestone") && a.duration_hours !== 0);
  const disconnected = nonMilestones.filter((a) => a.predecessors.length === 0 && a.successors.length === 0);
  const disconnectedRatio = nonMilestones.length > 0 ? (disconnected.length / nonMilestones.length) * 100 : 0;
  const missingLogicScore = Math.max(0, Math.round(100 - disconnectedRatio * 5));
  indicators.push({
    id: "missing_logic",
    name: "Missing Logic (Dangling Activities)",
    category: "logic",
    severity: disconnected.length > 0 ? "critical" : "pass",
    score: missingLogicScore,
    weight: 12,
    defect_count: disconnected.length,
    applicable_count: nonMilestones.length,
    defect_ratio_pct: Math.round(disconnectedRatio * 10) / 10,
    threshold_target: "0%",
    passed: disconnected.length === 0,
    explanation: `${disconnected.length} task(s) have neither predecessors nor successors (completely unlinked from project network).`,
    violating_activity_ids: disconnected.map((a) => a.source_id),
    violating_activity_codes: disconnected.map((a) => a.code || a.source_id).slice(0, 50),
  });

  // 2. Invalid Relationships (Relationships referencing non-existent tasks)
  const invalidRels = relationships.filter(
    (r) => !activityIdsSet.has(r.predecessor_id) || !activityIdsSet.has(r.successor_id),
  );
  indicators.push({
    id: "invalid_relationships",
    name: "Invalid / Broken Relationship References",
    category: "integrity",
    severity: invalidRels.length > 0 ? "critical" : "pass",
    score: invalidRels.length > 0 ? 0 : 100,
    weight: 10,
    defect_count: invalidRels.length,
    applicable_count: relationships.length,
    defect_ratio_pct: relationships.length > 0 ? Math.round((invalidRels.length / relationships.length) * 1000) / 10 : 0,
    threshold_target: "0",
    passed: invalidRels.length === 0,
    explanation: `${invalidRels.length} relationship(s) reference non-existent predecessor or successor activity IDs.`,
    violating_activity_ids: invalidRels.map((r) => r.source_id),
    violating_activity_codes: invalidRels.map((r) => r.source_id).slice(0, 50),
  });

  // 3. Open Ends (Missing Predecessors excluding start milestones, Missing Successors excluding finish milestones)
  const openEnds: LoadedAnalyticsActivity[] = [];
  for (const a of activities) {
    const isStartMilestone = a.type === "start_milestone";
    const isFinishMilestone = a.type === "finish_milestone";
    const missingPred = a.predecessors.length === 0 && !isStartMilestone;
    const missingSucc = a.successors.length === 0 && !isFinishMilestone;
    if (missingPred || missingSucc) {
      openEnds.push(a);
    }
  }
  const openEndRatio = total > 0 ? (openEnds.length / total) * 100 : 0;
  const openEndScore = Math.max(0, Math.round(100 - Math.max(0, openEndRatio - 5) * 4));
  indicators.push({
    id: "open_ends",
    name: "Open-Ended Logic (Missing Predecessors / Successors)",
    category: "logic",
    severity: openEndRatio > 5 ? "warning" : "pass",
    score: openEndScore,
    weight: 12,
    defect_count: openEnds.length,
    applicable_count: total,
    defect_ratio_pct: Math.round(openEndRatio * 10) / 10,
    threshold_target: "≤ 5.0%",
    passed: openEndRatio <= 5.0,
    explanation: `${openEnds.length} activity(s) (${Math.round(openEndRatio)}%) lack predecessors or successors, violating the closed-network DCMA rule.`,
    violating_activity_ids: openEnds.map((a) => a.source_id),
    violating_activity_codes: openEnds.map((a) => a.code || a.source_id).slice(0, 50),
  });

  // 4. Circular Dependencies (Hard cycle detection in CPM)
  const hasCycle = !cpmResult?.ok && (cpmResult?.issues?.some((i) => i.code === "circular_dependency") ?? false);
  indicators.push({
    id: "circular_dependencies",
    name: "Circular Dependency Network Cycles",
    category: "integrity",
    severity: hasCycle ? "critical" : "pass",
    score: hasCycle ? 0 : 100,
    weight: 15,
    defect_count: hasCycle ? 1 : 0,
    applicable_count: 1,
    defect_ratio_pct: hasCycle ? 100 : 0,
    threshold_target: "0",
    passed: !hasCycle,
    explanation: hasCycle
      ? "Network logic contains circular dependency loops, causing CPM calculation to halt deterministically."
      : "Schedule network logic is completely acyclic and topological order is verifiable.",
    violating_activity_ids: hasCycle
      ? (cpmResult?.issues?.filter((i) => i.code === "circular_dependency").map((i) => i.message) ?? [])
      : [],
    violating_activity_codes: [],
  });

  // 5. Negative Total Float (Missed contractual completion dates or hard constraints)
  const negativeFloatActs = activities.filter((a) => a.total_float_hours !== null && a.total_float_hours < 0);
  const negFloatRatio = total > 0 ? (negativeFloatActs.length / total) * 100 : 0;
  const negFloatScore = Math.max(0, Math.round(100 - negFloatRatio * 10));
  indicators.push({
    id: "negative_float",
    name: "Negative Total Float",
    category: "float",
    severity: negativeFloatActs.length > 0 ? "critical" : "pass",
    score: negFloatScore,
    weight: 12,
    defect_count: negativeFloatActs.length,
    applicable_count: total,
    defect_ratio_pct: Math.round(negFloatRatio * 10) / 10,
    threshold_target: "0%",
    passed: negativeFloatActs.length === 0,
    explanation: `${negativeFloatActs.length} activity(s) have negative total float, indicating late completion beyond target or mandatory constraints.`,
    violating_activity_ids: negativeFloatActs.map((a) => a.source_id),
    violating_activity_codes: negativeFloatActs.map((a) => a.code || a.source_id).slice(0, 50),
  });

  // 6. Excessive / Hard Date Constraints
  const constrainedActs = activities.filter((a) => a.constraint_type_raw !== null && a.constraint_type_raw.trim() !== "");
  const constrRatio = total > 0 ? (constrainedActs.length / total) * 100 : 0;
  const constrScore = Math.max(0, Math.round(100 - Math.max(0, constrRatio - 5) * 5));
  indicators.push({
    id: "excessive_constraints",
    name: "Hard / Artificial Date Constraints",
    category: "constraints",
    severity: constrRatio > 5 ? "warning" : "pass",
    score: constrScore,
    weight: 8,
    defect_count: constrainedActs.length,
    applicable_count: total,
    defect_ratio_pct: Math.round(constrRatio * 10) / 10,
    threshold_target: "≤ 5.0%",
    passed: constrRatio <= 5.0,
    explanation: `${constrainedActs.length} activity(s) (${Math.round(constrRatio)}%) have manual date constraints overriding dynamic network logic.`,
    violating_activity_ids: constrainedActs.map((a) => a.source_id),
    violating_activity_codes: constrainedActs.map((a) => a.code || a.source_id).slice(0, 50),
  });

  // 7. High Duration Tasks (DCMA threshold > 352 hours / 44 working days)
  const highDurationTasks = nonMilestones.filter((a) => a.duration_hours !== null && a.duration_hours > 352);
  const highDurRatio = nonMilestones.length > 0 ? (highDurationTasks.length / nonMilestones.length) * 100 : 0;
  const highDurScore = Math.max(0, Math.round(100 - Math.max(0, highDurRatio - 5) * 5));
  indicators.push({
    id: "high_duration",
    name: "High Duration Tasks (> 44 Days / 352 Hours)",
    category: "duration",
    severity: highDurRatio > 5 ? "warning" : "pass",
    score: highDurScore,
    weight: 8,
    defect_count: highDurationTasks.length,
    applicable_count: nonMilestones.length,
    defect_ratio_pct: Math.round(highDurRatio * 10) / 10,
    threshold_target: "≤ 5.0%",
    passed: highDurRatio <= 5.0,
    explanation: `${highDurationTasks.length} task(s) exceed 352 hours duration without sufficient WBS decomposition.`,
    violating_activity_ids: highDurationTasks.map((a) => a.source_id),
    violating_activity_codes: highDurationTasks.map((a) => a.code || a.source_id).slice(0, 50),
  });

  // 8. Missing Progress Data (Inconsistencies in percent complete vs status)
  const progressAnomalies = activities.filter((a) => {
    if (a.status === "completed" && a.pct_value !== null && a.pct_value < 100) return true;
    if (a.status === "not_started" && a.pct_value !== null && a.pct_value > 0) return true;
    if (a.status === "in_progress" && (a.pct_value === null || a.pct_value <= 0 || a.pct_value >= 100)) return true;
    return false;
  });
  const progRatio = total > 0 ? (progressAnomalies.length / total) * 100 : 0;
  const progScore = Math.max(0, Math.round(100 - progRatio * 5));
  indicators.push({
    id: "progress_data_quality",
    name: "Progress Completeness & Status Alignment",
    category: "progress",
    severity: progressAnomalies.length > 0 ? "warning" : "pass",
    score: progScore,
    weight: 8,
    defect_count: progressAnomalies.length,
    applicable_count: total,
    defect_ratio_pct: Math.round(progRatio * 10) / 10,
    threshold_target: "0%",
    passed: progressAnomalies.length === 0,
    explanation: `${progressAnomalies.length} activity(s) have conflicting status vs percent complete values.`,
    violating_activity_ids: progressAnomalies.map((a) => a.source_id),
    violating_activity_codes: progressAnomalies.map((a) => a.code || a.source_id).slice(0, 50),
  });

  // 9. Actual Dates Validity & Future Cutoff (DCMA Check 10 & 12)
  const actualDateCols = ctx.actualDateColumns ?? {
    startAvailable: ctx.hasActualDateColumns ?? ctx.schedule?.has_actual_date_columns ?? false,
    finishAvailable: ctx.hasActualDateColumns ?? ctx.schedule?.has_actual_date_columns ?? false,
  };
  const { startAvailable, finishAvailable } = actualDateCols;

  const startedOrCompleted = activities.filter(
    (a) => a.status === "completed" || a.status === "in_progress",
  );

  let actualDateDefects: typeof activities = [];
  let hasFutureDateViolation = false;
  let actualDatesExplanation = "";
  let actualDateSeverity: HealthIndicatorResult["severity"] = "pass";
  let actualDateScore: number | null = 100;
  let actualDatePassed = true;
  let actualDateStatus: string | undefined = undefined;
  let applicableCount = 0;

  if (!startAvailable && !finishAvailable) {
    // Both actual-date columns are unavailable in the source export
    actualDateSeverity = "info";
    actualDatePassed = false;
    actualDateScore = null;
    actualDateDefects = [];
    applicableCount = 0;
    actualDateStatus = "NOT VERIFIABLE";
    actualDatesExplanation =
      "Actual-date quality cannot be verified because the XER TASK table does not declare the required actual-date columns (act_start_date / act_end_date).";
  } else if (startedOrCompleted.length === 0) {
    // Schedule has not commenced; no actual dates required for not-started activities
    actualDateSeverity = "info";
    actualDatePassed = false;
    actualDateScore = null;
    actualDateDefects = [];
    applicableCount = 0;
    actualDateStatus = "NOT APPLICABLE";
    actualDatesExplanation =
      "Schedule has not commenced; no actual dates are required for not-started activities.";
  } else {
    // At least one column is available, and started/completed activities exist
    applicableCount = startedOrCompleted.length;
    actualDateDefects = activities.filter((a) => {
      let isDefect = false;

      // Validate actual_start only when startAvailable
      if (startAvailable) {
        if ((a.status === "in_progress" || a.status === "completed") && !a.actual_start) {
          isDefect = true;
        }
        if (a.actual_start && dataDateMs !== null && new Date(a.actual_start).getTime() > dataDateMs) {
          isDefect = true;
          hasFutureDateViolation = true;
        }
      }

      // Validate actual_finish only when finishAvailable
      if (finishAvailable) {
        if (a.status === "completed" && !a.actual_finish) {
          isDefect = true;
        }
        if (a.actual_finish && dataDateMs !== null && new Date(a.actual_finish).getTime() > dataDateMs) {
          isDefect = true;
          hasFutureDateViolation = true;
        }
      }

      return isDefect;
    });

    const defectRatio =
      applicableCount > 0 ? (actualDateDefects.length / applicableCount) * 100 : 0;
    actualDatePassed = actualDateDefects.length === 0;

    if (hasFutureDateViolation) {
      actualDateSeverity = "critical";
      actualDateScore = 0;
      actualDateStatus = "CRITICAL DEFECT";
      actualDatesExplanation = `${actualDateDefects.length} activity(s) have recorded actual dates after the status cutoff (data date).`;
    } else if (actualDateDefects.length > 0) {
      actualDateSeverity = "warning";
      actualDateScore = Math.max(0, Math.round(100 - defectRatio * 5));
      actualDateStatus = "WARNING";
      const missingWhat =
        startAvailable && !finishAvailable
          ? "actual start dates"
          : !startAvailable && finishAvailable
          ? "actual finish dates"
          : "required actual dates";
      actualDatesExplanation = `${actualDateDefects.length} activity(s) lack ${missingWhat}.`;
    } else {
      actualDateSeverity = "pass";
      actualDateScore = 100;
      actualDateStatus = "VERIFIED";
      const verifiedWhat =
        startAvailable && finishAvailable
          ? "All completed and in-progress activities carry valid actual dates adhering to the status date cutoff."
          : startAvailable
          ? "All started/completed activities carry valid actual start dates (source export does not declare actual finish column)."
          : "All completed activities carry valid actual finish dates (source export does not declare actual start column).";
      actualDatesExplanation = verifiedWhat;
    }
  }

  const actualDateRatio = applicableCount > 0 ? Math.round((actualDateDefects.length / applicableCount) * 1000) / 10 : 0;

  indicators.push({
    id: "actual_dates_quality",
    name: "Actual Dates Validity & Future Cutoff",
    category: "progress",
    severity: actualDateSeverity,
    status: actualDateStatus,
    score: actualDateScore,
    weight: 10,
    defect_count: actualDateDefects.length,
    applicable_count: applicableCount,
    defect_ratio_pct: actualDateRatio,
    threshold_target: "0%",
    passed: actualDatePassed,
    explanation: actualDatesExplanation,
    violating_activity_ids: actualDateDefects.map((a) => a.source_id),
    violating_activity_codes: actualDateDefects.map((a) => a.code || a.source_id).slice(0, 50),
  });

  // 10. Missing Baseline (Project has no approved baseline established)
  const hasBaseline = !!baseline;
  indicators.push({
    id: "baseline_existence",
    name: "Approved Baseline Establishment",
    category: "integrity",
    severity: hasBaseline ? "pass" : "warning",
    score: hasBaseline ? 100 : 0,
    weight: 5,
    defect_count: hasBaseline ? 0 : 1,
    applicable_count: 1,
    defect_ratio_pct: hasBaseline ? 0 : 100,
    threshold_target: "Required",
    passed: hasBaseline,
    explanation: hasBaseline
      ? `Active baseline '${baseline.name}' established.`
      : "No approved baseline saved for this project. Delay variance and slippage cannot be tracked against contract targets.",
    violating_activity_ids: [],
    violating_activity_codes: [],
  });

  // Calculate overall composite score
  let weightedScoreSum = 0;
  let totalWeight = 0;
  let passedCount = 0;
  let failedCount = 0;
  let infoCount = 0;
  let criticalCount = 0;
  let warningCount = 0;

  for (const ind of indicators) {
    if (ind.severity === "info" || ind.score === null) {
      infoCount++;
      // Informational / unscored indicators:
      // - Do NOT increment passedCount
      // - Do NOT increment criticalCount
      // - Do NOT increment failedCount
      // - Excluded from weightedScoreSum and totalWeight so they do NOT penalize
      //   and do NOT artificially improve the health score.
      continue;
    }

    weightedScoreSum += ind.score * ind.weight;
    totalWeight += ind.weight;

    if (ind.passed) {
      passedCount++;
    } else {
      failedCount++;
      if (ind.severity === "critical") {
        criticalCount++;
      } else if (ind.severity === "warning") {
        warningCount++;
      }
    }
  }

  const overallScore = totalWeight > 0 ? Math.max(0, Math.min(100, Math.round(weightedScoreSum / totalWeight))) : 100;

  let grade: ScheduleHealthData["grade"] = "F";
  let statusLabel: ScheduleHealthData["status_label"] = "Critical Risk";

  if (overallScore >= 90) {
    grade = "A";
    statusLabel = "Excellent";
  } else if (overallScore >= 80) {
    grade = "B";
    statusLabel = "Good";
  } else if (overallScore >= 70) {
    grade = "C";
    statusLabel = "Fair";
  } else if (overallScore >= 60) {
    grade = "D";
    statusLabel = "Poor";
  } else {
    grade = "F";
    statusLabel = "Critical Risk";
  }

  return {
    overall_score: overallScore,
    grade,
    status_label: statusLabel,
    total_indicators: indicators.length,
    passed_indicators: passedCount,
    failed_indicators: failedCount,
    info_indicators: infoCount,
    warning_indicators: warningCount,
    critical_deficiencies: criticalCount,
    indicators,
    calculation_timestamp: new Date().toISOString(),
  };
}
