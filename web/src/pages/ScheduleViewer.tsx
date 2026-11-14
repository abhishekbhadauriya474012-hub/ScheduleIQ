import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, getSchedule, ScheduleActivity, ScheduleViewerData } from "../api";
import { ActivitiesTable } from "../components/ActivitiesTable";
import { ActivityDetailDrawer } from "../components/ActivityDetailDrawer";
import { GanttChart } from "../components/GanttChart";
import { EmptyState, ErrorView, Loading } from "../components/StateViews";
import { formatDate, formatDuration } from "../utils/scheduleUtils";
import { SaveBaselineModal } from "../components/SaveBaselineModal";
import { WhatIfDrawer } from "../components/simulation/WhatIfDrawer";

type ViewMode = "split" | "gantt" | "table";

export function ScheduleViewer() {
  const { projectId, uploadId } = useParams<{ projectId: string; uploadId: string }>();
  const [data, setData] = useState<ScheduleViewerData | null>(null);
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(null);
  const [baselineModalOpen, setBaselineModalOpen] = useState<boolean>(false);
  const [whatIfDrawerOpen, setWhatIfDrawerOpen] = useState<boolean>(false);

  const load = useCallback(async () => {
    if (!uploadId) return;
    try {
      setLoading(true);
      setError("");
      const res = await getSchedule(uploadId);
      setData(res);
      setSelectedActivityId(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed to load schedule.");
    } finally {
      setLoading(false);
    }
  }, [uploadId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedActivity: ScheduleActivity | null =
    data?.activities.find((a) => a.id === selectedActivityId) ?? null;

  if (loading) {
    return (
      <div className="schedule-viewer-loading">
        <Loading label="Loading interactive schedule and Gantt chart…" />
      </div>
    );
  }

  if (error || !data) {
    const isNoCompany = error.includes("no company membership");
    return (
      <div className="schedule-viewer-error stack">
        <Link to={`/projects/${projectId}`} className="link">
          ← Back to Project
        </Link>
        <ErrorView
          message={
            isNoCompany
              ? "You do not belong to an active company workspace. Please create or join a workspace first."
              : error || "Schedule not found"
          }
          onRetry={isNoCompany ? undefined : () => void load()}
        />
        {isNoCompany && (
          <div>
            <Link to="/projects" className="btn btn-primary">
              Set Up Workspace →
            </Link>
          </div>
        )}
      </div>
    );
  }

  const { cpm, activities, relationships } = data;
  const criticalCount = cpm.critical_activities_count;
  const totalCount = activities.length;
  const criticalPercent = totalCount > 0 ? Math.round((criticalCount / totalCount) * 100) : 0;

  return (
    <div className="schedule-viewer-root">
      {/* Top Header Bar */}
      <header className="schedule-viewer-header">
        <div className="header-left">
          <Link to={`/projects/${projectId}`} className="link back-link">
            ← Back to Project
          </Link>
          <div className="header-titles">
            <h1 className="schedule-title">
              {data.project_name || data.project_code || data.filename}
            </h1>
            <span className="muted small schedule-subtitle">
              {data.filename} · {totalCount} Activities
            </span>
          </div>
        </div>

        {/* View Mode Toggle Controls & Actions */}
        <div className="header-right" style={{ display: "flex", gap: "10px", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setBaselineModalOpen(true)}
            title="Snapshot this schedule version as an immutable baseline"
          >
            Save Baseline
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setWhatIfDrawerOpen(true)}
            title="Run schedule crash and delay recovery simulation"
          >
            What-if simulation
          </button>
          <Link
            to={`/projects/${projectId}/compare?current_upload_id=${uploadId}`}
            className="btn btn-sm btn-ghost"
            title="Compare this schedule against project baselines"
          >
            Compare ↗
          </Link>
          <div className="btn-group view-switcher">
            <button
              type="button"
              className={`btn btn-sm ${viewMode === "split" ? "btn-active" : ""}`}
              aria-pressed={viewMode === "split"}
              onClick={() => setViewMode("split")}
              title="Split View: Table and Gantt Chart"
            >
              Split View
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === "gantt" ? "btn-active" : ""}`}
              aria-pressed={viewMode === "gantt"}
              onClick={() => setViewMode("gantt")}
              title="Gantt Chart Only"
            >
              Gantt Only
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === "table" ? "btn-active" : ""}`}
              aria-pressed={viewMode === "table"}
              onClick={() => setViewMode("table")}
              title="Activities Table Only"
            >
              Table Only
            </button>
          </div>
        </div>
      </header>

      {/* KPI Cards Strip */}
      <div className="schedule-kpi-strip">
        <div className="kpi-card">
          <span className="kpi-label muted text-xs">Total Activities</span>
          <span className="kpi-value">{totalCount}</span>
        </div>

        <div className="kpi-card kpi-card-critical">
          <span className="kpi-label muted text-xs">Critical Path</span>
          <div className="kpi-value-row">
            <span className="kpi-value text-critical">{criticalCount}</span>
            <span className="badge badge-critical small">{criticalPercent}%</span>
          </div>
        </div>

        <div className="kpi-card">
          <span className="kpi-label muted text-xs">Project Finish</span>
          <span className="kpi-value">
            {cpm.project_finish_hours !== null ? `${cpm.project_finish_hours}h` : formatDate(data.planned_finish)}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label muted text-xs">Data Date</span>
          <span className="kpi-value">{formatDate(data.data_date)}</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label muted text-xs">Dependencies</span>
          <span className="kpi-value">{relationships.length}</span>
        </div>
      </div>

      {/* Main Content Area */}
      {activities.length === 0 ? (
        <EmptyState
          title="No Activities In Schedule"
          hint="This schedule file has been parsed but contains no activity records."
        />
      ) : (
        <section className={`schedule-layout layout-${viewMode}`}>
          {/* Activities Table Container */}
          {(viewMode === "split" || viewMode === "table") && (
            <div className={`layout-table-pane ${viewMode === "split" ? "pane-split" : "pane-full"}`}>
              <ActivitiesTable
                activities={activities}
                selectedActivityId={selectedActivityId}
                onSelectActivity={(id) => setSelectedActivityId(id)}
              />
            </div>
          )}

          {/* Interactive Gantt Chart Container */}
          {(viewMode === "split" || viewMode === "gantt") && (
            <div className={`layout-gantt-pane ${viewMode === "split" ? "pane-split" : "pane-full"}`}>
              <GanttChart
                activities={activities}
                relationships={relationships}
                scheduleStart={data.planned_start}
                scheduleFinish={data.planned_finish}
                dataDate={data.data_date}
                selectedActivityId={selectedActivityId}
                onSelectActivity={(id) => setSelectedActivityId(id)}
              />
            </div>
          )}

          {/* Activity Detail Inspection Drawer */}
          {selectedActivity && (
            <ActivityDetailDrawer
              activity={selectedActivity}
              onClose={() => setSelectedActivityId(null)}
              onSelectActivity={(id) => setSelectedActivityId(id)}
            />
          )}
        </section>
      )}

      {/* Save Baseline Modal */}
      {uploadId && projectId && (
        <SaveBaselineModal
          isOpen={baselineModalOpen}
          onClose={() => setBaselineModalOpen(false)}
          projectId={projectId}
          uploads={[
            {
              id: uploadId,
              filename: data.filename,
              size_bytes: 0,
              ext: "xml",
              status: "parsed",
              created_at: new Date().toISOString(),
            },
          ]}
          defaultUploadId={uploadId}
          onCreated={() => {
            setBaselineModalOpen(false);
          }}
        />
      )}

      {/* What-If Simulator Drawer */}
      {projectId && (
        <WhatIfDrawer
          projectId={projectId}
          uploadId={uploadId}
          isOpen={whatIfDrawerOpen}
          onClose={() => setWhatIfDrawerOpen(false)}
          activities={activities}
          initialActivityId={selectedActivity?.id}
          initialActivityCode={selectedActivity?.code || undefined}
          initialActivityDuration={selectedActivity?.duration_hours ?? undefined}
        />
      )}
    </div>
  );
}
