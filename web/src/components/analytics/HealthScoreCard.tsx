import { CSSProperties, useState } from "react";
import { ScheduleHealthData, AnalyticsDataQuality, HealthIndicatorResult, HealthSeverity } from "../../api";

export function HealthScoreCard({
  health,
  dataQuality,
}: {
  health: ScheduleHealthData;
  dataQuality: AnalyticsDataQuality;
}) {
  const [filter, setFilter] = useState<"all" | "critical" | "warning" | "pass" | "info">("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const criticalCount = health.indicators.filter((ind) => ind.severity === "critical").length;
  const warningCount = health.indicators.filter((ind) => ind.severity === "warning").length;
  const passCount = health.indicators.filter((ind) => ind.severity === "pass").length;
  const infoCount = health.indicators.filter((ind) => ind.severity === "info").length;

  const filteredIndicators = health.indicators.filter((ind) => {
    if (filter === "all") return true;
    return ind.severity === filter;
  });

  const gradeColors: Record<string, { bg: string; text: string; border: string }> = {
    A: { bg: "#dcfce7", text: "#15803d", border: "#86efac" },
    B: { bg: "#e0f2fe", text: "#0369a1", border: "#7dd3fc" },
    C: { bg: "#fef3c7", text: "#b45309", border: "#fde68a" },
    D: { bg: "#ffedd5", text: "#c2410c", border: "#fed7aa" },
    F: { bg: "#fee2e2", text: "#b91c1c", border: "#fca5a5" },
  };

  const statusColors: Record<string, { bg: string; text: string }> = {
    "Excellent": { bg: "#dcfce7", text: "#15803d" },
    "Good": { bg: "#e0f2fe", text: "#0369a1" },
    "Fair": { bg: "#fef3c7", text: "#b45309" },
    "Poor": { bg: "#ffedd5", text: "#c2410c" },
    "Critical Risk": { bg: "#fee2e2", text: "#b91c1c" },
  };

  const severityThemes: Record<HealthSeverity, { bg: string; text: string; label: string }> = {
    pass: { bg: "#dcfce7", text: "#15803d", label: "PASS" },
    warning: { bg: "#fef3c7", text: "#b45309", label: "WARN" },
    critical: { bg: "#fee2e2", text: "#b91c1c", label: "CRITICAL" },
    info: { bg: "#e0f2fe", text: "#0369a1", label: "INFO" },
  };

  const scoreTheme =
    health.overall_score >= 90
      ? gradeColors.A
      : health.overall_score >= 80
      ? gradeColors.B
      : health.overall_score >= 70
      ? gradeColors.C
      : health.overall_score >= 60
      ? gradeColors.D
      : gradeColors.F;

  const currentStatusTheme = statusColors[health.status_label] ?? { bg: "#e2e8f0", text: "#475569" };

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="health-score-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Schedule health</h3>
            <span
              style={{
                fontSize: "0.75rem",
                padding: "2px 8px",
                borderRadius: "12px",
                fontWeight: 600,
                textTransform: "uppercase",
                backgroundColor: currentStatusTheme.bg,
                color: currentStatusTheme.text,
              }}
            >
              {health.status_label || "UNSPECIFIED"}
            </span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            DCMA 14-Point inspired weighted structural integrity assessment across 10 deterministic indicators.
          </p>
        </div>

        <div className="health-score" style={{ "--score": Math.max(0, Math.min(100, health.overall_score)), "--score-color": scoreTheme.text } as CSSProperties}
          aria-label={`Schedule health ${health.overall_score} out of 100, grade ${health.grade}`}>
          <div><strong>{health.overall_score}</strong><span>GRADE {health.grade} · /100</span></div>
        </div>
      </div>

      {/* Metric Breakdown Stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "10px" }}>
        <div style={{ padding: "8px 12px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div className="muted small">Passed</div>
          <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "#15803d" }}>
            {health.passed_indicators} <span style={{ fontSize: "0.8rem", fontWeight: 500 }}>/ {health.total_indicators || health.indicators.length}</span>
          </div>
        </div>
        <div style={{ padding: "8px 12px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div className="muted small">Warnings</div>
          <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "#b45309" }}>
            {warningCount}
          </div>
        </div>
        <div style={{ padding: "8px 12px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div className="muted small">Critical Deficiencies</div>
          <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "#b91c1c" }}>
            {criticalCount}
          </div>
        </div>
        {infoCount > 0 && (
          <div style={{ padding: "8px 12px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
            <div className="muted small">Informational</div>
            <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "#0369a1" }}>
              {infoCount}
            </div>
          </div>
        )}
        <div style={{ padding: "8px 12px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div className="muted small">Completeness</div>
          <div style={{ fontSize: "1.2rem", fontWeight: 700, color: "#0369a1" }}>
            {dataQuality.completeness_score}%
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div style={{ display: "flex", gap: "8px", borderBottom: "1px solid var(--border)", paddingBottom: "8px", flexWrap: "wrap" }}>
        <button
          type="button"
          className={`btn ${filter === "all" ? "btn-primary" : "btn-secondary"}`}
          style={{ padding: "4px 10px", fontSize: "0.85rem" }}
          onClick={() => setFilter("all")}
        >
          All Indicators ({health.indicators.length})
        </button>
        <button
          type="button"
          className={`btn ${filter === "critical" ? "btn-primary" : "btn-secondary"}`}
          style={{ padding: "4px 10px", fontSize: "0.85rem", color: filter === "critical" ? "#fff" : "#b91c1c" }}
          onClick={() => setFilter("critical")}
        >
          Critical ({criticalCount})
        </button>
        <button
          type="button"
          className={`btn ${filter === "warning" ? "btn-primary" : "btn-secondary"}`}
          style={{ padding: "4px 10px", fontSize: "0.85rem", color: filter === "warning" ? "#fff" : "#b45309" }}
          onClick={() => setFilter("warning")}
        >
          Warnings ({warningCount})
        </button>
        <button
          type="button"
          className={`btn ${filter === "pass" ? "btn-primary" : "btn-secondary"}`}
          style={{ padding: "4px 10px", fontSize: "0.85rem", color: filter === "pass" ? "#fff" : "#15803d" }}
          onClick={() => setFilter("pass")}
        >
          Passed ({passCount})
        </button>
        {infoCount > 0 && (
          <button
            type="button"
            className={`btn ${filter === "info" ? "btn-primary" : "btn-secondary"}`}
            style={{ padding: "4px 10px", fontSize: "0.85rem", color: filter === "info" ? "#fff" : "#0369a1" }}
            onClick={() => setFilter("info")}
          >
            Info ({infoCount})
          </button>
        )}
      </div>

      {/* Indicators Checklist */}
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        {filteredIndicators.map((ind: HealthIndicatorResult) => {
          const isExpanded = expandedId === ind.id;
          const theme = severityThemes[ind.severity] ?? severityThemes.info;

          const violatingCodes = ind.violating_activity_codes && ind.violating_activity_codes.length > 0
            ? ind.violating_activity_codes
            : ind.violating_activity_ids;

          return (
            <div
              key={ind.id}
              style={{
                border: "1px solid var(--border)",
                borderRadius: "6px",
                padding: "10px 14px",
                backgroundColor: isExpanded ? "#f8fafc" : "var(--panel)",
                cursor: "pointer",
                transition: "background-color 0.15s ease",
              }}
            >
              <button type="button" className="health-indicator-toggle"
                aria-expanded={isExpanded} aria-controls={`health-detail-${ind.id}`}
                onClick={() => setExpandedId(isExpanded ? null : ind.id)}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span
                    style={{
                      padding: "2px 8px",
                      borderRadius: "4px",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      backgroundColor: theme.bg,
                      color: theme.text,
                    }}
                  >
                    {theme.label}
                  </span>
                  <span style={{ fontWeight: 600, fontSize: "0.95rem" }}>{ind.name}</span>
                  {ind.status && (
                    <span
                      style={{
                        padding: "1px 6px",
                        borderRadius: "4px",
                        fontSize: "0.7rem",
                        fontWeight: 700,
                        backgroundColor: "#f1f5f9",
                        color: "#475569",
                        border: "1px solid #cbd5e1",
                      }}
                    >
                      {ind.status}
                    </span>
                  )}
                  <span style={{ fontSize: "0.75rem", color: "var(--muted)", background: "#e2e8f0", padding: "1px 6px", borderRadius: "4px" }}>
                    {ind.category} · wt {ind.weight}%
                  </span>
                </span>

                <span style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                  <span style={{ fontSize: "0.9rem", fontWeight: 600 }}>
                    {ind.severity === "info" && ind.status === "NOT VERIFIABLE"
                      ? "Not Verifiable"
                      : `${ind.defect_count} / ${ind.applicable_count} (${ind.defect_ratio_pct}%)`}
                  </span>
                  <span style={{ fontSize: "0.85rem", color: "var(--muted)" }}>{isExpanded ? "▲" : "▼"}</span>
                </span>
              </button>

              {isExpanded && (
                <div id={`health-detail-${ind.id}`} style={{ marginTop: "12px", paddingTop: "10px", borderTop: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: "8px" }}>
                  <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--text)" }}>{ind.explanation}</p>
                  <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                    <strong>Threshold Rule:</strong> {ind.threshold_target}
                  </div>
                  <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                    <strong>Deficiency Count:</strong> {ind.defect_count} of {ind.applicable_count} activities ({ind.defect_ratio_pct}%)
                  </div>
                  <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                    <strong>Indicator Score:</strong> {ind.score !== null ? `${ind.score} / 100` : "Not Scored (Informational / Unverifiable)"}
                  </div>

                  {violatingCodes && violatingCodes.length > 0 && (
                    <div style={{ marginTop: "4px" }}>
                      <div style={{ fontSize: "0.75rem", fontWeight: 700, textTransform: "uppercase", color: "var(--muted)", marginBottom: "4px" }}>
                        Affected Activities ({violatingCodes.length} total, showing up to 12):
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                        {violatingCodes.slice(0, 12).map((code) => (
                          <span
                            key={code}
                            style={{
                              fontFamily: "monospace",
                              fontSize: "0.75rem",
                              background: "#e2e8f0",
                              padding: "2px 6px",
                              borderRadius: "4px",
                            }}
                          >
                            {code}
                          </span>
                        ))}
                        {violatingCodes.length > 12 && (
                          <span style={{ fontSize: "0.75rem", color: "var(--muted)", alignSelf: "center" }}>
                            +{violatingCodes.length - 12} more
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
