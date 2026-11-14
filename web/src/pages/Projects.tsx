import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, createProject, listProjects, Project } from "../api";
import { EmptyState, ErrorView, Loading } from "../components/StateViews";
import { CreateCompanyCard } from "../components/CreateCompanyCard";
import { useAuth } from "../auth";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function Projects() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const navigate = useNavigate();
  const { companies, companyId, status, companiesLoaded } = useAuth();
  const noCompany = companiesLoaded && companies.length === 0;

  const load = useCallback(async () => {
    if (!companyId) {
      setProjects([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const list = await listProjects();
      setProjects(list);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    } finally {
      setLoading(false);
    }
    // refetch when the active workspace changes (X-Company-Id scoping)
  }, [companyId]);

  useEffect(() => {
    if (!companiesLoaded) return;
    if (noCompany) {
      setProjects([]);
      setLoading(false);
    } else if (companyId) {
      void load();
    }
  }, [companiesLoaded, noCompany, companyId, load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setCreating(true);
    setCreateError("");
    try {
      const created = await createProject(trimmed);
      setName("");
      setProjects((prev) => [created, ...(prev ?? [])]);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Unexpected error.");
    } finally {
      setCreating(false);
    }
  }

  // 1. Initial workspace membership check
  if (!companiesLoaded) {
    return (
      <div className="stack">
        <h1>Projects</h1>
        <Loading label="Loading workspace…" />
      </div>
    );
  }

  // 2. User has no company workspace -> Render Onboarding Workspace Creation immediately
  if (noCompany) {
    return (
      <div className="stack">
        <div className="detail-head">
          <h1>Projects</h1>
          <p className="muted">
            Welcome to ScheduleIQ! To begin managing projects and uploading schedules, please create your company workspace below.
          </p>
        </div>
        <CreateCompanyCard onCreated={() => void load()} />
      </div>
    );
  }

  // 3. User has a workspace, but projects are currently loading
  if (loading && projects === null) {
    return (
      <div className="stack">
        <h1>Projects</h1>
        {error ? <ErrorView message={error} onRetry={() => void load()} /> : <Loading label="Loading projects…" />}
      </div>
    );
  }

  return (
    <div className="stack projects-page">
      <header className="page-heading">
        <div><p className="eyebrow">Project workspace</p><h1>Projects</h1><p className="page-description">Your schedules, progress, and field commitments in one place.</p></div>
        <Link to="/portfolio" className="btn">View portfolio <span aria-hidden="true">↗</span></Link>
      </header>
      {error ? (
        <ErrorView message={error} onRetry={() => void load()} />
      ) : (
        <>
          <form className="card form-inline project-create" onSubmit={submit}>
            <label className="form-row form-row-grow" htmlFor="project-name">
              <span>Create a project</span>
              <input
                id="project-name"
                value={name}
                placeholder="e.g. Tower A — Phase 2"
                onChange={(e) => setName(e.target.value)}
                required
              />
            </label>
            <button className="btn btn-primary" disabled={creating || !name.trim()} aria-busy={creating}>
              {creating ? "Creating…" : "Create project"}
            </button>
            {createError && (
              <p className="field-error form-inline-error" role="alert">
                {createError}
              </p>
            )}
          </form>

          {projects && projects.length === 0 ? (
            <EmptyState
              title="No projects yet"
              hint="Create your first project above to start uploading construction schedules."
            />
          ) : (
            <section className="project-directory">
              <div className="directory-toolbar">
                <h2>All projects <span className="count-badge">{projects?.length ?? 0}</span></h2>
                <input type="search" className="directory-search" aria-label="Search projects" placeholder="Search projects…" value={search} onChange={(event) => setSearch(event.target.value)} />
              </div>
              <ul className="project-grid" aria-label="Projects">
              {projects?.filter((project) => project.name.toLowerCase().includes(search.trim().toLowerCase())).map((p) => (
                <li key={p.id}>
                  <button className="project-tile" onClick={() => navigate(`/projects/${p.id}`)} type="button">
                    <span className="project-tile-top"><span className="project-symbol" aria-hidden="true">▤</span><span className="project-open" aria-hidden="true">↗</span></span>
                    <span className="project-tile-name">{p.name}</span>
                    <span className="project-tile-date">Created {formatDate(p.created_at)}</span>
                    <span className="project-tile-footer">Open project <span aria-hidden="true">→</span></span>
                  </button>
                </li>
              ))}
              </ul>
              {search && !projects?.some((project) => project.name.toLowerCase().includes(search.trim().toLowerCase())) && <EmptyState title="No matching projects" hint="Try another project name." action={<button className="btn" onClick={() => setSearch("")}>Clear search</button>} />}
            </section>
          )}
        </>
      )}
    </div>
  );
}
