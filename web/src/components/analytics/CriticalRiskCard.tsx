import { CriticalRiskData, FloatBucket, HighestImpactCriticalActivity } from "../../api";

export function CriticalRiskCard({ risk }: { risk: CriticalRiskData }) {
  const isCpmSource = risk.criticality_source === "internal_cpm";
  const isPrimaveraSource = risk.criticality_source === "primavera_source";

  const bucketColors: Record<string, { bar: string; text: string; bg: string }> = {
    critical: { bar: "#ef4444", text: "#b91c1c", bg: "#fee2e2" },
    warning: { bar: "#f59e0b", text: "#b45309", bg: "#fef3c7" },
    caution: { bar: "#38bdf8", text: "#0284c7", bg: "#e0f2fe" },
    safe: { bar: "#10b981", text: "#047857", bg: "#d1fae5" },
  };

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="critical-risk-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Critical &amp; Near-Critical Risk</h3>
            <span
              style={{
                fontSize: "0.75rem",
                padding: "2px 8px",
                borderRadius: "12px",
                fontWeight: 600,
                backgroundColor: isCpmSource ? "#dbeafe" : isPrimaveraSource ? "#fef3c7" : "#e2e8f0",
                color: isCpmSource ? "#1e40af" : isPrimaveraSource ? "#92400e" : "#475569",
              }}
              title={risk.criticality_source_note}
            >
              SOURCE: {risk.criticality_source.replace("_", " ").toUpperCase()}
            </span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            {risk.criticality_source_note}
          </p>
        </div>

        {/* Float Risk Stat Badges */}
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <div style={{ padding: "6px 12px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "6px" }}>
            <div style={{ fontSize: "0.75rem", color: "#b91c1c", fontWeight: 700 }}>CRITICAL (0h)</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#991b1b" }}>
              {risk.critical_activities_count}{" "}
              <span style={{ fontSize: "0.8rem", fontWeight: 500 }}>({risk.critical_activities_pct}%)</span>
            </div>
          </div>

          <div style={{ padding: "6px 12px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "6px" }}>
            <div style={{ fontSize: "0.75rem", color: "#b45309", fontWeight: 700 }}>NEAR-CRITICAL (&le;80h)</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#92400e" }}>
              {risk.near_critical_activities_count}{" "}
              <span style={{ fontSize: "0.8rem", fontWeight: 500 }}>({risk.near_critical_activities_pct}%)</span>
            </div>
          </div>

          {risk.negative_float_count > 0 && (
            <div style={{ padding: "6px 12px", background: "#fee2e2", border: "1px solid #f87171", borderRadius: "6px" }}>
              <div style={{ fontSize: "0.75rem", color: "#991b1b", fontWeight: 700 }}>NEGATIVE FLOAT</div>
              <div style={{ fontSize: "1.2rem", fontWeight: 800, color: "#7f1d1d" }}>
                {risk.negative_float_count}{" "}
                <span style={{ fontSize: "0.8rem", fontWeight: 500 }}>({risk.negative_float_pct}%)</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Float Buckets Bar & Breakdown */}
      <div>
        <div style={{ fontSize: "0.85rem", fontWeight: 700, marginBottom: "8px", color: "var(--muted)" }}>
          FLOAT DISTRIBUTION PROFILE
        </div>

        {/* Stacked bar visualization */}
        <div
          style={{
            height: "16px",
            width: "100%",
            borderRadius: "4px",
            overflow: "hidden",
            display: "flex",
            backgroundColor: "#e2e8f0",
            marginBottom: "12px",
          }}
        >
          {risk.float_buckets.map((b: FloatBucket) => {
            const theme = bucketColors[b.severity] ?? { bar: "#94a3b8" };
            if (b.percentage <= 0) return null;
            return (
              <div
                key={b.label}
                style={{
                  width: `${b.percentage}%`,
                  backgroundColor: theme.bar,
                  height: "100%",
                }}
                title={`${b.label}: ${b.count} activities (${b.percentage}%)`}
              />
            );
          })}
        </div>

        {/* Bucket grid breakdown */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "8px" }}>
          {risk.float_buckets.map((b: FloatBucket) => {
            const theme = bucketColors[b.severity] ?? { text: "#334155", bg: "#f1f5f9" };
            return (
              <div
                key={b.label}
                style={{
                  padding: "8px",
                  borderRadius: "6px",
                  backgroundColor: theme.bg,
                  display: "flex",
                  flexDirection: "column",
                  gap: "2px",
                }}
              >
                <div style={{ fontSize: "0.75rem", fontWeight: 700, color: theme.text }}>{b.label}</div>
                <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>{b.range_hours}</div>
                <div style={{ fontSize: "1rem", fontWeight: 700, color: theme.text, marginTop: "2px" }}>
                  {b.count} <span style={{ fontSize: "0.75rem", fontWeight: 500 }}>({b.percentage}%)</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Highest-Impact Critical Activities */}
      {risk.highest_impact_critical_activities && risk.highest_impact_critical_activities.length > 0 && (
        <div style={{ marginTop: "4px" }}>
          <div style={{ fontSize: "0.85rem", fontWeight: 700, marginBottom: "8px", color: "var(--muted)" }}>
            TOP CRITICAL BOTTLENECKS (RANKED BY DOWNSTREAM IMPACT)
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
              <thead>
                <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "left", color: "var(--muted)" }}>
                  <th style={{ padding: "6px 8px" }}>Activity ID</th>
                  <th style={{ padding: "6px 8px" }}>Activity Name</th>
                  <th style={{ padding: "6px 8px", textAlign: "right" }}>Total Float</th>
                  <th style={{ padding: "6px 8px", textAlign: "right" }}>Predecessors</th>
                  <th style={{ padding: "6px 8px", textAlign: "right" }}>Impacted Successors</th>
                </tr>
              </thead>
              <tbody>
                {risk.highest_impact_critical_activities.map((a: HighestImpactCriticalActivity) => (
                  <tr key={a.activity_id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={{ padding: "6px 8px", fontFamily: "monospace", fontWeight: 700, color: "#b91c1c" }}>
                      {a.code || a.activity_id}
                    </td>
                    <td style={{ padding: "6px 8px" }}>{a.name}</td>
                    <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "monospace" }}>
                      {a.total_float_hours !== null ? `${a.total_float_hours}h` : "—"}
                    </td>
                    <td style={{ padding: "6px 8px", textAlign: "right" }}>{a.direct_predecessors_count}</td>
                    <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700, color: "#b91c1c" }}>
                      {a.impacted_successors_count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
