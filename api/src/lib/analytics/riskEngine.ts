import { CriticalRiskData, FloatBucket } from "./types";
import { LoadedAnalyticsContext } from "./loader";

/**
 * Computes critical and near-critical path risk, float distributions, and downstream impact.
 */
export function computeCriticalRisk(
  ctx: LoadedAnalyticsContext,
  nearCriticalThresholdHours = 80,
): CriticalRiskData {
  const { activities, relationships, criticalitySource, criticalitySourceNote } = ctx;
  const total = activities.length;

  let criticalCount = 0;
  let nearCriticalCount = 0;
  let negativeFloatCount = 0;

  let countNegative = 0;
  let countCritical = 0;
  let countNearCritical = 0;
  let countLowFloat = 0;
  let countHighFloat = 0;

  for (const a of activities) {
    if (a.is_critical) {
      criticalCount++;
    }

    const tf = a.total_float_hours;
    if (tf !== null) {
      if (tf < 0) {
        negativeFloatCount++;
        countNegative++;
      } else if (tf === 0) {
        countCritical++;
      } else if (tf > 0 && tf <= nearCriticalThresholdHours) {
        nearCriticalCount++;
        countNearCritical++;
      } else if (tf > nearCriticalThresholdHours && tf <= nearCriticalThresholdHours * 2) {
        countLowFloat++;
      } else {
        countHighFloat++;
      }
    }
  }

  const calcPct = (cnt: number) => (total > 0 ? Math.round((cnt / total) * 1000) / 10 : 0);

  const floatBuckets: FloatBucket[] = [
    {
      bucket: "negative",
      label: "Negative Float (< 0 hrs)",
      range_hours: "< 0 hrs",
      min_hours: null,
      max_hours: 0,
      count: countNegative,
      percentage: calcPct(countNegative),
      pct_of_total: calcPct(countNegative),
      severity: "critical",
    },
    {
      bucket: "critical",
      label: "Critical (0 hrs)",
      range_hours: "0 hrs",
      min_hours: 0,
      max_hours: 0,
      count: countCritical,
      percentage: calcPct(countCritical),
      pct_of_total: calcPct(countCritical),
      severity: "critical",
    },
    {
      bucket: "near_critical",
      label: `Near-Critical (1–${nearCriticalThresholdHours} hrs)`,
      range_hours: `1–${nearCriticalThresholdHours} hrs`,
      min_hours: 1,
      max_hours: nearCriticalThresholdHours,
      count: countNearCritical,
      percentage: calcPct(countNearCritical),
      pct_of_total: calcPct(countNearCritical),
      severity: "warning",
    },
    {
      bucket: "low_float",
      label: `Low Float (${nearCriticalThresholdHours + 1}–${nearCriticalThresholdHours * 2} hrs)`,
      range_hours: `${nearCriticalThresholdHours + 1}–${nearCriticalThresholdHours * 2} hrs`,
      min_hours: nearCriticalThresholdHours + 1,
      max_hours: nearCriticalThresholdHours * 2,
      count: countLowFloat,
      percentage: calcPct(countLowFloat),
      pct_of_total: calcPct(countLowFloat),
      severity: "caution",
    },
    {
      bucket: "high_float",
      label: `High Float (> ${nearCriticalThresholdHours * 2} hrs)`,
      range_hours: `> ${nearCriticalThresholdHours * 2} hrs`,
      min_hours: nearCriticalThresholdHours * 2 + 1,
      max_hours: null,
      count: countHighFloat,
      percentage: calcPct(countHighFloat),
      pct_of_total: calcPct(countHighFloat),
      severity: "safe",
    },
  ];

  // Build adjacency graph for computing transitive downstream impact of critical/near-critical activities
  const adj = new Map<string, string[]>();
  for (const r of relationships) {
    if (!adj.has(r.predecessor_id)) adj.set(r.predecessor_id, []);
    adj.get(r.predecessor_id)!.push(r.successor_id);
  }

  function getDownstreamCount(startId: string): number {
    const visited = new Set<string>();
    const queue = [startId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const neighbors = adj.get(curr) || [];
      for (const n of neighbors) {
        if (!visited.has(n)) {
          visited.add(n);
          queue.push(n);
        }
      }
    }
    return visited.size;
  }

  // Find critical activities with the greatest downstream ripple effect
  const criticalActivities = activities.filter((a) => a.is_critical || (a.total_float_hours !== null && a.total_float_hours <= 0));
  const impactList = criticalActivities.map((a) => ({
    activity_id: a.source_id,
    code: a.code,
    name: a.name,
    total_float_hours: a.total_float_hours,
    direct_predecessors_count: a.predecessors ? a.predecessors.length : 0,
    impacted_successors_count: getDownstreamCount(a.source_id),
    downstream_impact_count: getDownstreamCount(a.source_id),
  }));

  // Sort descending by downstream impact
  impactList.sort((a, b) => b.downstream_impact_count - a.downstream_impact_count);

  return {
    total_activities: total,
    criticality_source: criticalitySource,
    criticality_source_note: criticalitySourceNote,
    critical_activities_count: criticalCount,
    critical_activities_pct: calcPct(criticalCount),
    near_critical_threshold_hours: nearCriticalThresholdHours,
    near_critical_count: nearCriticalCount,
    near_critical_pct: calcPct(nearCriticalCount),
    near_critical_activities_count: nearCriticalCount,
    near_critical_activities_pct: calcPct(nearCriticalCount),
    negative_float_count: negativeFloatCount,
    negative_float_pct: calcPct(negativeFloatCount),
    float_buckets: floatBuckets,
    highest_impact_critical_activities: impactList.slice(0, 15),
  };
}
