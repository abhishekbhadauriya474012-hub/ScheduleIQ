import { LoadedAnalyticsContext } from "../analytics/loader";
import { computeCpm, CpmActivityInput, CpmRelationshipInput, CpmResult } from "../cpm";
import {
  SimulationOverrides,
  SimulationResult,
  SimulatedActivityComparison,
  ActivityDurationOverride,
  RelationshipOverride,
} from "./types";

/**
 * Executes an in-memory What-If Schedule Simulation without database mutation.
 */
export function runScheduleSimulation(
  ctx: LoadedAnalyticsContext,
  overrides: SimulationOverrides = {},
): SimulationResult {
  const { activities, relationships } = ctx;

  // 1. Prepare Base CPM Input
  const baseActivitiesInput: CpmActivityInput[] = activities.map((a) => ({
    id: a.source_id,
    durationHours: a.duration_hours && a.duration_hours >= 0 ? a.duration_hours : 8,
    type: a.type,
  }));

  const baseRelInput: CpmRelationshipInput[] = relationships.map((r, idx) => ({
    id: `rel-${idx}`,
    predecessorId: r.predecessor_id,
    successorId: r.successor_id,
    type: r.type ?? "FS",
    lagValue: r.lag_value ?? 0,
    lagUnit: "hour",
  }));

  // Run base CPM if not already run or if needed for baseline comparison
  const baseCpm = computeCpm({
    activities: baseActivitiesInput,
    relationships: baseRelInput,
  });

  const baseFinish = baseCpm.projectFinish ?? 0;
  const baseActMap = new Map((baseCpm.activities ?? []).map((a) => [a.id, a]));

  // 2. Build Simulated Activities
  const activityOverrides = overrides.activity_overrides ?? [];
  const overrideMap = new Map<string, ActivityDurationOverride>();
  for (const o of activityOverrides) {
    overrideMap.set(o.activity_id, o);
  }

  const simActivitiesInput: CpmActivityInput[] = activities.map((a) => {
    const o = overrideMap.get(a.source_id) ?? (a.code ? overrideMap.get(a.code) : undefined);
    let dur = a.duration_hours && a.duration_hours >= 0 ? a.duration_hours : 8;

    if (o) {
      if (typeof o.duration_hours === "number") {
        dur = Math.max(0, o.duration_hours);
      } else if (typeof o.duration_delta_pct === "number") {
        dur = Math.max(0, Math.round(dur * (1 + o.duration_delta_pct / 100) * 10) / 10);
      }
    }

    return {
      id: a.source_id,
      durationHours: dur,
      type: a.type,
    };
  });

  // 3. Build Simulated Relationships
  const relOverrides = overrides.relationship_overrides ?? [];
  let simRelInput: CpmRelationshipInput[] = [...baseRelInput];

  for (let i = 0; i < relOverrides.length; i++) {
    const ro = relOverrides[i];
    if (ro.action === "remove") {
      simRelInput = simRelInput.filter(
        (r) => !(r.predecessorId === ro.predecessor_id && r.successorId === ro.successor_id),
      );
    } else if (ro.action === "modify") {
      const target = simRelInput.find(
        (r) => r.predecessorId === ro.predecessor_id && r.successorId === ro.successor_id,
      );
      if (target) {
        if (ro.type) target.type = ro.type;
        if (typeof ro.lag_hours === "number") target.lagValue = ro.lag_hours;
      }
    } else if (ro.action === "add") {
      simRelInput.push({
        id: `sim-rel-${i}`,
        predecessorId: ro.predecessor_id,
        successorId: ro.successor_id,
        type: ro.type ?? "FS",
        lagValue: ro.lag_hours ?? 0,
        lagUnit: "hour",
      });
    }
  }

  // 4. Run Simulated CPM
  const simCpm = computeCpm({
    activities: simActivitiesInput,
    relationships: simRelInput,
  });

  if (!simCpm.ok || simCpm.projectFinish === null) {
    const issues = simCpm.issues.map((i) => `${i.code}: ${i.message}`);
    return {
      ok: false,
      base_project_finish_hours: baseFinish,
      simulated_project_finish_hours: null,
      variance_hours: 0,
      variance_days: 0,
      issues: issues.length > 0 ? issues : ["CPM simulation failed (potential circular dependency or missing links)"],
      impact_summary: {
        critical_activities_added: [],
        critical_activities_removed: [],
        total_critical_count_before: (baseCpm.activities ?? []).filter((a) => a.isCritical).length,
        total_critical_count_after: 0,
        average_float_delta_hours: 0,
        max_delayed_activity: null,
        max_accelerated_activity: null,
      },
      activity_comparisons: [],
      feasibility_assessment: {
        feasibility_score: 0,
        level: "unrealistic",
        recommendations: ["Resolve circular dependencies introduced in relationship overrides."],
        warnings: ["The simulated network contains topological cycles."],
      },
    };
  }

  const simFinish = simCpm.projectFinish;
  const varianceHours = Math.round((simFinish - baseFinish) * 10) / 10;
  const varianceDays = Math.round((varianceHours / 8) * 10) / 10;

  const simActMap = new Map((simCpm.activities ?? []).map((a) => [a.id, a]));

  // 5. Compare each activity
  const comparisons: SimulatedActivityComparison[] = [];
  const critAdded: string[] = [];
  const critRemoved: string[] = [];
  let totalFloatDelta = 0;
  let maxDelay: { id: string; code: string | null; name: string; delta_hours: number } | null = null;
  let maxAcc: { id: string; code: string | null; name: string; delta_hours: number } | null = null;

  for (const a of activities) {
    const b = baseActMap.get(a.source_id);
    const s = simActMap.get(a.source_id);

    const baseDur = b?.durationHours ?? a.duration_hours ?? 8;
    const simDur = s?.durationHours ?? baseDur;
    const durDelta = Math.round((simDur - baseDur) * 10) / 10;

    const baseEF = b?.earlyFinish ?? null;
    const simEF = s?.earlyFinish ?? null;
    const finishDelta = baseEF !== null && simEF !== null ? Math.round((simEF - baseEF) * 10) / 10 : 0;

    const baseTF = b?.totalFloat ?? null;
    const simTF = s?.totalFloat ?? null;
    const floatDelta = baseTF !== null && simTF !== null ? Math.round((simTF - baseTF) * 10) / 10 : 0;
    totalFloatDelta += floatDelta;

    const baseCrit = b?.isCritical ?? false;
    const simCrit = s?.isCritical ?? false;

    let critShift: SimulatedActivityComparison["criticality_shift"] = "none";
    if (baseCrit && simCrit) critShift = "remained_critical";
    else if (!baseCrit && simCrit) {
      critShift = "became_critical";
      critAdded.push(a.code ?? a.source_id);
    } else if (baseCrit && !simCrit) {
      critShift = "became_non_critical";
      critRemoved.push(a.code ?? a.source_id);
    }

    if (finishDelta > 0 && (!maxDelay || finishDelta > maxDelay.delta_hours)) {
      maxDelay = { id: a.source_id, code: a.code, name: a.name, delta_hours: finishDelta };
    }
    if (finishDelta < 0 && (!maxAcc || finishDelta < maxAcc.delta_hours)) {
      maxAcc = { id: a.source_id, code: a.code, name: a.name, delta_hours: finishDelta };
    }

    comparisons.push({
      activity_id: a.source_id,
      code: a.code,
      name: a.name,
      base_duration_hours: baseDur,
      simulated_duration_hours: simDur,
      duration_delta_hours: durDelta,
      base_early_start_hours: b?.earlyStart ?? null,
      simulated_early_start_hours: s?.earlyStart ?? null,
      base_early_finish_hours: baseEF,
      simulated_early_finish_hours: simEF,
      base_total_float_hours: baseTF,
      simulated_total_float_hours: simTF,
      base_is_critical: baseCrit,
      simulated_is_critical: simCrit,
      float_delta_hours: floatDelta,
      finish_delta_hours: finishDelta,
      criticality_shift: critShift,
    });
  }

  const avgFloatDelta = comparisons.length > 0 ? Math.round((totalFloatDelta / comparisons.length) * 10) / 10 : 0;
  const critBefore = (baseCpm.activities ?? []).filter((a) => a.isCritical).length;
  const critAfter = (simCpm.activities ?? []).filter((a) => a.isCritical).length;

  // 6. Feasibility Assessment & Recommendations
  let feasibilityScore = 85;
  const recommendations: string[] = [];
  const warnings: string[] = [];

  // Evaluate extreme crashing (>35% reduction on any activity)
  const aggressiveCrashes = comparisons.filter(
    (c) => c.base_duration_hours > 0 && (c.duration_delta_hours / c.base_duration_hours) < -0.35,
  );
  if (aggressiveCrashes.length > 0) {
    feasibilityScore -= Math.min(30, aggressiveCrashes.length * 10);
    warnings.push(
      `${aggressiveCrashes.length} activities have aggressive duration reductions (>35%), creating stacking and labor fatigue risks.`,
    );
  }

  // Evaluate near-critical path compression (more activities became critical)
  if (critAdded.length > 3) {
    feasibilityScore -= 15;
    warnings.push(
      `${critAdded.length} previously non-critical activities have become critical, reducing schedule buffer flexibility.`,
    );
  }

  // Check variance
  if (varianceDays < 0) {
    recommendations.push(
      `Accelerates overall project completion by ${Math.abs(varianceDays)} working days (${Math.abs(varianceHours)}h).`,
    );
    recommendations.push("Ensure subcontractor resource allocations align with the compressed durations.");
  } else if (varianceDays > 0) {
    recommendations.push(
      `Project finish slips by ${varianceDays} working days (${varianceHours}h). Target activities on the critical path for delay recovery.`,
    );
  } else {
    recommendations.push("Simulation results in net zero project milestone delta.");
  }

  feasibilityScore = Math.max(10, Math.min(100, feasibilityScore));

  let level: "high" | "moderate" | "low" | "unrealistic" = "high";
  if (feasibilityScore >= 75) level = "high";
  else if (feasibilityScore >= 50) level = "moderate";
  else if (feasibilityScore >= 30) level = "low";
  else level = "unrealistic";

  return {
    ok: true,
    base_project_finish_hours: baseFinish,
    simulated_project_finish_hours: simFinish,
    variance_hours: varianceHours,
    variance_days: varianceDays,
    issues: [],
    impact_summary: {
      critical_activities_added: critAdded,
      critical_activities_removed: critRemoved,
      total_critical_count_before: critBefore,
      total_critical_count_after: critAfter,
      average_float_delta_hours: avgFloatDelta,
      max_delayed_activity: maxDelay,
      max_accelerated_activity: maxAcc,
    },
    activity_comparisons: comparisons,
    feasibility_assessment: {
      feasibility_score: feasibilityScore,
      level,
      recommendations,
      warnings,
    },
  };
}
