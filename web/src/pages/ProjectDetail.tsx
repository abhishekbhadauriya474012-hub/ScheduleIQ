import { SectionTabs } from "../components/SectionTabs";
import { ProjectSummary } from "../components/ProjectSummary";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, deleteProject, getProject, Project } from "../api";
import { ErrorView, Loading } from "../components/StateViews";
import { CreateCompanyCard } from "../components/CreateCompanyCard";
import { UploadSchedule } from "../components/UploadSchedule";
import { UploadsTable } from "../components/UploadsTable";
import { ExecutiveDashboard } from "../components/analytics/ExecutiveDashboard";
import { LookaheadWorkspace } from "../components/lookahead/LookaheadWorkspace";
import { useUploads } from "../hooks/useUploads";
import { useAuth } from "../auth";

export function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeSection, setActiveSection] = useState<"overview" | "lookahead" | "analytics">("overview");
  const notFound = error.includes("Not found") || error.includes("not found");
  const noCompanyError = error.includes("no company membership");
  const { uploads, error: uploadsError, refresh: refreshUploads, append } = useUploads(id);
  const { companies, companiesLoaded } = useAuth();
  const noCompany = companiesLoaded && companies.length === 0;

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      setError("");
      setProject(await getProject(id));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (companiesLoaded && !noCompany) {
      void load();
    }
  }, [companiesLoaded, noCompany, load]);

  async function remove() {
    if (!id || !confirm("Delete this project and all of its uploads? This cannot be undone.")) return;
    try {
      await deleteProject(id);
      navigate("/projects");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
  }

  // 1. Initial workspace membership check
  if (!companiesLoaded) {
    return (
      <div className="stack">
        <Loading label="Loading workspace…" />
      </div>
    );
  }

  // 2. User has no company membership -> show actionable onboarding card
  if (noCompany || noCompanyError) {
    return (
      <div className="stack">
        <div className="detail-head">
          <Link to="/projects" className="link">
            ← Back to Projects
          </Link>
          <div className="detail-title">
            <h1>Workspace Required</h1>
          </div>
          <p className="muted">
            You do not belong to an active company workspace. Create your company workspace below to manage and view projects.
          </p>
        </div>
        <CreateCompanyCard onCreated={() => void load()} />
      </div>
    );
  }

  // 3. Project not yet loaded or error state
  if (!project) {
    return (
      <div className="stack">
        <div className="detail-head">
          <Link to="/projects" className="link">
            ← Projects
          </Link>
        </div>
        {notFound ? (
          <ErrorView message="Project not found or you do not have permission to view it." />
        ) : error ? (
          <ErrorView message={error} onRetry={() => void load()} />
        ) : (
          <Loading label="Loading project…" />
        )}
      </div>
    );
  }

  const uploadList = uploads || [];
  const latestParsedUpload = uploadList.find((u) => u.status === "parsed");

  return (
    <div className="stack project-detail-page">
      <div className="detail-head">
        <Link to="/projects" className="link">
          ← Projects
        </Link>
        <div className="detail-title page-heading">
          <div><p className="eyebrow">Project intelligence</p><h1>{project.name}</h1></div>
          <div style={{ display: "flex", gap: "10px" }}>
            <Link to={`/projects/${id}/compare`} className="btn btn-primary" title="Compare schedule revisions and analyze delays">
              Compare Schedules ↗
            </Link>
            <button className="btn btn-danger" onClick={() => void remove()} type="button">
              Delete project
            </button>
          </div>
        </div>

        <SectionTabs value={activeSection} onChange={setActiveSection} label="Project sections" items={[
          { value: "overview", label: "Overview & uploads", count: uploadList.length },
          { value: "analytics", label: "Executive analytics" },
          { value: "lookahead", label: "Field planning" },
        ]} />
      </div>

      {activeSection === "overview" && (
        <>
          {latestParsedUpload && <>
            <ProjectSummary projectId={id!} uploadId={latestParsedUpload.id} />
            <div className="project-source">
              <div><p className="eyebrow">Latest parsed schedule</p><h2 className="source-name">{latestParsedUpload.filename}</h2>
                <p>Uploaded {new Date(latestParsedUpload.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</p></div>
              <Link className="btn btn-primary" to={`/projects/${id}/schedules/${latestParsedUpload.id}`}>Open schedule & Gantt <span aria-hidden="true">↗</span></Link>
            </div>
          </>}
          {error && <ErrorView message={error} />}
          <UploadSchedule projectId={id!} onUploaded={append} />
          <UploadsTable uploads={uploads} error={uploadsError} onRetry={() => void refreshUploads()} projectId={id} />
        </>
      )}

      {activeSection === "lookahead" && (
        <LookaheadWorkspace projectId={id!} latestUploadId={latestParsedUpload?.id} />
      )}

      {activeSection === "analytics" && (
        <ExecutiveDashboard projectId={id!} uploads={uploads} />
      )}
    </div>
  );
}
