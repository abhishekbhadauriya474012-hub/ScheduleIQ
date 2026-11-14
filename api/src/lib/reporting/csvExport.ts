import { LoadedAnalyticsContext } from "../analytics/loader";
import { computeScheduleHealth } from "../analytics/healthEngine";

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Neutralize CSV formula injection (OWASP CWE-1236)
  if (/^[=+@\-\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateCsv(
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][],
): string {
  const headerLine = headers.map(escapeCsvCell).join(",");
  const dataLines = rows.map((r) => r.map(escapeCsvCell).join(","));
  return [headerLine, ...dataLines].join("\r\n");
}

/**
 * Generates an RFC 4180 Schedule Health Audit CSV.
 */
export function generateHealthAuditCsv(ctx: LoadedAnalyticsContext): string {
  const health = computeScheduleHealth(ctx);
  const headers = [
    "Indicator ID",
    "Indicator Name",
    "Severity",
    "Passed",
    "Score",
    "Defect Count",
    "Evaluated Count",
    "Defect Percentage",
    "Explanation",
  ];

  const rows = health.indicators.map((ind) => [
    ind.id,
    ind.name,
    ind.severity,
    ind.passed,
    ind.score !== null ? ind.score : "N/A",
    ind.defect_count,
    ind.applicable_count,
    ind.defect_ratio_pct !== null ? `${ind.defect_ratio_pct}%` : "N/A",
    ind.explanation,
  ]);

  return generateCsv(headers, rows);
}

/**
 * Generates an RFC 4180 Baseline Comparison Ledger CSV.
 */
export function generateBaselineComparisonCsv(ctx: LoadedAnalyticsContext): string {
  const headers = [
    "Activity Code",
    "Activity Name",
    "Status",
    "Current Start",
    "Current Finish",
    "Baseline Start",
    "Baseline Finish",
    "Start Variance (Days)",
    "Finish Variance (Days)",
    "Duration Delta (Hours)",
    "Criticality",
  ];

  if (!ctx.baseline) {
    // If no baseline, export current schedule activity inventory
    const rows = ctx.activities.map((a) => [
      a.code ?? a.source_id,
      a.name,
      a.status ?? "unknown",
      a.planned_start ?? a.actual_start ?? "",
      a.planned_finish ?? a.actual_finish ?? "",
      "N/A",
      "N/A",
      "N/A",
      "N/A",
      "0",
      a.is_critical ? "CRITICAL" : "NON-CRITICAL",
    ]);
    return generateCsv(headers, rows);
  }

  const baselineMap = ctx.baseline.activities;
  const rows = ctx.activities.map((a) => {
    const base = baselineMap.get(a.source_id) ?? (a.code ? baselineMap.get(a.code) : undefined);
    const curStart = a.planned_start ?? a.actual_start ?? "";
    const curFinish = a.planned_finish ?? a.actual_finish ?? "";
    const baseStart = base?.planned_start ?? "";
    const baseFinish = base?.planned_finish ?? "";

    let startVarDays = "N/A";
    let finishVarDays = "N/A";

    if (curStart && baseStart) {
      const diff = new Date(curStart).getTime() - new Date(baseStart).getTime();
      startVarDays = (Math.round((diff / 86400000) * 10) / 10).toString();
    }
    if (curFinish && baseFinish) {
      const diff = new Date(curFinish).getTime() - new Date(baseFinish).getTime();
      finishVarDays = (Math.round((diff / 86400000) * 10) / 10).toString();
    }

    const durDelta =
      base?.duration_hours !== undefined && a.duration_hours !== null
        ? (a.duration_hours - base.duration_hours).toString()
        : "N/A";

    return [
      a.code ?? a.source_id,
      a.name,
      a.status ?? "unknown",
      curStart,
      curFinish,
      baseStart || "N/A",
      baseFinish || "N/A",
      startVarDays,
      finishVarDays,
      durDelta,
      a.is_critical ? "CRITICAL" : "NON-CRITICAL",
    ];
  });

  return generateCsv(headers, rows);
}

/**
 * Generates an RFC 4180 Critical Path & Float Schedule CSV.
 */
export function generateCriticalPathCsv(ctx: LoadedAnalyticsContext): string {
  const headers = [
    "Activity Code",
    "Activity Name",
    "Type",
    "Status",
    "Duration (Hours)",
    "Early Start (Hours)",
    "Early Finish (Hours)",
    "Late Start (Hours)",
    "Late Finish (Hours)",
    "Total Float (Hours)",
    "Free Float (Hours)",
    "Is Critical",
    "Predecessor Count",
    "Successor Count",
  ];

  const rows = ctx.activities.map((a) => [
    a.code ?? a.source_id,
    a.name,
    a.type ?? "task",
    a.status ?? "unknown",
    a.duration_hours ?? 0,
    a.early_start_hours !== null ? a.early_start_hours : "N/A",
    a.early_finish_hours !== null ? a.early_finish_hours : "N/A",
    a.late_start_hours !== null ? a.late_start_hours : "N/A",
    a.late_finish_hours !== null ? a.late_finish_hours : "N/A",
    a.total_float_hours !== null ? a.total_float_hours : (a.source_total_float_hours ?? "N/A"),
    a.free_float_hours !== null ? a.free_float_hours : "N/A",
    a.is_critical ? "YES" : "NO",
    a.predecessors.length,
    a.successors.length,
  ]);

  return generateCsv(headers, rows);
}
