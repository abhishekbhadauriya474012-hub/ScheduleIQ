import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, createMetric, listAdminMetrics, MetricDefinition } from "../api";
import { EmptyState, ErrorView, Loading } from "../components/StateViews";
import { FormRow } from "../components/form";
import { useAuth } from "../auth";

/** Admin Panel — metric list + creation. Formula lifecycle lives on the
 *  detail page. All actions are enforced by the backend; nothing here is
 *  security. No business metrics exist yet: anything listed was created by
 *  an admin, and NO formula ships pre-configured. */
export function AdminMetrics() {
  const [metrics, setMetrics] = useState<MetricDefinition[] | null>(null);
  const [engineVersion, setEngineVersion] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const navigate = useNavigate();

  // create form
  const [key, setKey] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("general");
  const [unit, setUnit] = useState("");
  const [precision, setPrecision] = useState("2");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const { companyId } = useAuth();

  const load = useCallback(async () => {
    if (!companyId) return;
    try {
      setError("");
      const r = await listAdminMetrics();
      setMetrics(r.metrics);
      setEngineVersion(r.engine_version);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
    // refetch when the active workspace changes (X-Company-Id scoping)
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !metrics) return metrics;
    return metrics.filter((m) => `${m.display_name} ${m.key} ${m.category}`.toLowerCase().includes(q));
  }, [metrics, search]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setCreateError("");
    try {
      const created = await createMetric({
        key: key.trim(),
        display_name: displayName.trim(),
        description: description.trim() || undefined,
        category: category.trim() || undefined,
        unit: unit.trim() || undefined,
        decimal_precision: Number(precision),
      });
      setMetrics((prev) => [created, ...(prev ?? [])]);
      setShowForm(false);
      setKey(""); setDisplayName(""); setDescription(""); setCategory("general"); setUnit(""); setPrecision("2");
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Unexpected error.");
    } finally {
      setCreating(false);
    }
  }

  if (metrics === null) {
    return (
      <div className="stack">
        <h1>Admin · Metrics</h1>
        {error ? <ErrorView message={error} onRetry={() => void load()} /> : <Loading label="Loading metrics…" />}
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="detail-title">
        <h1>Admin · Metrics</h1>
        <div>
          {engineVersion && <span className="muted" style={{ marginRight: "1rem" }}>engine {engineVersion}</span>}
          <button className="btn btn-primary" onClick={() => setShowForm((v) => !v)} type="button">
            {showForm ? "Cancel" : "New metric"}
          </button>
        </div>
      </div>

      <p className="muted">
        No business metric formulas (SPI, CPI, …) are configured — none exist until the client-approved
        formula sheet arrives. Any metric below was created manually by an admin; publishing requires a
        second admin's approval.
      </p>

      {showForm && (
        <form className="card form" onSubmit={submit}>
          <FormRow id="metric-key" label="Key (unique, e.g. SPI)" value={key} onChange={setKey} placeholder="MY_METRIC" />
          <FormRow id="metric-name" label="Display name" value={displayName} onChange={setDisplayName} placeholder="My Metric" />
          <FormRow id="metric-desc" label="Description (optional)" value={description} onChange={setDescription} required={false} />
          <FormRow id="metric-category" label="Category" value={category} onChange={setCategory} />
          <FormRow id="metric-unit" label="Unit (optional, e.g. ratio, hours)" value={unit} onChange={setUnit} required={false} />
          <FormRow id="metric-precision" label="Decimal precision (0–10)" type="number" value={precision} onChange={setPrecision} />
          <button className="btn btn-primary" disabled={creating || !key.trim() || !displayName.trim()} aria-busy={creating}>
            {creating ? "Creating…" : "Create metric"}
          </button>
          {createError && <p className="field-error" role="alert">{createError}</p>}
        </form>
      )}

      <FormRow id="metric-search" label="Search" value={search} onChange={setSearch} required={false} placeholder="Filter by name, key or category" />

      {error && <ErrorView message={error} onRetry={() => void load()} />}

      {filtered!.length === 0 ? (
        <EmptyState title={search ? "No metrics match" : "No metrics defined"} hint="Create a metric above, then define and publish its formula versions on the detail page." />
      ) : (
        <ul className="card list" aria-label="Metrics">
          {filtered!.map((m) => (
            <li key={m.id}>
              <button className="list-item" onClick={() => navigate(`/admin/metrics/${m.id}`)} type="button">
                <span className="list-title">{m.display_name} <code>{m.key}</code></span>
                <span className="muted">
                  {m.category}
                  {m.unit ? ` · ${m.unit}` : ""} · published v{m.published_version ?? "—"} · {m.enabled ? "enabled" : "disabled"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
