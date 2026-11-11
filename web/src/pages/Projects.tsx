import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, createProject, listProjects, Project } from "../api";
import { EmptyState, ErrorView, Loading } from "../components/StateViews";
import { CreateCompanyCard } from "../components/CreateCompanyCard";
import { useAuth } from "../auth";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function Projects() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const navigate = useNavigate();
  const { companies, companyId, status } = useAuth();
  const noCompany = status === "auth" && companies.length === 0;

  const load = useCallback(async () => {
    if (!companyId) return;
    try {
      setError("");
      setProjects(await listProjects());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
    // refetch when the active workspace changes (X-Company-Id scoping)
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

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

  if (projects === null) {
    return (
      <div className="stack">
        <h1>Projects</h1>
        {error ? <ErrorView message={error} onRetry={() => void load()} /> : <Loading label="Loading projects…" />}
      </div>
    );
  }

  return (
    <div className="stack">
      <h1>Projects</h1>
      {noCompany ? (
        <CreateCompanyCard />
      ) : (
        <form className="card form-inline" onSubmit={submit}>
        <label className="form-row form-row-grow" htmlFor="project-name">
          <span>New project</span>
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
      )}

      {error && <ErrorView message={error} onRetry={() => void load()} />}

      {projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          hint="Create your first project above to start uploading construction schedules."
        />
      ) : (
        <ul className="card list" aria-label="Projects">
          {projects.map((p) => (
            <li key={p.id}>
              <button className="list-item" onClick={() => navigate(`/projects/${p.id}`)} type="button">
                <span className="list-title">{p.name}</span>
                <span className="muted">created {formatDate(p.created_at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
