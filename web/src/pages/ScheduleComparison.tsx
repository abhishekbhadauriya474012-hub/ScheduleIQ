import { SectionTabs } from "../components/SectionTabs";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  Baseline,
  compareSchedules,
  getProject,
  listBaselines,
  Project,
  ScheduleComparisonPayload,
} from "../api";
import { useUploads } from "../hooks/useUploads";
import { ErrorView, Loading } from "../components/StateViews";
import { ComparisonKPIs } from "../components/ComparisonKPIs";
import { ActivityComparisonTable } from "../components/ActivityComparisonTable";
import { MilestoneSlippageTable } from "../components/MilestoneSlippageTable";
import { CriticalPathComparisonPanel } from "../components/CriticalPathComparisonPanel";
import { SaveBaselineModal } from "../components/SaveBaselineModal";

type TabMode = "overview" | "activities" | "milestones" | "critical_path";

export function ScheduleComparison() {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const [project, setProject] = useState<Project | null>(null);
  const [baselines, setBaselines] = useState<Baseline[]>([]);
  const { uploads, refresh: refreshUploads } = useUploads(projectId);

  const [selectedBaselineId, setSelectedBaselineId] = useState<string>(
    searchParams.get("baseline_id") || "",
  );
  const [selectedUploadId, setSelectedUploadId] = useState<string>(
    searchParams.get("current_upload_id") || "",
  );

  const [comparison, setComparison] = useState<ScheduleComparisonPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [initLoading, setInitLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<TabMode>("overview");
  const [modalOpen, setModalOpen] = useState(false);

  // Load project metadata and available baselines
  const loadInitialData = useCallback(async () => {
    if (!projectId) return;
    setInitLoading(true);
    setError("");
    try {
      const [proj, baseList] = await Promise.all([
        getProject(projectId),
        listBaselines(projectId),
      ]);
      setProject(proj);
      setBaselines(baseList);

      // Auto-select baseline if none set and list is non-empty
      const bId = searchParams.get("baseline_id") || (baseList[0]?.id ?? "");
      setSelectedBaselineId(bId);
    } catch (err: any) {
      setError(err?.message || "Failed to load project baselines.");
    } finally {
      setInitLoading(false);
    }
  }, [projectId, searchParams]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  // When uploads load, auto-select current schedule if none selected
  useEffect(() => {
    if (uploads && uploads.length > 0 && !selectedUploadId) {
      const parsed = uploads.filter((u) => u.status === "parsed");
      const paramUpload = searchParams.get("current_upload_id");
      if (paramUpload && parsed.some((u) => u.id === paramUpload)) {
        setSelectedUploadId(paramUpload);
      } else if (parsed.length > 0) {
        // default to latest parsed upload
        setSelectedUploadId(parsed[0].id);
      }
    }
  }, [uploads, selectedUploadId, searchParams]);

  // Fetch comparison results
  const runComparison = useCallback(
    async (bId: string, uId: string) => {
      if (!projectId || !bId || !uId) return;
      setLoading(true);
      setError("");
      try {
        const payload = await compareSchedules(projectId, bId, uId);
        setComparison(payload);
        setSearchParams({ baseline_id: bId, current_upload_id: uId });
      } catch (err: any) {
        setError(err?.message || "Failed to compare schedules.");
        setComparison(null);
      } finally {
        setLoading(false);
      }
    },
    [projectId, setSearchParams],
  );

  // Automatically trigger comparison when both IDs are set
  useEffect(() => {
    if (selectedBaselineId && selectedUploadId) {
      void runComparison(selectedBaselineId, selectedUploadId);
    }
  }, [selectedBaselineId, selectedUploadId, runComparison]);

  const parsedUploads = uploads?.filter((u) => u.status === "parsed") ?? [];

  if (initLoading) {
    return (
      <div className="stack">
        <Loading label="Loading baseline data…" />
      </div>
    );
  }

  return (
    <div className="stack comparison-page" style={{ gap: "20px" }}>
      {/* Header & Navigation */}
      <div className="detail-head">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <Link to={`/projects/${projectId}`} className="link">
            ← {project ? project.name : "Project"}
          </Link>
          <span className="muted">/</span>
          <span className="small muted">Schedule Comparison &amp; Delay Analysis</span>
        </div>

        <div className="detail-title" style={{ marginTop: "8px" }}>
          <h1 style={{ margin: 0, fontSize: "1.5rem" }}>Schedule comparison</h1>
          <div style={{ display: "flex", gap: "10px" }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setModalOpen(true)}
              disabled={parsedUploads.length === 0}
            >
              + Save New Baseline
            </button>
            {selectedUploadId && (
              <Link
                to={`/projects/${projectId}/schedules/${selectedUploadId}`}
                className="btn btn-ghost"
                title="Open Schedule Viewer & Gantt Chart"
              >
                Open Gantt Viewer ↗
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Selectors Bar */}
      <div className="card" style={{ padding: "16px" }}>
        <div className="comparison-selectors">
          {/* Baseline Selector */}
          <div className="form-row" style={{ margin: 0 }}>
            <label htmlFor="baseline-select" style={{ fontWeight: 600 }}>
              Target Baseline Schedule:
            </label>
            <select
              id="baseline-select"
              value={selectedBaselineId}
              onChange={(e) => setSelectedBaselineId(e.target.value)}
              disabled={loading || baselines.length === 0}
              style={{
                padding: "8px 10px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                backgroundColor: "var(--panel)",
                color: "var(--text)",
                fontSize: "0.9rem",
              }}
            >
              {baselines.length === 0 ? (
                <option value="">No baselines saved yet</option>
              ) : (
                baselines.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({new Date(b.created_at).toLocaleDateString()} — {b.total_activities} acts)
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Current Upload Selector */}
          <div className="form-row" style={{ margin: 0 }}>
            <label htmlFor="current-upload-select" style={{ fontWeight: 600 }}>
              Current Schedule Version:
            </label>
            <select
              id="current-upload-select"
              value={selectedUploadId}
              onChange={(e) => setSelectedUploadId(e.target.value)}
              disabled={loading || parsedUploads.length === 0}
              style={{
                padding: "8px 10px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                backgroundColor: "var(--panel)",
                color: "var(--text)",
                fontSize: "0.9rem",
              }}
            >
              {parsedUploads.length === 0 ? (
                <option value="">No parsed schedules available</option>
              ) : (
                parsedUploads.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.filename} ({new Date(u.created_at).toLocaleDateString()})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Compare Button (Manual Refresh) */}
          <div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading || !selectedBaselineId || !selectedUploadId}
              onClick={() => void runComparison(selectedBaselineId, selectedUploadId)}
              style={{ width: "100%", padding: "9px 16px" }}
            >
              {loading ? "Comparing Schedules…" : "Re-compare"}
            </button>
          </div>
        </div>
      </div>

      {/* No Baselines Saved State */}
      {baselines.length === 0 && (
        <div
          className="card"
          style={{
            padding: "48px 24px",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <div style={{ fontSize: "2.5rem" }}>📊</div>
          <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 700 }}>
            No Baselines Established Yet
          </h2>
          <p className="muted" style={{ maxWidth: "520px", margin: 0 }}>
            Schedule delay analysis requires a frozen baseline schedule to compare against. Save any of your uploaded schedules as an approved baseline to begin measuring variance.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setModalOpen(true)}
            disabled={parsedUploads.length === 0}
            style={{ marginTop: "8px" }}
          >
            Save an Upload as Baseline
          </button>
        </div>
      )}

      {/* Error state */}
      {error && <ErrorView message={error} onRetry={() => void runComparison(selectedBaselineId, selectedUploadId)} />}

      {/* Loading state */}
      {loading && <Loading label="Calculating deterministic schedule variances and critical path delta…" />}

      {/* Comparison Results */}
      {!loading && comparison && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <SectionTabs value={tab} onChange={setTab} label="Comparison views" items={[
            { value: "overview", label: "Executive summary" },
            { value: "activities", label: "Activity variances", count: comparison.activities.length },
            { value: "milestones", label: "Milestone slippage", count: comparison.milestones.length },
            { value: "critical_path", label: "Critical path shift" },
          ]} />

          {/* Tab Content */}
          {tab === "overview" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
              <ComparisonKPIs summary={comparison.summary} />
              <CriticalPathComparisonPanel criticalPath={comparison.critical_path} />
              <div>
                <h3 style={{ fontSize: "1rem", fontWeight: 700, marginBottom: "10px" }}>
                  Key Milestone Slippage
                </h3>
                <MilestoneSlippageTable milestones={comparison.milestones} />
              </div>
            </div>
          )}

          {tab === "activities" && (
            <ActivityComparisonTable activities={comparison.activities} />
          )}

          {tab === "milestones" && (
            <MilestoneSlippageTable milestones={comparison.milestones} />
          )}

          {tab === "critical_path" && (
            <CriticalPathComparisonPanel criticalPath={comparison.critical_path} />
          )}
        </div>
      )}

      {/* Save Baseline Modal */}
      <SaveBaselineModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        projectId={projectId!}
        uploads={uploads ?? []}
        defaultUploadId={selectedUploadId}
        onCreated={(newBaseline) => {
          setBaselines((prev) => [newBaseline, ...prev]);
          setSelectedBaselineId(newBaseline.id);
          void refreshUploads();
        }}
      />
    </div>
  );
}
