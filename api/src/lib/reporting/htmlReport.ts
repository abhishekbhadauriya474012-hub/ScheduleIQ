import { LoadedAnalyticsContext } from "../analytics/loader";
import { computeScheduleHealth } from "../analytics/healthEngine";
import { computeCriticalRisk } from "../analytics/riskEngine";
import { computeProgressAnalytics } from "../analytics/progressEngine";
import { computeCompletionForecast } from "../analytics/forecastEngine";

export function generateExecutiveHtmlReport(ctx: LoadedAnalyticsContext): string {
  const health = computeScheduleHealth(ctx);
  const risk = computeCriticalRisk(ctx);
  const progress = computeProgressAnalytics(ctx);
  const forecast = computeCompletionForecast(ctx);

  const gradeColor =
    health.grade === "A"
      ? "#16a34a"
      : health.grade === "B"
        ? "#2563eb"
        : health.grade === "C"
          ? "#d97706"
          : "#dc2626";

  const rowsHtml = health.indicators
    .map((ind) => {
      const badgeBg =
        ind.severity === "critical"
          ? "#fee2e2; color: #991b1b;"
          : ind.severity === "warning"
            ? "#fef3c7; color: #92400e;"
            : ind.severity === "pass"
              ? "#dcfce7; color: #166534;"
              : "#f1f5f9; color: #475569;";

      return `<tr>
        <td style="padding: 10px 12px; font-weight: 500; border-bottom: 1px solid #e2e8f0;">${escapeHtml(ind.name)}</td>
        <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0;">
          <span style="display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; background: ${badgeBg}">
            ${ind.severity}
          </span>
        </td>
        <td style="padding: 10px 12px; font-weight: 600; border-bottom: 1px solid #e2e8f0;">
          ${ind.score !== null ? `${ind.score}/100` : '<span style="color:#64748b">N/A</span>'}
        </td>
        <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0;">
          ${ind.defect_count} / ${ind.applicable_count}
        </td>
        <td style="padding: 10px 12px; color: #475569; font-size: 13px; border-bottom: 1px solid #e2e8f0;">
          ${escapeHtml(ind.explanation)}
        </td>
      </tr>`;
    })
    .join("\n");

  const criticalActs = ctx.activities
    .filter((a) => a.is_critical)
    .slice(0, 10)
    .map(
      (a) => `<tr>
      <td style="padding: 8px 12px; font-family: monospace; font-size: 13px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(a.code ?? a.source_id)}</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(a.name)}</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0;">${a.duration_hours ?? 0}h</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(a.status ?? "unknown")}</td>
    </tr>`,
    )
    .join("\n");

  const varianceText =
    forecast.completion_variance_days !== null
      ? forecast.completion_variance_days > 0
        ? `+${forecast.completion_variance_days}d slip`
        : `${forecast.completion_variance_days}d`
      : "N/A";
  const varianceColor =
    forecast.completion_variance_days !== null && forecast.completion_variance_days > 0
      ? "#dc2626"
      : "#16a34a";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>ScheduleIQ Executive Report — ${escapeHtml(ctx.project.name)}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 32px;
      line-height: 1.5;
    }
    @media print {
      body { padding: 0; font-size: 12px; }
      .no-print { display: none; }
      .page-break { page-break-before: always; }
    }
    .header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 16px;
      margin-bottom: 24px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .title { font-size: 24px; font-weight: 700; margin: 0; }
    .subtitle { font-size: 14px; color: #64748b; margin: 4px 0 0 0; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 16px;
      margin-bottom: 32px;
    }
    .kpi-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 16px;
      background: #f8fafc;
    }
    .kpi-label { font-size: 12px; font-weight: 600; text-transform: uppercase; color: #64748b; }
    .kpi-value { font-size: 26px; font-weight: 700; margin-top: 4px; }
    .section-title { font-size: 18px; font-weight: 700; margin: 24px 0 12px 0; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
    table { width: 100%; border-collapse: collapse; text-align: left; font-size: 13px; }
    th { padding: 10px 12px; background: #f1f5f9; font-weight: 600; border-bottom: 2px solid #cbd5e1; }
    .footer {
      margin-top: 40px;
      padding-top: 16px;
      border-top: 1px solid #e2e8f0;
      font-size: 11px;
      color: #94a3b8;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">${escapeHtml(ctx.project.name)}</h1>
      <p class="subtitle">Executive Schedule & Risk Audit Dossier | ScheduleIQ Analytics</p>
    </div>
    <div style="text-align: right;">
      <div style="font-size: 13px; font-weight: 600;">File: ${escapeHtml(ctx.upload.filename)}</div>
      <div style="font-size: 12px; color: #64748b;">Status Date: ${escapeHtml(ctx.schedule?.data_date ? ctx.schedule.data_date.split("T")[0] : "N/A")}</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="kpi-label">Health Score</div>
      <div class="kpi-value" style="color: ${gradeColor}">
        ${health.overall_score} <span style="font-size: 18px;">(Grade ${health.grade})</span>
      </div>
      <div style="font-size: 12px; color: #64748b; margin-top: 4px;">Status: ${health.status_label}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Forecast Completion</div>
      <div class="kpi-value" style="font-size: 20px;">
        ${forecast.current_projected_completion_date ? forecast.current_projected_completion_date.split("T")[0] : "N/A"}
      </div>
      <div style="font-size: 12px; color: ${varianceColor}; margin-top: 4px;">
        Variance: ${varianceText}
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Progress Rate</div>
      <div class="kpi-value">
        ${progress.duration_weighted_progress_pct ?? progress.unweighted_average_progress_pct}%
      </div>
      <div style="font-size: 12px; color: #64748b; margin-top: 4px;">${progress.completed_count} completed / ${progress.total_activities} tasks</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Critical Path</div>
      <div class="kpi-value" style="color: ${risk.critical_activities_count > 0 ? "#b91c1c" : "#0f172a"}">
        ${risk.critical_activities_count}
      </div>
      <div style="font-size: 12px; color: #64748b; margin-top: 4px;">${risk.near_critical_count} near-critical tasks</div>
    </div>
  </div>

  <h2 class="section-title">Schedule Health Indicators (DCMA 14-Point Inspired)</h2>
  <table>
    <thead>
      <tr>
        <th style="width: 25%;">Indicator</th>
        <th style="width: 12%;">Severity</th>
        <th style="width: 10%;">Score</th>
        <th style="width: 15%;">Defects</th>
        <th style="width: 38%;">Diagnostic Explanation</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <h2 class="section-title" style="margin-top: 32px;">Critical Path &amp; Bottlenecks (Top Activities)</h2>
  <table>
    <thead>
      <tr>
        <th style="width: 15%;">Code</th>
        <th style="width: 55%;">Activity Name</th>
        <th style="width: 15%;">Duration</th>
        <th style="width: 15%;">Status</th>
      </tr>
    </thead>
    <tbody>
      ${criticalActs || '<tr><td colspan="4" style="padding: 12px; text-align: center; color: #64748b;">No critical activities identified.</td></tr>'}
    </tbody>
  </table>

  <div class="footer">
    <div>Generated by ScheduleIQ Enterprise Analytics Engine | Tenant: ${escapeHtml(ctx.project.company_id)}</div>
    <div>Report Timestamp: ${new Date().toISOString()}</div>
  </div>
</body>
</html>`;
}

export function escapeHtml(text: string | null | undefined): string {
  if (!text) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
