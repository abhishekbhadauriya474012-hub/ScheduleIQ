import { ForecastAnalyticsData } from "../../api";

export function ForecastCard({ forecast }: { forecast: ForecastAnalyticsData }) {
  const isDelayed = forecast.completion_variance_days !== null && forecast.completion_variance_days > 0;
  const isEarly = forecast.completion_variance_days !== null && forecast.completion_variance_days < 0;

  const confidenceColors: Record<string, { bg: string; text: string }> = {
    high: { bg: "#dcfce7", text: "#15803d" },
    medium: { bg: "#fef3c7", text: "#b45309" },
    low: { bg: "#ffedd5", text: "#c2410c" },
    uncalibrated: { bg: "#fee2e2", text: "#b91c1c" },
  };

  const velocityColors: Record<string, { bg: string; text: string }> = {
    ahead: { bg: "#dcfce7", text: "#15803d" },
    on_pace: { bg: "#e0f2fe", text: "#0369a1" },
    behind: { bg: "#fee2e2", text: "#b91c1c" },
    insufficient_data: { bg: "#f1f5f9", text: "#475569" },
  };

  const finishTitle =
    forecast.project_completion_source === "cpm_calculated" ||
    (forecast.project_completion_source as string) === "cpm_calculated_finish"
      ? "Projected Finish (CPM)"
      : forecast.project_completion_source === "latest_activity_finish"
      ? "Projected Finish (Latest Task)"
      : forecast.project_completion_source === "project_header" ||
        (forecast.project_completion_source as string) === "project_header_finish"
      ? "Projected Finish (Schedule Header)"
      : "Projected Finish";

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="forecast-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Completion Forecasting &amp; Velocity</h3>
            <span
              style={{
                fontSize: "0.75rem",
                padding: "2px 8px",
                borderRadius: "12px",
                fontWeight: 600,
                backgroundColor: confidenceColors[forecast.confidence_rating]?.bg ?? "#e2e8f0",
                color: confidenceColors[forecast.confidence_rating]?.text ?? "#475569",
              }}
            >
              CONFIDENCE: {forecast.confidence_rating.toUpperCase()}
            </span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            {forecast.source_note}
          </p>
        </div>

        {/* Forecast Completion Variance Badge */}
        {forecast.completion_variance_days !== null && (
          <div
            style={{
              padding: "8px 14px",
              background: isDelayed ? "#fef2f2" : isEarly ? "#f0fdf4" : "#f8fafc",
              border: `1px solid ${isDelayed ? "#fecaca" : isEarly ? "#bbf7d0" : "var(--border)"}`,
              borderRadius: "8px",
              textAlign: "center",
            }}
          >
            <div className="muted small" style={{ fontWeight: 600 }}>SCHEDULE VARIANCE</div>
            <div
              style={{
                fontSize: "1.5rem",
                fontWeight: 800,
                color: isDelayed ? "#b91c1c" : isEarly ? "#15803d" : "#475569",
                lineHeight: 1.1,
              }}
            >
              {forecast.completion_variance_days > 0 ? `+${forecast.completion_variance_days}d` : `${forecast.completion_variance_days}d`}
            </div>
            <div style={{ fontSize: "0.7rem", color: isDelayed ? "#b91c1c" : isEarly ? "#15803d" : "var(--muted)", marginTop: "2px" }}>
              {isDelayed ? "Past baseline" : isEarly ? "Ahead of target" : "On schedule"}
            </div>
          </div>
        )}
      </div>

      {/* Date Comparisons Grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
        <div style={{ padding: "10px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div className="muted small">Baseline Completion</div>
          <div style={{ fontSize: "1.1rem", fontWeight: 700, marginTop: "2px" }}>
            {forecast.baseline_completion_date ? forecast.baseline_completion_date.split("T")[0] : "Not Set"}
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "2px" }}>Approved target date</div>
        </div>

        <div style={{ padding: "10px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div className="muted small">{finishTitle}</div>
          <div style={{ fontSize: "1.1rem", fontWeight: 700, marginTop: "2px", color: isDelayed ? "#b91c1c" : "inherit" }}>
            {forecast.current_projected_completion_date
              ? forecast.current_projected_completion_date.split("T")[0]
              : forecast.latest_activity_finish_date
              ? `${forecast.latest_activity_finish_date.split("T")[0]}*`
              : "Not Set"}
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "2px" }}>
            {forecast.project_completion_source.replace(/_/g, " ")}
          </div>
        </div>

        <div style={{ padding: "10px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div className="muted small">Progress Velocity</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "2px" }}>
            <span style={{ fontSize: "1.1rem", fontWeight: 700 }}>
              {forecast.velocity_ratio !== null ? `${forecast.velocity_ratio}x` : "—"}
            </span>
            <span
              style={{
                fontSize: "0.7rem",
                padding: "2px 6px",
                borderRadius: "4px",
                fontWeight: 600,
                backgroundColor: velocityColors[forecast.velocity_status]?.bg,
                color: velocityColors[forecast.velocity_status]?.text,
              }}
            >
              {forecast.velocity_status.replace("_", " ").toUpperCase()}
            </span>
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "2px" }}>Actual vs expected pace</div>
        </div>

        <div style={{ padding: "10px", background: "#f8fafc", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div className="muted small">Velocity-Adjusted Finish</div>
          <div style={{ fontSize: "1.1rem", fontWeight: 700, marginTop: "2px", color: "#1d4ed8" }}>
            {forecast.run_rate_forecast_finish ? forecast.run_rate_forecast_finish.split("T")[0] : "—"}
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "2px" }}>
            {forecast.forecast_slippage_days !== null
              ? forecast.forecast_slippage_days > 0
                ? `Run-rate slip +${forecast.forecast_slippage_days}d`
                : "Pacing to finish early"
              : "Trend projection"}
          </div>
        </div>
      </div>

      {/* Explanatory callout */}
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
        <span style={{ fontSize: "1rem", lineHeight: 1 }}>📐</span>
        <div>
          <strong style={{ color: "var(--text)" }}>Forecasting Methodology &amp; Provenance: </strong>
          {forecast.confidence_explanation}
        </div>
      </div>
    </div>
  );
}
