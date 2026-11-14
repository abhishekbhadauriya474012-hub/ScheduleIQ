import { MetricCard } from "../MetricCard";
import { useCallback, useEffect, useState } from "react";
import {
  Upload,
  Baseline,
  ExecutiveDashboardPayload,
  getExecutiveDashboard,
  generateAIInsights,
  listBaselines,
  ApiError,
} from "../../api";
import { HealthScoreCard } from "./HealthScoreCard";
import { CriticalRiskCard } from "./CriticalRiskCard";
import { ProgressCard } from "./ProgressCard";
import { DelayDriversCard } from "./DelayDriversCard";
import { ForecastCard } from "./ForecastCard";
import { AIInsightsCard } from "./AIInsightsCard";
import { SCurveChart } from "./SCurveChart";
import { ExportReportModal } from "../reporting/ExportReportModal";
import { WhatIfDrawer } from "../simulation/WhatIfDrawer";

export function ExecutiveDashboard({
  projectId,
  uploads,
}: {
  projectId: string;
  uploads: Upload[] | null;
}) {
  const parsedUploads = (uploads || []).filter((u) => u.status === "parsed");
  const latestParsed = parsedUploads[0];

  const [selectedUploadId, setSelectedUploadId] = useState<string>("");
  const [selectedBaselineId, setSelectedBaselineId] = useState<string>("");
  const [baselines, setBaselines] = useState<Baseline[]>([]);
  const [dashboard, setDashboard] = useState<ExecutiveDashboardPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [generatingAi, setGeneratingAi] = useState<boolean>(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [isWhatIfDrawerOpen, setIsWhatIfDrawerOpen] = useState<boolean>(false);

  // Set initial selected upload when uploads load
  useEffect(() => {
    if (!selectedUploadId && latestParsed) {
      setSelectedUploadId(latestParsed.id);
    }
  }, [selectedUploadId, latestParsed]);

  // Load available project baselines
  useEffect(() => {
    let active = true;
    listBaselines(projectId)
      .then((res) => {
        if (active) setBaselines(res);
      })
      .catch(() => {
        // non-fatal: user may not have any baselines yet
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  // Fetch dashboard payload
  const loadDashboard = useCallback(async () => {
    if (!latestParsed && !selectedUploadId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await getExecutiveDashboard(
        projectId,
        selectedUploadId || undefined,
        selectedBaselineId || undefined,
        false,
      );
      setDashboard(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load executive analytics.");
    } finally {
      setLoading(false);
    }
  }, [projectId, selectedUploadId, selectedBaselineId, latestParsed]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Trigger AI insights generation
  const handleGenerateAi = async () => {
    if (!dashboard) return;
    setGeneratingAi(true);
    try {
      const insights = await generateAIInsights(
        projectId,
        dashboard.upload_id,
        dashboard.baseline_id ?? undefined,
      );
      setDashboard((prev) => (prev ? { ...prev, ai_insights: insights } : null));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to generate AI insights.");
    } finally {
      setGeneratingAi(false);
    }
  };

  // If no parsed schedules exist yet
  if (!parsedUploads.length && !loading) {
    return (
      <section className="card" data-testid="dashboard-no-schedules">
        <h2 style={{ margin: "0 0 8px" }}>Executive Schedule Analytics</h2>
        <div
          style={{
            padding: "24px",
            border: "1px dashed var(--border)",
            borderRadius: "8px",
            backgroundColor: "#f8fafc",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "1.1rem", fontWeight: 600, marginBottom: "6px" }}>
            No Parsed Schedule Available
          </div>
          <p className="muted small" style={{ maxWidth: "560px", margin: "0 auto" }}>
            Upload a Primavera P6 (.xer) or Microsoft Project (.xml) schedule above. Once parsing is complete,
            ScheduleIQ will generate a comprehensive DCMA health audit, critical float risk distribution, duration-weighted progress, and completion forecast.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="stack analytics-workspace" style={{ gap: "20px" }} data-testid="executive-dashboard-root">
      {/* Top Header & Selectors Bar */}
      <div
        className="card analytics-toolbar"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "16px",
          padding: "16px 20px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <h2 style={{ margin: 0, fontSize: "1.3rem" }}>Executive analytics</h2>
            {dashboard && (
              <span
                style={{
                  fontSize: "0.8rem",
                  padding: "2px 8px",
                  borderRadius: "12px",
                  fontWeight: 700,
                  backgroundColor: "#eff6ff",
                  color: "#1d4ed8",
                }}
              >
                QUALITY: {dashboard.data_quality.completeness_score}%
              </span>
            )}
          </div>
          <p className="muted small" style={{ margin: "2px 0 0" }}>
            Real-time DCMA health audit, critical path float distribution, and deterministic delay forecasting.
          </p>
        </div>

        {/* Schedule & Baseline Pickers */}
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          {parsedUploads.length > 1 && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.85rem" }}>
              <label htmlFor="upload-select" className="muted">Schedule:</label>
              <select
                id="upload-select"
                value={selectedUploadId || latestParsed?.id}
                onChange={(e) => setSelectedUploadId(e.target.value)}
                style={{ padding: "6px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--panel)" }}
              >
                {parsedUploads.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.filename} ({new Date(u.created_at).toLocaleDateString()})
                  </option>
                ))}
              </select>
            </div>
          )}

          {baselines.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.85rem" }}>
              <label htmlFor="baseline-select" className="muted">Baseline:</label>
              <select
                id="baseline-select"
                value={selectedBaselineId}
                onChange={(e) => setSelectedBaselineId(e.target.value)}
                style={{ padding: "6px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--panel)" }}
              >
                <option value="">Auto / Active Baseline</option>
                {baselines.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} {b.status === "active" ? "(Active)" : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setIsExportModalOpen(true)}
            title="Download CSV audits and executive reports"
            style={{ padding: "6px 12px", fontSize: "0.85rem", display: "flex", alignItems: "center", gap: "6px" }}
          >
            <span>Export reports</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setIsWhatIfDrawerOpen(true)}
            title="Run schedule crash and delay recovery simulation"
            style={{ padding: "6px 12px", fontSize: "0.85rem", display: "flex", alignItems: "center", gap: "6px" }}
          >
            <span>What-if simulation</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void loadDashboard()}
            title="Refresh analytics metrics"
            style={{ padding: "6px 12px", fontSize: "0.85rem" }}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Error View */}
      {error && (
        <div className="state state-error">
          <p><strong>Analytics Error:</strong> {error}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void loadDashboard()} style={{ marginTop: "8px" }}>
            Retry Loading Analytics
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !dashboard && (
        <div className="card" style={{ padding: "32px", textAlign: "center" }}>
          <div className="loading" style={{ justifyContent: "center", marginBottom: "8px" }}>
            Calculating schedule analytics…
          </div>
          <p className="muted small">Evaluating DCMA health indicators, critical float paths, and progress velocity.</p>
        </div>
      )}

      {/* Analytics Dashboard Grid */}
      {dashboard && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div className="metric-grid">
            <MetricCard label="Schedule health" value={`${dashboard.health.overall_score}/100`} detail={`Grade ${dashboard.health.grade}`} />
            <MetricCard label="Critical activities" value={dashboard.risk.critical_activities_count.toLocaleString()} detail={`${dashboard.risk.critical_activities_pct}% of schedule`} tone="danger" />
            <MetricCard label="Completion" value={dashboard.progress.duration_weighted_progress_pct === null ? "—" : `${dashboard.progress.duration_weighted_progress_pct}%`} detail="Duration-weighted progress" tone="positive" />
            <MetricCard label="Overdue activities" value={dashboard.progress.overdue_activities_count.toLocaleString()} detail="At the schedule data date" tone="warning" />
          </div>
          {/* Phase 13.2: Schedule Health */}
          <HealthScoreCard health={dashboard.health} dataQuality={dashboard.data_quality} />

          {/* Phase 13.3 & 13.4 Two-Column Section */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: "20px" }}>
            {/* Phase 13.3: Critical & Near-Critical Risk */}
            <CriticalRiskCard risk={dashboard.risk} />

            {/* Phase 13.4: Progress & Performance */}
            <ProgressCard progress={dashboard.progress} />
          </div>

          {/* Phase 13.5: Delay Attribution & Forecasting Two-Column Section */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: "20px" }}>
            {/* Phase 13.5: Delay Attribution */}
            <DelayDriversCard delays={dashboard.delays} />

            {/* Phase 13.5: Forecasting */}
            <ForecastCard forecast={dashboard.forecast} />
          </div>

          {/* Phase 14.2: Multi-Period S-Curves */}
          <SCurveChart
            projectId={projectId}
            uploadId={selectedUploadId || latestParsed?.id}
            baselineId={selectedBaselineId || undefined}
          />

          {/* Phase 13.6: Executive AI Briefing & Recommendations */}
          <AIInsightsCard
            insights={dashboard.ai_insights}
            onGenerate={handleGenerateAi}
            generating={generatingAi}
          />

          {/* Phase 14.4: Export Reports Modal */}
          <ExportReportModal
            projectId={projectId}
            projectName={dashboard.project_name}
            uploadId={selectedUploadId || latestParsed?.id}
            baselineId={selectedBaselineId || undefined}
            isOpen={isExportModalOpen}
            onClose={() => setIsExportModalOpen(false)}
          />

          {/* Phase 14.3: What-If Simulator Drawer */}
          <WhatIfDrawer
            projectId={projectId}
            uploadId={selectedUploadId || latestParsed?.id}
            isOpen={isWhatIfDrawerOpen}
            onClose={() => setIsWhatIfDrawerOpen(false)}
          />
        </div>
      )}
    </section>
  );
}
