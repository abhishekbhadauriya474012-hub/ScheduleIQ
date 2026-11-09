import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, deleteProject, getProject, Project } from "../api";
import { ErrorView, Loading } from "../components/StateViews";
import { UploadSchedule } from "../components/UploadSchedule";
import { UploadsTable } from "../components/UploadsTable";
import { DashboardSkeleton } from "../components/DashboardSkeleton";
import { useUploads } from "../hooks/useUploads";

export function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState("");
  const notFound = error.includes("Not found");
  const { uploads, error: uploadsError, refresh: refreshUploads, append } = useUploads(id);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError("");
      setProject(await getProject(id));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove() {
    if (!id || !confirm("Delete this project and all of its uploads? This cannot be undone.")) return;
    try {
      await deleteProject(id);
      navigate("/projects");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
  }

  if (!project) {
    return (
      <div className="stack">
        {notFound ? <ErrorView message={error} /> : error ? <ErrorView message={error} onRetry={() => void load()} /> : <Loading label="Loading project…" />}
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="detail-head">
        <Link to="/projects" className="link">
          ← Projects
        </Link>
        <div className="detail-title">
          <h1>{project.name}</h1>
          <button className="btn btn-danger" onClick={() => void remove()} type="button">
            Delete project
          </button>
        </div>
      </div>

      <UploadSchedule projectId={id!} onUploaded={append} />
      <UploadsTable uploads={uploads} error={uploadsError} onRetry={() => void refreshUploads()} />
      <DashboardSkeleton uploads={uploads} />
    </div>
  );
}
