import { useState } from "react";
import { DelayAttributionData, DelayDriver, MilestoneRisk } from "../../api";

export function DelayDriversCard({ delays }: { delays: DelayAttributionData }) {
  const [activeTab, setActiveTab] = useState<"primary" | "consequential" | "milestones">("primary");

  if (!delays.has_baseline) {
    return (
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: "12px" }} data-testid="delay-drivers-card">
        <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Delay Attribution &amp; Milestone Risk</h3>
        <div
          style={{
            padding: "16px",
            borderRadius: "6px",
            backgroundColor: "#f8fafc",
            border: "1px dashed var(--border)",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "1.1rem", fontWeight: 600, color: "var(--text)", marginBottom: "4px" }}>
            No Active Baseline Selected
          </div>
          <p className="muted small" style={{ maxWidth: "540px", margin: "0 auto" }}>
            Delay attribution and root cause analysis require comparing this schedule against an approved project baseline.
            Save an existing schedule revision as a baseline or select an existing baseline to view delay drivers and milestone slippage.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="delay-drivers-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Delay Attribution &amp; Root Cause Analysis</h3>
            <span
              style={{
                fontSize: "0.75rem",
                padding: "2px 8px",
                borderRadius: "12px",
                fontWeight: 600,
                backgroundColor: "#dbeafe",
                color: "#1e40af",
              }}
            >
              BASELINE: {delays.baseline_name || "Active"}
            </span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Distinguishes primary root-cause delays from consequential downstream delays using CPM graph traversal.
          </p>
        </div>

        {/* Summary Stat Badges */}
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <div style={{ padding: "6px 12px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "6px" }}>
            <div style={{ fontSize: "0.75rem", color: "#b91c1c", fontWeight: 700 }}>PRIMARY ROOT CAUSES</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#991b1b" }}>
              {delays.primary_delay_drivers.length}
            </div>
          </div>

          <div style={{ padding: "6px 12px", background: "#f8fafc", border: "1px solid var(--border)", borderRadius: "6px" }}>
            <div style={{ fontSize: "0.75rem", color: "#475569", fontWeight: 700 }}>CONSEQUENTIAL DELAYS</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#334155" }}>
              {delays.consequential_delays.length}
            </div>
          </div>

          <div style={{ padding: "6px 12px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "6px" }}>
            <div style={{ fontSize: "0.75rem", color: "#b45309", fontWeight: 700 }}>MILESTONES MONITORED</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#92400e" }}>
              {delays.milestone_risks.length}
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", gap: "8px", borderBottom: "1px solid var(--border)", paddingBottom: "8px", flexWrap: "wrap" }}>
        <button
          type="button"
          className={`btn ${activeTab === "primary" ? "btn-primary" : "btn-secondary"}`}
          style={{ padding: "4px 10px", fontSize: "0.85rem" }}
          onClick={() => setActiveTab("primary")}
        >
          Primary Root Causes ({delays.primary_delay_drivers.length})
        </button>
        <button
          type="button"
          className={`btn ${activeTab === "consequential" ? "btn-primary" : "btn-secondary"}`}
          style={{ padding: "4px 10px", fontSize: "0.85rem" }}
          onClick={() => setActiveTab("consequential")}
        >
          Consequential Delays ({delays.consequential_delays.length})
        </button>
        <button
          type="button"
          className={`btn ${activeTab === "milestones" ? "btn-primary" : "btn-secondary"}`}
          style={{ padding: "4px 10px", fontSize: "0.85rem" }}
          onClick={() => setActiveTab("milestones")}
        >
          Milestone Risks ({delays.milestone_risks.length})
        </button>
      </div>

      {/* Primary Root Causes View */}
      {activeTab === "primary" && (
        <div>
          {delays.primary_delay_drivers.length === 0 ? (
            <p className="muted small" style={{ margin: "8px 0" }}>
              No primary root-cause delays identified against this baseline.
            </p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "left", color: "var(--muted)" }}>
                    <th style={{ padding: "6px 8px" }}>Code</th>
                    <th style={{ padding: "6px 8px" }}>Activity Name</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Variance</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Total Float</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Predecessors</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Impacted Successors</th>
                  </tr>
                </thead>
                <tbody>
                  {delays.primary_delay_drivers.map((d: DelayDriver) => (
                    <tr key={d.activity_id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "6px 8px", fontFamily: "monospace", fontWeight: 700, color: "#b91c1c" }}>
                        {d.code || d.activity_id}
                      </td>
                      <td style={{ padding: "6px 8px" }}>{d.name}</td>
                      <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700, color: "#b91c1c" }}>
                        +{d.variance_days}d
                      </td>
                      <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "monospace" }}>
                        {d.total_float_hours !== null ? `${d.total_float_hours}h` : "—"}
                      </td>
                      <td style={{ padding: "6px 8px", textAlign: "right" }}>{d.direct_predecessor_count}</td>
                      <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700, color: "#b91c1c" }}>
                        {d.impacted_successors_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Consequential Delays View */}
      {activeTab === "consequential" && (
        <div>
          {delays.consequential_delays.length === 0 ? (
            <p className="muted small" style={{ margin: "8px 0" }}>
              No consequential downstream delays detected.
            </p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "left", color: "var(--muted)" }}>
                    <th style={{ padding: "6px 8px" }}>Code</th>
                    <th style={{ padding: "6px 8px" }}>Activity Name</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Variance</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Predecessors</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Downstream Impact</th>
                  </tr>
                </thead>
                <tbody>
                  {delays.consequential_delays.slice(0, 15).map((d: DelayDriver) => (
                    <tr key={d.activity_id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "6px 8px", fontFamily: "monospace", fontWeight: 700 }}>
                        {d.code || d.activity_id}
                      </td>
                      <td style={{ padding: "6px 8px" }}>{d.name}</td>
                      <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600 }}>
                        +{d.variance_days}d
                      </td>
                      <td style={{ padding: "6px 8px", textAlign: "right" }}>{d.direct_predecessor_count}</td>
                      <td style={{ padding: "6px 8px", textAlign: "right" }}>{d.impacted_successors_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Milestone Risks View */}
      {activeTab === "milestones" && (
        <div>
          {delays.milestone_risks.length === 0 ? (
            <p className="muted small" style={{ margin: "8px 0" }}>
              No project milestones found in this schedule.
            </p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "left", color: "var(--muted)" }}>
                    <th style={{ padding: "6px 8px" }}>Milestone</th>
                    <th style={{ padding: "6px 8px" }}>Baseline Date</th>
                    <th style={{ padding: "6px 8px" }}>Current Date</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Slippage</th>
                    <th style={{ padding: "6px 8px", textAlign: "center" }}>Critical</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Delayed Driving Predecessors</th>
                  </tr>
                </thead>
                <tbody>
                  {delays.milestone_risks.map((m: MilestoneRisk) => (
                    <tr key={m.activity_id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "6px 8px" }}>
                        <span style={{ fontFamily: "monospace", fontWeight: 700, marginRight: "6px" }}>
                          {m.code || m.activity_id}
                        </span>
                        {m.name}
                      </td>
                      <td style={{ padding: "6px 8px" }}>{m.planned_date ? m.planned_date.split("T")[0] : "—"}</td>
                      <td style={{ padding: "6px 8px" }}>{m.current_date ? m.current_date.split("T")[0] : "—"}</td>
                      <td
                        style={{
                          padding: "6px 8px",
                          textAlign: "right",
                          fontWeight: 700,
                          color: m.slippage_days && m.slippage_days > 0 ? "#b91c1c" : m.slippage_days && m.slippage_days < 0 ? "#15803d" : "inherit",
                        }}
                      >
                        {m.slippage_days !== null
                          ? m.slippage_days > 0
                            ? `+${m.slippage_days}d`
                            : `${m.slippage_days}d`
                          : "—"}
                      </td>
                      <td style={{ padding: "6px 8px", textAlign: "center" }}>
                        {m.is_critical ? (
                          <span style={{ padding: "2px 6px", borderRadius: "4px", background: "#fee2e2", color: "#b91c1c", fontWeight: 700, fontSize: "0.75rem" }}>
                            CRITICAL
                          </span>
                        ) : (
                          <span style={{ color: "var(--muted)" }}>No</span>
                        )}
                      </td>
                      <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: m.driving_delayed_predecessors_count > 0 ? 700 : 400, color: m.driving_delayed_predecessors_count > 0 ? "#b91c1c" : "inherit" }}>
                        {m.driving_delayed_predecessors_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
