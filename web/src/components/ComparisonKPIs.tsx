import { MetricCard } from "./MetricCard";
import { ProjectDelaySummary } from "../api";

export function ComparisonKPIs({ summary }: { summary: ProjectDelaySummary }) {
  const isHeaderSource = summary.project_completion_source === "project_header";
  const isLatestActivitySource = summary.project_completion_source === "latest_activity_finish";
  const isCpmSource = summary.project_completion_source === "cpm_calculated";

  const varDays = isLatestActivitySource
    ? summary.latest_activity_finish_variance_days
    : summary.overall_completion_variance_days;

  const isDelayed = varDays !== null && varDays > 0;
  const isEarly = varDays !== null && varDays < 0;
  const isOnTrack = varDays !== null && varDays === 0;

  const baselineFinish = isLatestActivitySource
    ? summary.baseline_latest_activity_finish
    : summary.baseline_completion_date;

  const currentFinish = isLatestActivitySource
    ? summary.current_latest_activity_finish
    : summary.current_projected_completion_date;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      {/* Top Banner: Project Completion & Delay Status */}
      <div
        className="card comparison-banner"
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "16px",
          backgroundColor: isDelayed ? "#fef2f2" : isEarly ? "#f0fdf4" : "var(--panel)",
          borderColor: isDelayed ? "#fecaca" : isEarly ? "#bbf7d0" : "var(--border)",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px", flexWrap: "wrap" }}>
            <span
              className="badge"
              style={{
                backgroundColor: isDelayed ? "#fee2e2" : isEarly ? "#dcfce7" : "#e2e8f0",
                color: isDelayed ? "#b91c1c" : isEarly ? "#15803d" : "#475569",
              }}
            >
              {isDelayed
                ? isLatestActivitySource
                  ? "LATEST ACTIVITY DELAYED"
                  : "SCHEDULE DELAYED"
                : isEarly
                ? isLatestActivitySource
                  ? "LATEST ACTIVITY AHEAD"
                  : "AHEAD OF SCHEDULE"
                : isOnTrack
                ? "ON SCHEDULE"
                : "VARIANCE UNAVAILABLE"}
            </span>

            {/* Source Badge */}
            <span
              className="badge"
              style={{
                backgroundColor: isHeaderSource ? "#e0f2fe" : isLatestActivitySource ? "#fef3c7" : "#f1f5f9",
                color: isHeaderSource ? "#0369a1" : isLatestActivitySource ? "#92400e" : "#475569",
              }}
              title={
                isLatestActivitySource
                  ? "Derived from latest activity finish dates. Project header finish was not declared in the schedule."
                  : isHeaderSource
                  ? "Derived from verified project-level header dates."
                  : "Completion dates unavailable."
              }
            >
              {isHeaderSource
                ? "PROJECT HEADER FINISH"
                : isLatestActivitySource
                ? "LATEST ACTIVITY FINISH (ESTIMATED)"
                : isCpmSource
                ? "CPM CALCULATED FINISH"
                : "NO HEADER DATES"}
            </span>

            <span className="small muted">
              Comparing: <strong>{summary.baseline_name}</strong> vs <strong>{summary.current_filename}</strong>
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "baseline", gap: "12px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "1.75rem", fontWeight: 700, color: isDelayed ? "#b91c1c" : isEarly ? "#15803d" : "inherit" }}>
              {varDays !== null ? (varDays > 0 ? `+${varDays} days` : `${varDays} days`) : "—"}
            </span>
            {isLatestActivitySource && summary.latest_activity_finish_variance_hours !== null && (
              <span className="muted small">
                ({summary.latest_activity_finish_variance_hours > 0 ? `+${summary.latest_activity_finish_variance_hours}` : summary.latest_activity_finish_variance_hours} hrs)
              </span>
            )}
            {!isLatestActivitySource && summary.overall_completion_variance_hours !== null && (
              <span className="muted small">
                ({summary.overall_completion_variance_hours > 0 ? `+${summary.overall_completion_variance_hours}` : summary.overall_completion_variance_hours} hrs)
              </span>
            )}
            <span className="muted small">
              {isLatestActivitySource ? "latest activity completion variance" : "overall project completion variance"}
            </span>
          </div>

          {isLatestActivitySource && (
            <div className="muted small" style={{ marginTop: "4px", fontStyle: "italic" }}>
              * Derived from latest activity finish dates. Project header finish date was not declared in schedule.
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: "24px", flexWrap: "wrap" }}>
          <div>
            <div className="small muted">
              {isLatestActivitySource ? "Baseline Max Activity Finish" : "Baseline Finish"}
            </div>
            <div style={{ fontWeight: 600 }}>
              {baselineFinish
                ? new Date(baselineFinish).toLocaleDateString(undefined, { dateStyle: "medium" })
                : "Not set"}
            </div>
          </div>
          <div>
            <div className="small muted">
              {isLatestActivitySource ? "Current Max Activity Finish" : "Current Projected Finish"}
            </div>
            <div style={{ fontWeight: 600 }}>
              {currentFinish
                ? new Date(currentFinish).toLocaleDateString(undefined, { dateStyle: "medium" })
                : "Not set"}
            </div>
          </div>
          <div>
            <div className="small muted">Criticality Source</div>
            <div style={{ fontWeight: 600, marginTop: "2px" }}>
              <span
                className="badge"
                style={{
                  backgroundColor:
                    summary.criticality_source === "cpm_calculated"
                      ? "#dcfce7"
                      : summary.criticality_source === "primavera_provided"
                      ? "#e0e7ff"
                      : "#f1f5f9",
                  color:
                    summary.criticality_source === "cpm_calculated"
                      ? "#15803d"
                      : summary.criticality_source === "primavera_provided"
                      ? "#4338ca"
                      : "#64748b",
                }}
              >
                {summary.criticality_source === "cpm_calculated"
                  ? "CPM Engine"
                  : summary.criticality_source === "primavera_provided"
                  ? "Primavera Export"
                  : "Unavailable (Cycle)"}
              </span>
            </div>
          </div>
          <div>
            <div className="small muted">Critical Path Status</div>
            <div style={{ fontWeight: 600, color: summary.critical_path_changed ? "#b45309" : "#15803d" }}>
              {summary.critical_path_changed ? "Changed" : "Stable"}
            </div>
          </div>
        </div>
      </div>

      <div className="metric-grid">
        <MetricCard label="Delayed Activities" value={summary.delayed_activities_count.toLocaleString()} detail={`of ${summary.total_activities_compared.toLocaleString()} compared`} tone="danger" />
        <MetricCard label="Early Activities" value={summary.early_activities_count.toLocaleString()} detail="Ahead of baseline" tone="positive" />
        <MetricCard label="Unchanged" value={summary.unchanged_activities_count.toLocaleString()} detail="On original schedule" />
        <MetricCard label="Added Activities" value={summary.added_activities_count.toLocaleString()} detail="New in current schedule" />
        <MetricCard label="Removed Activities" value={summary.removed_activities_count.toLocaleString()} detail="Dropped from baseline" />
        <MetricCard label="Newly Critical" value={summary.newly_critical_count.toLocaleString()} detail="Entered critical path" tone="warning" />
        <MetricCard label="Milestones Delayed" value={summary.milestones_delayed_count.toLocaleString()} detail={`of ${summary.total_milestones_compared} milestones`} tone="danger" />
      </div>
    </div>
  );
}
