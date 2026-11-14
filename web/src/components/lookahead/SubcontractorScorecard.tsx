import React from "react";
import { LookaheadAnalyticsResult, VarianceCategory } from "../../api";

interface Props {
  analytics: LookaheadAnalyticsResult;
}

const CATEGORY_NAMES: Record<VarianceCategory, string> = {
  LABOR: "Labor Shortage / Productivity",
  MATERIAL: "Material Late / Defective",
  EQUIPMENT: "Equipment / Tooling Failure",
  DESIGN_RFI: "Engineering / RFI Pending",
  PREDECESSOR_TRADE: "Predecessor / Area Not Ready",
  WEATHER: "Adverse Weather",
  PERMIT_INSPECTION: "Permit / Inspection Hold",
  CLIENT_CHANGE: "Client / Scope Change",
  OTHER: "Other Unforeseen Reason",
};

export const SubcontractorScorecard: React.FC<Props> = ({ analytics }) => {
  const { overall_metrics, weekly_ppc_trend, subcontractor_reliability, variance_pareto } = analytics;

  const ppc = overall_metrics.overall_ppc;
  const onTime = overall_metrics.overall_on_time_rate;

  const ppcColor = ppc === null ? "#62736f" : ppc !== null && ppc >= 80 ? "#047857" : ppc !== null && ppc >= 60 ? "#B45309" : "#B91C1C";
  const ppcBg = ppc === null ? "#f4f7f5" : ppc !== null && ppc >= 80 ? "#ECFDF5" : ppc !== null && ppc >= 60 ? "#FEF3C7" : "#FEF2F2";

  return (
    <div className="scorecard-page" style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      {/* Top Level Metric Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
        <div style={{ backgroundColor: ppcBg, padding: "20px", borderRadius: "8px", border: `1px solid ${ppcColor}40` }}>
          <div style={{ fontSize: "0.8rem", color: ppcColor, fontWeight: 700, textTransform: "uppercase" }}>
            Overall Planned % Complete (PPC)
          </div>
          <div style={{ fontSize: "2.5rem", fontWeight: 800, color: ppcColor, marginTop: "4px" }}>
            {ppc !== null ? `${ppc}%` : "—"}
          </div>
          <div style={{ fontSize: "0.75rem", color: ppcColor, marginTop: "4px" }}>
            {ppc === null ? "Insufficient commitment data" : ppc >= 80
              ? "✓ High reliability (exceeds 80% Lean benchmark)"
              : ppc !== null && ppc >= 60
              ? "Moderate field execution stability"
              : "Subcontractor execution bottlenecks detected"}
          </div>
        </div>

        <div style={{ backgroundColor: "#EFF6FF", padding: "20px", borderRadius: "8px", border: "1px solid #BFDBFE" }}>
          <div style={{ fontSize: "0.8rem", color: "#1D4ED8", fontWeight: 700, textTransform: "uppercase" }}>
            On-Time Delivery Rate
          </div>
          <div style={{ fontSize: "2.5rem", fontWeight: 800, color: "#1D4ED8", marginTop: "4px" }}>
            {onTime !== null ? `${onTime}%` : "—"}
          </div>
          <div style={{ fontSize: "0.75rem", color: "#2563EB", marginTop: "4px" }}>
            {overall_metrics.on_time_completed} of {overall_metrics.total_commitments - overall_metrics.cancelled_commitments} active commitments completed on target
          </div>
        </div>

        <div style={{ backgroundColor: "var(--panel)", padding: "20px", borderRadius: "8px", border: "1px solid var(--border-subtle)" }}>
          <div style={{ fontSize: "0.8rem", color: "var(--muted)", fontWeight: 700, textTransform: "uppercase" }}>
            Total Commitments Tracked
          </div>
          <div style={{ fontSize: "2.5rem", fontWeight: 800, color: "var(--text)", marginTop: "4px" }}>
            {overall_metrics.total_commitments}
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "4px" }}>
            {overall_metrics.completed_commitments} completed • {overall_metrics.delayed_commitments} delayed • {overall_metrics.cancelled_commitments} cancelled
          </div>
        </div>

        <div style={{ backgroundColor: "var(--panel)", padding: "20px", borderRadius: "8px", border: "1px solid var(--border-subtle)" }}>
          <div style={{ fontSize: "0.8rem", color: "#B91C1C", fontWeight: 700, textTransform: "uppercase" }}>
            Recorded Root-Cause Variances
          </div>
          <div style={{ fontSize: "2.5rem", fontWeight: 800, color: "#B91C1C", marginTop: "4px" }}>
            {overall_metrics.delayed_commitments}
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "4px" }}>
            Across {variance_pareto.length} distinct failure modes
          </div>
        </div>
      </div>

      {/* Weekly PPC Trend Bar Chart */}
      <div style={{ backgroundColor: "var(--panel)", padding: "20px", borderRadius: "8px", border: "1px solid var(--border-subtle)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 600 }}>Weekly PPC Reliability Trend</h3>
            <p style={{ margin: "2px 0 0 0", fontSize: "0.8rem", color: "var(--muted)" }}>
              Planned Percent Complete by weekly cycle. Dashed line denotes 80% Lean target.
            </p>
          </div>
          <div style={{ display: "flex", gap: "16px", fontSize: "0.75rem", fontWeight: 600 }}>
            <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span style={{ width: "12px", height: "12px", backgroundColor: "#10B981", borderRadius: "2px" }} /> PPC %
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span style={{ width: "12px", height: "12px", backgroundColor: "#3B82F6", borderRadius: "2px" }} /> On-Time %
            </span>
          </div>
        </div>

        {weekly_ppc_trend.length === 0 ? (
          <div style={{ padding: "24px", textAlign: "center", color: "var(--muted)", fontSize: "0.875rem" }}>
            No weekly work plan cycles recorded yet.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {weekly_ppc_trend.map((w) => (
              <div key={w.plan_id} className="scorecard-chart-row" style={{ display: "grid", gridTemplateColumns: "180px 1fr 100px", gap: "16px", alignItems: "center" }}>
                <div style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--muted)" }}>
                  Week of {w.plan_week_start}
                  <div style={{ fontSize: "0.7rem", color: "#9CA3AF", fontWeight: 400 }}>
                    {w.completed}/{w.net_commitments} commitments
                  </div>
                </div>

                {/* Dual Progress Bars */}
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <div style={{ width: "100%", height: "12px", backgroundColor: "#E5E7EB", borderRadius: "9999px", overflow: "hidden" }}>
                    <div
                      style={{
                        height: "100%",
                        width: `${w.ppc ?? 0}%`,
                        backgroundColor: (w.ppc ?? 0) >= 80 ? "#10B981" : (w.ppc ?? 0) >= 60 ? "#F59E0B" : "#EF4444",
                        borderRadius: "9999px",
                        
                      }}
                    />
                  </div>
                  <div style={{ width: "100%", height: "6px", backgroundColor: "#E5E7EB", borderRadius: "9999px", overflow: "hidden" }}>
                    <div
                      style={{
                        height: "100%",
                        width: `${w.on_time_rate ?? 0}%`,
                        backgroundColor: "#3B82F6",
                        borderRadius: "9999px",
                      }}
                    />
                  </div>
                </div>

                <div style={{ textAlign: "right", fontSize: "0.875rem" }}>
                  <span style={{ fontWeight: 700, color: "var(--text)" }}>{w.ppc !== null ? `${w.ppc}%` : "—"}</span>
                  <span style={{ fontSize: "0.75rem", color: "var(--muted)", marginLeft: "6px" }}>
                    ({w.on_time_rate !== null ? `${w.on_time_rate}%` : "—"})
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Subcontractor Reliability Scorecard Table */}
      <div style={{ backgroundColor: "var(--panel)", borderRadius: "8px", border: "1px solid var(--border-subtle)", overflow: "hidden" }}>
        <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border-subtle)" }}>
          <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 600 }}>Trade Subcontractor Reliability Scorecard</h3>
          <p style={{ margin: "2px 0 0 0", fontSize: "0.8rem", color: "var(--muted)" }}>
            Performance ranking by commitment delivery rate and dominant root-cause factor.
          </p>
        </div>

        {subcontractor_reliability.length === 0 ? (
          <div style={{ padding: "24px", textAlign: "center", color: "var(--muted)" }}>
            No trade commitments recorded.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem" }}>
              <thead>
                <tr style={{ backgroundColor: "var(--panel-hover)", borderBottom: "1px solid var(--border-subtle)", textAlign: "left" }}>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Trade Subcontractor</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Commitments</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>PPC %</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>On-Time Rate %</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Primary Delay Factor</th>
                </tr>
              </thead>
              <tbody>
                {subcontractor_reliability.map((trade) => {
                  return (
                    <tr key={trade.trade_id} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                      <td style={{ padding: "12px 16px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <span
                            style={{
                              width: "10px",
                              height: "10px",
                              borderRadius: "50%",
                              backgroundColor: trade.color || "#3B82F6",
                            }}
                          />
                          <span style={{ fontWeight: 600, color: "var(--text)" }}>{trade.trade_name}</span>
                          {trade.trade_code && (
                            <span style={{ fontSize: "0.75rem", color: "var(--muted)" }}>({trade.trade_code})</span>
                          )}
                        </div>
                      </td>

                      <td style={{ padding: "12px 16px", color: "var(--muted)" }}>
                        <strong>{trade.completed_commitments}</strong> completed / {trade.active_commitments} active
                        {trade.delayed_commitments > 0 && (
                          <span style={{ color: "#DC2626", fontSize: "0.75rem", marginLeft: "6px" }}>
                            ({trade.delayed_commitments} delayed)
                          </span>
                        )}
                      </td>

                      <td style={{ padding: "12px 16px", minWidth: "140px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <div style={{ flex: 1, height: "8px", backgroundColor: "#E5E7EB", borderRadius: "9999px", overflow: "hidden" }}>
                            <div
                              style={{
                                height: "100%",
                                width: `${trade.ppc ?? 0}%`,
                                backgroundColor: (trade.ppc ?? 0) >= 80 ? "#10B981" : (trade.ppc ?? 0) >= 60 ? "#F59E0B" : "#EF4444",
                                borderRadius: "9999px",
                              }}
                            />
                          </div>
                          <span style={{ fontWeight: 700, fontSize: "0.8rem", minWidth: "40px" }}>
                            {trade.ppc !== null ? `${trade.ppc}%` : "—"}
                          </span>
                        </div>
                      </td>

                      <td style={{ padding: "12px 16px", minWidth: "140px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <div style={{ flex: 1, height: "8px", backgroundColor: "#E5E7EB", borderRadius: "9999px", overflow: "hidden" }}>
                            <div
                              style={{
                                height: "100%",
                                width: `${trade.on_time_rate ?? 0}%`,
                                backgroundColor: "#3B82F6",
                                borderRadius: "9999px",
                              }}
                            />
                          </div>
                          <span style={{ fontWeight: 700, fontSize: "0.8rem", minWidth: "40px" }}>
                            {trade.on_time_rate !== null ? `${trade.on_time_rate}%` : "—"}
                          </span>
                        </div>
                      </td>

                      <td style={{ padding: "12px 16px" }}>
                        {trade.dominant_variance_category ? (
                          <span
                            style={{
                              display: "inline-block",
                              padding: "2px 8px",
                              borderRadius: "4px",
                              fontSize: "0.75rem",
                              fontWeight: 600,
                              backgroundColor: "#FEF2F2",
                              color: "#B91C1C",
                              border: "1px solid #FCA5A5",
                            }}
                          >
                            {CATEGORY_NAMES[trade.dominant_variance_category] || trade.dominant_variance_category}
                          </span>
                        ) : (
                          <span style={{ color: "#059669", fontSize: "0.75rem", fontWeight: 600 }}>
                            ✓ No recorded variances
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Root-Cause Variance Pareto Distribution */}
      <div style={{ backgroundColor: "var(--panel)", padding: "20px", borderRadius: "8px", border: "1px solid var(--border-subtle)" }}>
        <h3 style={{ margin: "0 0 4px 0", fontSize: "1.1rem", fontWeight: 600 }}>Root-Cause Variance Pareto Distribution</h3>
        <p style={{ margin: "0 0 16px 0", fontSize: "0.8rem", color: "var(--muted)" }}>
          Pareto 80/20 analysis ranking root-cause failure categories to target site process improvements.
        </p>

        {variance_pareto.length === 0 ? (
          <div style={{ padding: "24px", textAlign: "center", color: "#059669", fontWeight: 600 }}>
            ✓ Zero variances recorded across all completed weekly cycles.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {variance_pareto.map((item) => (
              <div key={item.category} className="scorecard-chart-row" style={{ display: "grid", gridTemplateColumns: "220px 1fr 140px", gap: "16px", alignItems: "center" }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: "0.85rem", color: "var(--text)" }}>
                    {CATEGORY_NAMES[item.category] || item.category}
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
                    {item.count} event{item.count > 1 ? "s" : ""} ({item.percentage}%)
                  </div>
                </div>

                {/* Pareto Frequency Bar */}
                <div style={{ width: "100%", height: "14px", backgroundColor: "#E5E7EB", borderRadius: "9999px", overflow: "hidden" }}>
                  <div
                    style={{
                      height: "100%",
                      width: `${item.percentage}%`,
                      backgroundColor: "#DC2626",
                      borderRadius: "9999px",
                    }}
                  />
                </div>

                <div style={{ textAlign: "right", fontSize: "0.8rem", color: "var(--muted)" }}>
                  Cumulative: <strong>{item.cumulative_percentage}%</strong>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
