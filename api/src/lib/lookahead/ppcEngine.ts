import { pool } from "../../db/pool";
import {
  LookaheadAnalyticsResult,
  TradeReliabilityScore,
  VALID_VARIANCE_CATEGORIES,
  VarianceCategory,
  VarianceParetoItem,
} from "./types";

function parseDateOnly(dateStr?: string | Date | null): string | null {
  if (!dateStr) return null;
  if (dateStr instanceof Date) {
    const y = dateStr.getFullYear();
    const m = String(dateStr.getMonth() + 1).padStart(2, "0");
    const d = String(dateStr.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof dateStr === "string") {
    const match = dateStr.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
  }
  return null;
}

/**
 * Computes comprehensive Lookahead and Lean Construction analytics:
 * - Weekly PPC trend (Planned Percent Complete, excluding cancelled)
 * - On-Time Completion Rate (completed_date <= committed_date)
 * - Trade / Subcontractor Reliability Scorecard
 * - Root-Cause Variance Pareto Distribution
 */
export async function calculateLookaheadAnalytics(
  projectId: string,
  companyId: string,
): Promise<LookaheadAnalyticsResult> {
  // 1. Verify project ownership
  const { rows: projRows } = await pool.query(
    `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
    [projectId, companyId],
  );
  if (projRows.length === 0) {
    throw new Error("project_not_found");
  }

  // 2. Fetch all commitments across all weekly work plans for this project
  const { rows: commitmentRows } = await pool.query(
    `SELECT lc.id, lc.work_plan_id, lc.trade_id, lc.status,
            lc.committed_date, lc.completed_date, lc.variance_category,
            lc.snapshot_trade_name, lc.snapshot_trade_code,
            COALESCE(pt.name, lc.snapshot_trade_name) AS trade_name,
            COALESCE(pt.trade_code, lc.snapshot_trade_code) AS trade_code,
            pt.color AS trade_color,
            wwp.plan_week_start, wwp.plan_week_end, wwp.status AS plan_status
     FROM lookahead_commitments lc
     JOIN weekly_work_plans wwp ON wwp.id = lc.work_plan_id
     LEFT JOIN project_trades pt ON pt.id = lc.trade_id
     WHERE lc.project_id = $1 AND lc.company_id = $2
     ORDER BY wwp.plan_week_start ASC, lc.committed_date ASC`,
    [projectId, companyId],
  );

  // 3. Overall aggregations
  let totalCommitments = 0;
  let completedCommitments = 0;
  let onTimeCompleted = 0;
  let delayedCommitments = 0;
  let cancelledCommitments = 0;

  // Plan level tracking
  const plansMap = new Map<
    string,
    {
      plan_id: string;
      plan_week_start: string;
      plan_week_end: string;
      status: string;
      total: number;
      cancelled: number;
      completed: number;
      on_time: number;
    }
  >();

  // Trade level tracking
  const tradeMap = new Map<
    string,
    {
      trade_id: string;
      trade_name: string;
      trade_code: string | null;
      color: string;
      total: number;
      cancelled: number;
      completed: number;
      on_time: number;
      delayed: number;
      variances: Map<VarianceCategory, number>;
    }
  >();

  // Variance categories counter
  const varianceCounts = new Map<VarianceCategory, number>();
  for (const cat of VALID_VARIANCE_CATEGORIES) {
    varianceCounts.set(cat, 0);
  }

  // Fetch all plans (even those without commitments)
  const { rows: allPlans } = await pool.query(
    `SELECT id, plan_week_start, plan_week_end, status
     FROM weekly_work_plans
     WHERE project_id = $1 AND company_id = $2
     ORDER BY plan_week_start ASC`,
    [projectId, companyId],
  );

  let activePlanId: string | null = null;
  for (const p of allPlans) {
    if (p.status === "active" && !activePlanId) {
      activePlanId = p.id;
    }
    plansMap.set(p.id, {
      plan_id: p.id,
      plan_week_start: parseDateOnly(p.plan_week_start)!,
      plan_week_end: parseDateOnly(p.plan_week_end)!,
      status: p.status,
      total: 0,
      cancelled: 0,
      completed: 0,
      on_time: 0,
    });
  }

  // Fetch all trades (even those without commitments)
  const { rows: allTrades } = await pool.query(
    `SELECT id, name, trade_code, color
     FROM project_trades
     WHERE project_id = $1 AND company_id = $2
     ORDER BY name ASC`,
    [projectId, companyId],
  );

  for (const t of allTrades) {
    tradeMap.set(t.id, {
      trade_id: t.id,
      trade_name: t.name,
      trade_code: t.trade_code,
      color: t.color || "#3B82F6",
      total: 0,
      cancelled: 0,
      completed: 0,
      on_time: 0,
      delayed: 0,
      variances: new Map(),
    });
  }

  // Process commitments
  for (const c of commitmentRows) {
    totalCommitments++;
    const isCancelled = c.status === "cancelled";
    const isCompleted = c.status === "completed";
    const isDelayed = c.status === "delayed";

    const commDate = parseDateOnly(c.committed_date);
    const compDate = parseDateOnly(c.completed_date);

    const isOnTime =
      isCompleted &&
      compDate !== null &&
      commDate !== null &&
      compDate <= commDate;

    if (isCancelled) cancelledCommitments++;
    if (isCompleted) completedCommitments++;
    if (isOnTime) onTimeCompleted++;
    if (isDelayed) delayedCommitments++;

    // Plan tracking
    const planEntry = plansMap.get(c.work_plan_id);
    if (planEntry) {
      planEntry.total++;
      if (isCancelled) planEntry.cancelled++;
      if (isCompleted) planEntry.completed++;
      if (isOnTime) planEntry.on_time++;
    }

    // Trade tracking
    const tradeKey = c.trade_id || (c.snapshot_trade_name ? `snap-${c.snapshot_trade_name}` : "unassigned");
    let tradeEntry = tradeMap.get(tradeKey);
    if (!tradeEntry) {
      tradeEntry = {
        trade_id: c.trade_id || (c.snapshot_trade_name ? `snap-${c.snapshot_trade_name}` : "unassigned"),
        trade_name: c.trade_name || c.snapshot_trade_name || "Unassigned Trade",
        trade_code: c.trade_code || c.snapshot_trade_code || null,
        color: c.trade_color || "#94A3B8",
        total: 0,
        cancelled: 0,
        completed: 0,
        on_time: 0,
        delayed: 0,
        variances: new Map(),
      };
      tradeMap.set(tradeKey, tradeEntry);
    }

    tradeEntry.total++;
    if (isCancelled) tradeEntry.cancelled++;
    if (isCompleted) tradeEntry.completed++;
    if (isOnTime) tradeEntry.on_time++;
    if (isDelayed) tradeEntry.delayed++;

    if (c.variance_category && VALID_VARIANCE_CATEGORIES.includes(c.variance_category)) {
      const vCat = c.variance_category as VarianceCategory;
      varianceCounts.set(vCat, (varianceCounts.get(vCat) ?? 0) + 1);
      tradeEntry.variances.set(vCat, (tradeEntry.variances.get(vCat) ?? 0) + 1);
    }
  }

  // 4. Overall PPC & On-Time Rate
  const overallNet = totalCommitments - cancelledCommitments;
  const overallPpc = overallNet > 0 ? Math.round((completedCommitments / overallNet) * 1000) / 10 : null;
  const overallOnTimeRate = overallNet > 0 ? Math.round((onTimeCompleted / overallNet) * 1000) / 10 : null;

  // 5. Weekly PPC Trend
  const weeklyTrend = Array.from(plansMap.values()).map((p) => {
    const net = p.total - p.cancelled;
    const ppc = net > 0 ? Math.round((p.completed / net) * 1000) / 10 : null;
    const onTimeRate = net > 0 ? Math.round((p.on_time / net) * 1000) / 10 : null;

    return {
      plan_id: p.plan_id,
      plan_week_start: p.plan_week_start,
      plan_week_end: p.plan_week_end,
      status: p.status,
      total_commitments: p.total,
      net_commitments: net,
      completed: p.completed,
      on_time_completed: p.on_time,
      ppc,
      on_time_rate: onTimeRate,
    };
  });

  // 6. Subcontractor Reliability Scorecards
  const tradeScorecards: TradeReliabilityScore[] = Array.from(tradeMap.values())
    .map((t) => {
      const net = t.total - t.cancelled;
      const ppc = net > 0 ? Math.round((t.completed / net) * 1000) / 10 : null;
      const onTimeRate = net > 0 ? Math.round((t.on_time / net) * 1000) / 10 : null;

      // Find dominant variance category
      let dominantCategory: VarianceCategory | null = null;
      let maxCount = 0;
      for (const [cat, cnt] of t.variances.entries()) {
        if (cnt > maxCount) {
          maxCount = cnt;
          dominantCategory = cat;
        }
      }

      return {
        trade_id: t.trade_id,
        trade_name: t.trade_name,
        trade_code: t.trade_code,
        color: t.color,
        total_commitments: t.total,
        active_commitments: net,
        completed_commitments: t.completed,
        on_time_completed: t.on_time,
        delayed_commitments: t.delayed,
        cancelled_commitments: t.cancelled,
        ppc,
        on_time_rate: onTimeRate,
        dominant_variance_category: dominantCategory,
      };
    })
    .sort((a, b) => {
      // Sort by total commitments desc, then PPC desc
      if (b.total_commitments !== a.total_commitments) {
        return b.total_commitments - a.total_commitments;
      }
      return (b.ppc ?? 0) - (a.ppc ?? 0);
    });

  // 7. Variance Pareto Distribution
  const totalVariances = Array.from(varianceCounts.values()).reduce((a, b) => a + b, 0);
  const paretoItems: VarianceParetoItem[] = [];

  // Sort categories by frequency desc
  const sortedCategories = Array.from(varianceCounts.entries())
    .filter(([_, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);

  let runningSum = 0;
  for (const [category, count] of sortedCategories) {
    runningSum += count;
    const percentage = totalVariances > 0 ? Math.round((count / totalVariances) * 1000) / 10 : 0;
    const cumulative = totalVariances > 0 ? Math.round((runningSum / totalVariances) * 1000) / 10 : 0;

    paretoItems.push({
      category,
      count,
      percentage,
      cumulative_percentage: Math.min(100, cumulative),
    });
  }

  return {
    project_id: projectId,
    total_plans: plansMap.size,
    active_plan_id: activePlanId,
    overall_metrics: {
      total_commitments: totalCommitments,
      completed_commitments: completedCommitments,
      on_time_completed: onTimeCompleted,
      delayed_commitments: delayedCommitments,
      cancelled_commitments: cancelledCommitments,
      overall_ppc: overallPpc,
      overall_on_time_rate: overallOnTimeRate,
    },
    weekly_ppc_trend: weeklyTrend,
    subcontractor_reliability: tradeScorecards,
    variance_pareto: paretoItems,
  };
}
