import { CriticalPathComparisonResult } from "../api";

function formatDate(dStr: string | null): string {
  if (!dStr) return "Not specified";
  try {
    const d = new Date(dStr);
    return isNaN(d.getTime()) ? dStr : d.toLocaleDateString(undefined, { dateStyle: "long" });
  } catch {
    return dStr;
  }
}

export function CriticalPathComparisonPanel({ criticalPath }: { criticalPath: CriticalPathComparisonResult }) {
  const isChanged = criticalPath.critical_path_changed;
  const finishVarDays = criticalPath.project_finish_variance_days;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      {/* Overview Card */}
      <div
        className="card"
        style={{
          borderLeft: `5px solid ${isChanged ? "#f59e0b" : "#22c55e"}`,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ fontSize: "1.2rem" }}>{isChanged ? "⚠️" : "✅"}</span>
              <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 700 }}>
                {isChanged ? "Critical Path Has Shifted" : "Critical Path Is Stable"}
              </h3>
            </div>
            <p className="muted small" style={{ marginTop: "4px" }}>
              {isChanged
                ? "The sequence of activities driving the overall project completion has changed between the baseline and current schedule."
                : "The primary driving sequence of activities remains identical between the baseline and current schedule."}
            </p>
          </div>

          <div style={{ textAlign: "right" }}>
            <div className="small muted">Project Completion Impact</div>
            <div
              style={{
                fontSize: "1.25rem",
                fontWeight: 700,
                color: finishVarDays && finishVarDays > 0 ? "#b91c1c" : finishVarDays && finishVarDays < 0 ? "#15803d" : "inherit",
              }}
            >
              {finishVarDays !== null ? (finishVarDays > 0 ? `+${finishVarDays} days delay` : `${finishVarDays} days early`) : "No variance date"}
            </div>
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "16px",
            marginTop: "16px",
            paddingTop: "16px",
            borderTop: "1px solid var(--border)",
          }}
        >
          <div>
            <div className="small muted">Baseline Project Completion</div>
            <div style={{ fontWeight: 600 }}>{formatDate(criticalPath.baseline_project_finish_date)}</div>
            {criticalPath.baseline_project_finish_hours !== null && (
              <div className="small muted">Duration: {criticalPath.baseline_project_finish_hours} hours</div>
            )}
          </div>

          <div>
            <div className="small muted">Current Projected Completion</div>
            <div style={{ fontWeight: 600 }}>{formatDate(criticalPath.current_project_finish_date)}</div>
            {criticalPath.current_project_finish_hours !== null && (
              <div className="small muted">Duration: {criticalPath.current_project_finish_hours} hours</div>
            )}
          </div>

          <div>
            <div className="small muted">Critical Activity Counts</div>
            <div style={{ fontWeight: 600 }}>
              {criticalPath.baseline_critical_activities.length} baseline → {criticalPath.current_critical_activities.length} current
            </div>
          </div>
        </div>

        {/* Criticality Calculation Source Callout */}
        <div
          style={{
            marginTop: "14px",
            padding: "8px 12px",
            borderRadius: "6px",
            fontSize: "0.85rem",
            backgroundColor:
              criticalPath.criticality_source === "cpm_calculated"
                ? "#f0fdf4"
                : criticalPath.criticality_source === "primavera_provided"
                ? "#eff6ff"
                : "#fffbeb",
            border: `1px solid ${
              criticalPath.criticality_source === "cpm_calculated"
                ? "#bbf7d0"
                : criticalPath.criticality_source === "primavera_provided"
                ? "#bfdbfe"
                : "#fde68a"
            }`,
            color:
              criticalPath.criticality_source === "cpm_calculated"
                ? "#15803d"
                : criticalPath.criticality_source === "primavera_provided"
                ? "#1d4ed8"
                : "#b45309",
            display: "flex",
            alignItems: "flex-start",
            gap: "8px",
          }}
        >
          <span style={{ fontSize: "1rem", lineHeight: 1 }}>
            {criticalPath.criticality_source === "cpm_calculated" ? "✓" : "ℹ"}
          </span>
          <div>
            <strong>
              {criticalPath.criticality_source === "cpm_calculated"
                ? "Criticality Source: Deterministic CPM Engine"
                : criticalPath.criticality_source === "primavera_provided"
                ? "Criticality Source: Primavera Export (Internal CPM Bypassed)"
                : "Criticality Source: Unavailable"}
            </strong>
            <div style={{ marginTop: "2px", opacity: 0.9 }}>{criticalPath.criticality_source_note}</div>
          </div>
        </div>
      </div>

      {/* Two-column layout for Entering & Leaving Activities */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "16px" }}>
        {/* Activities Entering Critical Path */}
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
            <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#b45309" }}>
              Activities Entering Critical Path ({criticalPath.activities_entering_critical_path.length})
            </h4>
            <span className="badge" style={{ backgroundColor: "#fef3c7", color: "#b45309" }}>
              New Critical Risk
            </span>
          </div>

          {criticalPath.activities_entering_critical_path.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              No new activities became critical in this update.
            </p>
          ) : (
            <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "8px" }}>
              {criticalPath.activities_entering_critical_path.map((act) => (
                <li
                  key={act.activity_id}
                  style={{
                    padding: "8px 10px",
                    borderRadius: "6px",
                    backgroundColor: "#fffbeb",
                    border: "1px solid #fde68a",
                    fontSize: "0.85rem",
                  }}
                >
                  <div style={{ fontWeight: 600, color: "#92400e" }}>{act.code || act.activity_id}</div>
                  <div className="small" style={{ color: "#78350f" }}>{act.name}</div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Activities Leaving Critical Path */}
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
            <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#475569" }}>
              Activities Leaving Critical Path ({criticalPath.activities_leaving_critical_path.length})
            </h4>
            <span className="badge" style={{ backgroundColor: "#f1f5f9", color: "#475569" }}>
              Relieved Float
            </span>
          </div>

          {criticalPath.activities_leaving_critical_path.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              No activities left the critical path in this update.
            </p>
          ) : (
            <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "8px" }}>
              {criticalPath.activities_leaving_critical_path.map((act) => (
                <li
                  key={act.activity_id}
                  style={{
                    padding: "8px 10px",
                    borderRadius: "6px",
                    backgroundColor: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    fontSize: "0.85rem",
                  }}
                >
                  <div style={{ fontWeight: 600, color: "#334155" }}>{act.code || act.activity_id}</div>
                  <div className="small muted">{act.name}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
