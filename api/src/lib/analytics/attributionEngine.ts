import { DelayAttributionData, DelayDriver, MilestoneRisk } from "./types";
import { LoadedAnalyticsContext } from "./loader";

function parseDateMs(str: string | null | undefined): number | null {
  if (!str) return null;
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d.getTime();
}

/**
 * Performs backward dependency traversal to attribute delays to primary root causes
 * versus consequential downstream ripple effects.
 */
export function computeDelayAttribution(ctx: LoadedAnalyticsContext): DelayAttributionData {
  const { activities, baseline, relationships } = ctx;

  if (!baseline || !baseline.activities) {
    return {
      has_baseline: false,
      baseline_name: null,
      total_delayed_activities: 0,
      primary_delay_drivers: [],
      consequential_delays: [],
      milestone_risks: [],
    };
  }

  // Calculate variances for each activity against baseline
  const delayMap = new Map<string, { days: number; hours: number }>();
  const isDelayedSet = new Set<string>();

  for (const a of activities) {
    const baseAct = baseline.activities.get(a.source_id) || (a.code ? baseline.activities.get(a.code) : null);
    if (!baseAct) continue;

    const baseFinish = baseAct.actual_finish || baseAct.planned_finish;
    const currFinish = a.actual_finish || a.planned_finish;

    const baseMs = parseDateMs(baseFinish);
    const currMs = parseDateMs(currFinish);

    if (baseMs !== null && currMs !== null) {
      const diffDays = Math.round(((currMs - baseMs) / (24 * 3600 * 1000)) * 10) / 10;
      const diffHours = Math.round(((currMs - baseMs) / (3600 * 1000)) * 10) / 10;
      if (diffDays > 0) {
        delayMap.set(a.source_id, { days: diffDays, hours: diffHours });
        isDelayedSet.add(a.source_id);
      }
    }
  }

  // Build adjacency list for counting transitive successors
  const adj = new Map<string, string[]>();
  for (const r of relationships) {
    if (!adj.has(r.predecessor_id)) adj.set(r.predecessor_id, []);
    adj.get(r.predecessor_id)!.push(r.successor_id);
  }

  function getDownstreamSuccessorCount(id: string): number {
    const visited = new Set<string>();
    const queue = [id];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const n of adj.get(cur) || []) {
        if (!visited.has(n)) {
          visited.add(n);
          queue.push(n);
        }
      }
    }
    return visited.size;
  }

  const primaryDrivers: DelayDriver[] = [];
  const consequentialDelays: DelayDriver[] = [];

  for (const a of activities) {
    const del = delayMap.get(a.source_id);
    if (!del) continue;

    // Inspect predecessors: were predecessors also delayed?
    let delayedPredCount = 0;
    let maxPredDelayDays = 0;

    for (const p of a.predecessors) {
      const pDel = delayMap.get(p.activity_id);
      if (pDel && pDel.days > 0) {
        delayedPredCount++;
        if (pDel.days > maxPredDelayDays) maxPredDelayDays = pDel.days;
      }
    }

    const downstreamImpact = getDownstreamSuccessorCount(a.source_id);

    // Primary Root Cause: Predecessors were not delayed, or this activity slipped significantly more than its predecessors
    const isPrimary = delayedPredCount === 0 || del.days > maxPredDelayDays + 2;

    const item: DelayDriver = {
      activity_id: a.source_id,
      code: a.code,
      name: a.name,
      delay_type: isPrimary ? "primary_root_cause" : "consequential",
      variance_days: del.days,
      variance_hours: del.hours,
      total_float_hours: a.total_float_hours,
      impacted_successors_count: downstreamImpact,
      direct_predecessor_count: a.predecessors.length,
    };

    if (isPrimary) {
      primaryDrivers.push(item);
    } else {
      consequentialDelays.push(item);
    }
  }

  // Sort primary drivers descending by downstream impact and variance
  primaryDrivers.sort((a, b) => b.impacted_successors_count * 10 + b.variance_days - (a.impacted_successors_count * 10 + a.variance_days));
  consequentialDelays.sort((a, b) => b.variance_days - a.variance_days);

  // Milestone risk analysis
  const milestones = activities.filter((a) => a.type?.includes("milestone") || a.duration_hours === 0);
  const milestoneRisks: MilestoneRisk[] = [];

  for (const m of milestones) {
    const baseAct = baseline.activities.get(m.source_id) || (m.code ? baseline.activities.get(m.code) : null);
    const baseDate = baseAct ? baseAct.actual_finish || baseAct.planned_finish : null;
    const currDate = m.actual_finish || m.planned_finish;

    const baseMs = parseDateMs(baseDate);
    const currMs = parseDateMs(currDate);

    let slip: number | null = null;
    let status: MilestoneRisk["status"] = "unspecified";

    if (baseMs !== null && currMs !== null) {
      slip = Math.round(((currMs - baseMs) / (24 * 3600 * 1000)) * 10) / 10;
      if (slip > 0) status = "delayed";
      else if (slip < 0) status = "early";
      else status = "on_schedule";
    }

    // Count how many delayed predecessors feed into this milestone
    let delayedPredCount = 0;
    const visited = new Set<string>();
    const stack = [...m.predecessors.map((p) => p.activity_id)];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      if (delayMap.has(cur)) delayedPredCount++;
      const pAct = activities.find((a) => a.source_id === cur);
      if (pAct) {
        for (const pred of pAct.predecessors) {
          if (!visited.has(pred.activity_id)) stack.push(pred.activity_id);
        }
      }
    }

    milestoneRisks.push({
      activity_id: m.source_id,
      code: m.code,
      name: m.name,
      planned_date: baseDate,
      current_date: currDate,
      slippage_days: slip,
      status,
      is_critical: m.is_critical,
      driving_delayed_predecessors_count: delayedPredCount,
    });
  }

  milestoneRisks.sort((a, b) => (b.slippage_days ?? 0) - (a.slippage_days ?? 0));

  return {
    has_baseline: true,
    baseline_name: baseline.name,
    total_delayed_activities: delayMap.size,
    primary_delay_drivers: primaryDrivers.slice(0, 15),
    consequential_delays: consequentialDelays.slice(0, 15),
    milestone_risks: milestoneRisks,
  };
}
