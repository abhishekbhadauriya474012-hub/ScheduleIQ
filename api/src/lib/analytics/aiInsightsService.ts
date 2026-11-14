import { AIInsightsData, AIInsightAction, ExecutiveDashboardPayload } from "./types";
import { log } from "../logger";

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || "http://localhost:8000";

/**
 * Generates an executive AI briefing with qualitative assessment and actionable recommendations.
 * Uses deterministic fallback when the AI service is unconfigured or offline.
 */
export async function generateAIInsights(dashboard: ExecutiveDashboardPayload): Promise<AIInsightsData> {
  const { project_name, health, risk, progress, delays, forecast, data_quality } = dashboard;

  // 1. Compile deterministic structured briefing & actions as fallback or verified baseline
  const deterministicActions: AIInsightAction[] = [];
  const keyRisks: string[] = [];

  // Logic & Health risks
  if (health.overall_score < 70) {
    keyRisks.push(`Low Schedule Health Score (${health.overall_score}/100, Grade ${health.grade}): Structural integrity defects may distort CPM network calculations.`);
    deterministicActions.push({
      title: "Repair Schedule Logic Defects",
      description: `Resolve ${health.failed_indicators} failing DCMA indicators, focusing on missing logic and open ends.`,
      priority: "high",
    });
  }

  // Critical path & float risks
  if (risk.critical_activities_pct > 25) {
    keyRisks.push(`High Critical Activity Ratio (${risk.critical_activities_pct}%): Excessive critical density leaves zero float buffer for unforeseen delays.`);
    deterministicActions.push({
      title: "De-bottleneck High-Impact Critical Path",
      description: `Review the top ${Math.min(5, risk.highest_impact_critical_activities.length)} critical activities driving downstream chains.`,
      priority: "high",
      related_activity_codes: risk.highest_impact_critical_activities.slice(0, 5).map((a) => a.code || a.activity_id),
    });
  }

  if (risk.negative_float_count > 0) {
    keyRisks.push(`Negative Float Alert: ${risk.negative_float_count} activity(s) violate target or contractual deadlines.`);
  }

  // Progress & Overdue risks
  if (progress.overdue_activities_count > 0) {
    keyRisks.push(`Overdue Activities: ${progress.overdue_activities_count} incomplete activity(s) have planned finishes earlier than the status date (${progress.data_date || "cutoff"}).`);
    deterministicActions.push({
      title: "Expedite Overdue Activities",
      description: `Re-baseline or assign recovery resources to ${progress.overdue_activities_count} tasks lagging behind the status cutoff.`,
      priority: "high",
      related_activity_codes: progress.overdue_activities.slice(0, 5).map((a) => a.code || a.activity_id),
    });
  }

  // Delay drivers
  if (delays.primary_delay_drivers.length > 0) {
    const top = delays.primary_delay_drivers[0];
    keyRisks.push(`Primary Delay Root Cause: '${top.name}' (${top.code || top.activity_id}) is delayed by ${top.variance_days} days, impacting ${top.impacted_successors_count} downstream tasks.`);
    deterministicActions.push({
      title: `Mitigate Primary Root Cause on ${top.code || top.name}`,
      description: `Conduct root-cause recovery meeting for '${top.name}' to arrest further slippage on dependent paths.`,
      priority: "high",
      related_activity_codes: [top.code || top.activity_id],
    });
  }

  // Forecast & Velocity risks
  if (forecast.velocity_status === "behind") {
    keyRisks.push(`Progress Velocity Lag: Current completion velocity is ${forecast.velocity_ratio}x of planned pace. Run-rate forecast projects potential slippage.`);
    deterministicActions.push({
      title: "Review Resource Production Rates",
      description: "Analyze daily production rates to close the gap between actual progress and planned burn rate.",
      priority: "medium",
    });
  }

  if (keyRisks.length === 0) {
    keyRisks.push("No immediate high-severity risks detected; schedule logic and progress align with current targets.");
  }

  if (deterministicActions.length === 0) {
    deterministicActions.push({
      title: "Maintain Baseline Monitoring",
      description: "Continue bi-weekly status updates against established baseline.",
      priority: "low",
    });
  }

  const deterministicBriefing =
    `Project '${project_name}' exhibits an overall Schedule Health Score of ${health.overall_score}/100 (Grade ${health.grade}). ` +
    `Current actual progress stands at ${progress.duration_weighted_progress_pct ?? progress.unweighted_average_progress_pct}% with ${progress.overdue_activities_count} overdue activity(s). ` +
    `Criticality source is '${risk.criticality_source}' with ${risk.critical_activities_count} critical and ${risk.near_critical_count} near-critical activities. ` +
    (forecast.completion_variance_days !== null
      ? `Projected completion variance against baseline is ${forecast.completion_variance_days > 0 ? `+${forecast.completion_variance_days}` : forecast.completion_variance_days} calendar days.`
      : "Project-level completion variance is pending established header finish dates.");

  // 2. Attempt call to FastAPI AI Service if available
  let aiBriefing = deterministicBriefing;
  let source: AIInsightsData["source"] = "deterministic_rules";

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    const metricsPayload = [
      { key: "health_score", label: "Health Score", value: health.overall_score, unit: "/100" },
      { key: "health_grade", label: "Health Grade", value: health.grade, unit: "" },
      { key: "progress_pct", label: "Progress", value: progress.duration_weighted_progress_pct ?? progress.unweighted_average_progress_pct, unit: "%" },
      { key: "critical_count", label: "Critical Activities", value: risk.critical_activities_count, unit: "tasks" },
      { key: "overdue_count", label: "Overdue Activities", value: progress.overdue_activities_count, unit: "tasks" },
      { key: "variance_days", label: "Variance Days", value: forecast.completion_variance_days ?? 0, unit: "days" },
    ];

    const res = await fetch(`${AI_SERVICE_URL}/summary`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project_name,
        metrics: metricsPayload,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data: any = await res.json();
      if (data?.summary && Array.isArray(data.summary) && data.summary.length > 0) {
        // Resolve placeholders {{key}} with actual verified metrics
        let text = data.summary.map((s: any) => s.text).join(" ");
        for (const m of metricsPayload) {
          text = text.replaceAll(`{{${m.key}}}`, `${m.value}${m.unit ? ` ${m.unit}` : ""}`);
        }
        aiBriefing = text;
        source = "gemini_service";
      }
    }
  } catch (err: any) {
    log.info("AI service not reachable or timed out; using deterministic analytics briefing.", {
      error: err?.message,
    });
  }

  return {
    source,
    executive_briefing: aiBriefing,
    key_risks: keyRisks,
    recommended_actions: deterministicActions,
    generated_at: new Date().toISOString(),
    disclaimer:
      "AI insights are qualitative and advisory. Authoritative dates, variances, float, and health scores are calculated exclusively by ScheduleIQ's deterministic backend engine.",
  };
}
