import { useEffect, useState } from "react";
import { ExecutiveDashboardPayload, getExecutiveDashboard } from "../api";
import { MetricCard } from "./MetricCard";
import { ErrorView, Loading } from "./StateViews";

export function ProjectSummary({ projectId, uploadId }: { projectId: string; uploadId: string }) {
  const [data, setData] = useState<ExecutiveDashboardPayload | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    getExecutiveDashboard(projectId, uploadId).then((result) => {
      if (active) setData(result);
    }).catch((failure) => {
      if (active) setError(failure?.message || "Project summary is unavailable.");
    });
    return () => { active = false; };
  }, [projectId, uploadId, attempt]);
  if (error) return <ErrorView message={error} onRetry={() => setAttempt((value) => value + 1)} />;
  if (!data) return <Loading label="Loading project summary…" />;
  return <div className="metric-grid" aria-label="Latest schedule summary">
    <MetricCard label="Schedule health" value={`${data.health.overall_score}/100`} detail={`Grade ${data.health.grade} · ${data.health.status_label}`} />
    <MetricCard label="Activities" value={data.risk.total_activities.toLocaleString()} detail={`${data.progress.completed_count.toLocaleString()} completed`} />
    <MetricCard label="Critical activities" value={data.risk.critical_activities_count.toLocaleString()} detail={`${data.risk.critical_activities_pct}% of schedule`} tone="danger" />
    <MetricCard label="Progress" value={data.progress.duration_weighted_progress_pct === null ? "—" : `${data.progress.duration_weighted_progress_pct}%`} detail="Duration-weighted completion" tone="positive" />
  </div>;
}
