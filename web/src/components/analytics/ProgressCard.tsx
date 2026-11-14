import { useState } from "react";
import { ProgressAnalyticsData, OverdueActivity } from "../../api";

export function ProgressCard({ progress }: { progress: ProgressAnalyticsData }) {
  const [showOverdueTable, setShowOverdueTable] = useState(false);

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="progress-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Progress &amp; Execution Performance</h3>
            {progress.data_date && (
              <span
                style={{
                  fontSize: "0.75rem",
                  padding: "2px 8px",
                  borderRadius: "12px",
                  fontWeight: 600,
                  backgroundColor: "#e2e8f0",
                  color: "#475569",
                }}
              >
                STATUS DATE: {progress.data_date.split("T")[0]}
              </span>
            )}
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Physical completion metrics weighted by activity duration, compared against status cutoff.
          </p>
        </div>

        {/* Progress Gauges */}
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
          <div
            style={{
              padding: "8px 14px",
              background: "#eff6ff",
              border: "1px solid #bfdbfe",
              borderRadius: "8px",
              textAlign: "center",
            }}
          >
            <div className="muted small" style={{ fontWeight: 600 }}>DURATION-WEIGHTED</div>
            <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#1d4ed8", lineHeight: 1.1 }}>
              {progress.duration_weighted_progress_pct !== null
                ? `${progress.duration_weighted_progress_pct}%`
                : "—"}
            </div>
            <div style={{ fontSize: "0.7rem", color: "#3b82f6", marginTop: "2px" }}>
              True physical weight
            </div>
          </div>

          <div
            style={{
              padding: "8px 14px",
              background: "#f8fafc",
              border: "1px solid var(--border)",
              borderRadius: "8px",
              textAlign: "center",
            }}
          >
            <div className="muted small" style={{ fontWeight: 600 }}>UNWEIGHTED AVG</div>
            <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#475569", lineHeight: 1.1 }}>
              {progress.unweighted_average_progress_pct}%
            </div>
            <div style={{ fontSize: "0.7rem", color: "var(--muted)", marginTop: "2px" }}>
              Simple task mean
            </div>
          </div>
        </div>
      </div>

      {/* Progress Breakdown Bar */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem", marginBottom: "6px" }}>
          <span>
            <strong>{progress.completed_count}</strong> Completed ({progress.completed_pct}%) ·{" "}
            <strong>{progress.in_progress_count}</strong> In Progress ({progress.in_progress_pct}%) ·{" "}
            <strong>{progress.not_started_count}</strong> Not Started ({progress.not_started_pct}%)
          </span>
          <span className="muted">{progress.total_activities} activities</span>
        </div>

        <div
          style={{
            height: "14px",
            width: "100%",
            borderRadius: "4px",
            overflow: "hidden",
            display: "flex",
            backgroundColor: "#e2e8f0",
          }}
        >
          <div
            style={{ width: `${progress.completed_pct}%`, backgroundColor: "#10b981", height: "100%" }}
            title={`Completed: ${progress.completed_count} (${progress.completed_pct}%)`}
          />
          <div
            style={{ width: `${progress.in_progress_pct}%`, backgroundColor: "#3b82f6", height: "100%" }}
            title={`In Progress: ${progress.in_progress_count} (${progress.in_progress_pct}%)`}
          />
          <div
            style={{ width: `${progress.not_started_pct}%`, backgroundColor: "#cbd5e1", height: "100%" }}
            title={`Not Started: ${progress.not_started_count} (${progress.not_started_pct}%)`}
          />
        </div>
      </div>

      {/* Overdue Activities Callout */}
      <div
        style={{
          padding: "12px 14px",
          borderRadius: "6px",
          backgroundColor: progress.overdue_activities_count > 0 ? "#fef2f2" : "#f0fdf4",
          border: `1px solid ${progress.overdue_activities_count > 0 ? "#fecaca" : "#bbf7d0"}`,
          display: "flex",
          flexDirection: "column",
          gap: "8px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: "0.95rem", color: progress.overdue_activities_count > 0 ? "#991b1b" : "#166534" }}>
              {progress.overdue_activities_count > 0
                ? `${progress.overdue_activities_count} Overdue Activity(s) Detected`
                : "Zero Overdue Activities Against Status Date"}
            </div>
            <div style={{ fontSize: "0.8rem", color: progress.overdue_activities_count > 0 ? "#b91c1c" : "#15803d" }}>
              {progress.overdue_activities_count > 0
                ? "Activities whose planned finish has passed the schedule status date but remain incomplete."
                : "All activities scheduled to finish before or on the status date have been completed."}
            </div>
          </div>

          {progress.overdue_activities_count > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: "0.8rem", padding: "4px 8px" }}
              onClick={() => setShowOverdueTable(!showOverdueTable)}
            >
              {showOverdueTable ? "Hide Overdue List ▲" : `View Overdue (${progress.overdue_activities.length}) ▼`}
            </button>
          )}
        </div>

        {showOverdueTable && progress.overdue_activities.length > 0 && (
          <div style={{ marginTop: "8px", overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #fca5a5", textAlign: "left", color: "#991b1b" }}>
                  <th style={{ padding: "4px 6px" }}>Code</th>
                  <th style={{ padding: "4px 6px" }}>Activity Name</th>
                  <th style={{ padding: "4px 6px" }}>Planned Finish</th>
                  <th style={{ padding: "4px 6px", textAlign: "right" }}>Progress</th>
                  <th style={{ padding: "4px 6px", textAlign: "right" }}>Slip (Days)</th>
                </tr>
              </thead>
              <tbody>
                {progress.overdue_activities.map((act: OverdueActivity) => (
                  <tr key={act.activity_id} style={{ borderBottom: "1px solid #fee2e2" }}>
                    <td style={{ padding: "4px 6px", fontFamily: "monospace", fontWeight: 700 }}>
                      {act.code || act.activity_id}
                    </td>
                    <td style={{ padding: "4px 6px" }}>{act.name}</td>
                    <td style={{ padding: "4px 6px" }}>
                      {act.planned_finish ? act.planned_finish.split("T")[0] : "—"}
                    </td>
                    <td style={{ padding: "4px 6px", textAlign: "right" }}>
                      {act.pct_value !== null ? `${act.pct_value}%` : "0%"}
                    </td>
                    <td style={{ padding: "4px 6px", textAlign: "right", fontWeight: 700, color: "#b91c1c" }}>
                      +{act.slip_days}d
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Explicit Earned Value Disclaimer */}
      <div
        style={{
          padding: "10px 14px",
          borderRadius: "6px",
          backgroundColor: "#f8fafc",
          border: "1px dashed var(--border)",
          fontSize: "0.8rem",
          color: "var(--muted)",
          display: "flex",
          gap: "8px",
          alignItems: "flex-start",
        }}
      >
        <span style={{ fontSize: "1rem", lineHeight: 1 }}>ℹ️</span>
        <div>
          <strong style={{ color: "var(--text)" }}>Earned Value Reporting Disclaimer: </strong>
          {progress.earned_value_disclaimer}
        </div>
      </div>
    </div>
  );
}
