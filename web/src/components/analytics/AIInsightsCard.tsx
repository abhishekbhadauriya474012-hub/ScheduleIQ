import { AIInsightsData, AIInsightAction } from "../../api";

export function AIInsightsCard({
  insights,
  onGenerate,
  generating,
}: {
  insights?: AIInsightsData;
  onGenerate: () => void;
  generating: boolean;
}) {
  const priorityColors: Record<string, { bg: string; text: string }> = {
    high: { bg: "#fee2e2", text: "#b91c1c" },
    medium: { bg: "#fef3c7", text: "#b45309" },
    low: { bg: "#e0f2fe", text: "#0369a1" },
  };

  const isGemini = insights?.source === "gemini_service";

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="ai-insights-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Executive AI Briefing &amp; Recommendations</h3>
            {insights && (
              <span
                style={{
                  fontSize: "0.75rem",
                  padding: "2px 8px",
                  borderRadius: "12px",
                  fontWeight: 600,
                  backgroundColor: isGemini ? "#ede9fe" : "#f1f5f9",
                  color: isGemini ? "#6d28d9" : "#475569",
                }}
              >
                {isGemini ? "AI SYNTHESIZED (GEMINI)" : "DETERMINISTIC ANALYTICS"}
              </span>
            )}
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Automated qualitative synthesis strictly grounded in verified deterministic schedule metrics.
          </p>
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          disabled={generating}
          onClick={onGenerate}
          style={{ display: "flex", alignItems: "center", gap: "6px" }}
        >
          {generating ? "Analyzing Schedule…" : insights ? "Refresh AI Insights ↺" : "Generate AI Briefing ✨"}
        </button>
      </div>

      {!insights && !generating && (
        <div
          style={{
            padding: "24px",
            borderRadius: "8px",
            backgroundColor: "#f8fafc",
            border: "1px dashed var(--border)",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "1.1rem", fontWeight: 600, marginBottom: "6px" }}>
            Ready to Generate Executive Briefing
          </div>
          <p className="muted small" style={{ maxWidth: "560px", margin: "0 auto 16px" }}>
            ScheduleIQ will evaluate the calculated health score, critical float distribution, velocity trends, and delay drivers
            to generate an executive briefing and prioritized recovery actions.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onGenerate}
          >
            Generate Executive Briefing ✨
          </button>
        </div>
      )}

      {generating && (
        <div style={{ padding: "32px", textAlign: "center" }}>
          <div className="loading" style={{ justifyContent: "center", marginBottom: "8px" }}>
            Analyzing schedule data…
          </div>
          <p className="muted small">Grounding narrative in verified CPM calculations and health metrics.</p>
        </div>
      )}

      {insights && !generating && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {/* Executive Briefing Prose */}
          <div
            style={{
              padding: "16px",
              borderRadius: "8px",
              backgroundColor: "#f8fafc",
              border: "1px solid var(--border)",
              lineHeight: 1.6,
              fontSize: "0.95rem",
              color: "var(--text)",
            }}
          >
            <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", marginBottom: "8px" }}>
              Executive Summary
            </div>
            {insights.executive_briefing}
          </div>

          {/* Key Risks Callout */}
          {insights.key_risks && insights.key_risks.length > 0 && (
            <div
              style={{
                padding: "14px 16px",
                borderRadius: "8px",
                backgroundColor: "#fffbeb",
                border: "1px solid #fde68a",
              }}
            >
              <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#92400e", marginBottom: "6px" }}>
                Identified Schedule Risks
              </div>
              <ul style={{ margin: 0, paddingLeft: "20px", display: "flex", flexDirection: "column", gap: "4px" }}>
                {insights.key_risks.map((risk, idx) => (
                  <li key={idx} style={{ fontSize: "0.85rem", color: "#78350f" }}>
                    {risk}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Recommended Actions Grid */}
          {insights.recommended_actions && insights.recommended_actions.length > 0 && (
            <div>
              <div style={{ fontSize: "0.85rem", fontWeight: 700, marginBottom: "8px", color: "var(--muted)" }}>
                RECOMMENDED RECOVERY ACTIONS
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "10px" }}>
                {insights.recommended_actions.map((act: AIInsightAction, idx: number) => {
                  const pTheme = priorityColors[act.priority] ?? priorityColors.medium;
                  return (
                    <div
                      key={idx}
                      style={{
                        padding: "12px 14px",
                        borderRadius: "6px",
                        border: "1px solid var(--border)",
                        backgroundColor: "var(--panel)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "6px",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                        <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>{act.title}</div>
                        <span
                          style={{
                            fontSize: "0.7rem",
                            padding: "2px 6px",
                            borderRadius: "4px",
                            fontWeight: 700,
                            textTransform: "uppercase",
                            backgroundColor: pTheme.bg,
                            color: pTheme.text,
                          }}
                        >
                          {act.priority}
                        </span>
                      </div>
                      <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--muted)", lineHeight: 1.4 }}>
                        {act.description}
                      </p>
                      {act.related_activity_codes && act.related_activity_codes.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
                          {act.related_activity_codes.map((c) => (
                            <span
                              key={c}
                              style={{
                                fontFamily: "monospace",
                                fontSize: "0.72rem",
                                background: "#f1f5f9",
                                padding: "1px 5px",
                                borderRadius: "3px",
                              }}
                            >
                              {c}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Disclaimer Footer */}
          <div
            style={{
              padding: "10px 14px",
              borderRadius: "6px",
              backgroundColor: "#f8fafc",
              border: "1px dashed var(--border)",
              fontSize: "0.75rem",
              color: "var(--muted)",
              display: "flex",
              gap: "8px",
              alignItems: "center",
            }}
          >
            <span>🛡️</span>
            <div>{insights.disclaimer}</div>
          </div>
        </div>
      )}
    </div>
  );
}
