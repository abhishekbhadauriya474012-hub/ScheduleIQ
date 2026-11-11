import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ApiError,
  approveFormula,
  AuditEntry,
  createFormula,
  FormulaStatus,
  FormulaVersion,
  getAdminMetric,
  listFormulaAudit,
  listVariables,
  MetricDetail,
  patchMetric,
  previewFormula,
  publishFormula,
  rollbackFormula,
  validateFormula,
} from "../api";
import { ErrorView, Loading } from "../components/StateViews";
import { FormRow } from "../components/form";
import { useAuth } from "../auth";

const STATUS_LABELS: Record<FormulaStatus, string> = {
  draft: "Draft",
  validated: "Validated",
  pending_approval: "Pending approval",
  approved: "Approved",
  published: "Published",
  archived: "Archived",
};

function StatusChip({ status }: { status: FormulaStatus }) {
  return <span className="badge">{STATUS_LABELS[status]}</span>;
}

function fmt(iso: string) {
  return new Date(iso).toLocaleString();
}

/** Metric detail — formula editor (draft), validation, test-value preview
 *  (clearly labeled test data, never publishes), lifecycle actions
 *  (approve/publish by a different admin), version history, rollback and the
 *  audit trail. Every action is backend-enforced; 403s surface as errors. */
export function AdminMetricDetail() {
  const { id } = useParams<{ id: string }>();
  const { userId } = useAuth();
  const [detail, setDetail] = useState<MetricDetail | null>(null);
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState("");

  // formula editor
  const [expression, setExpression] = useState("");
  const [notes, setNotes] = useState("");
  const [saveError, setSaveError] = useState("");
  const [busy, setBusy] = useState(false);
  const [validatedMsg, setValidatedMsg] = useState("");

  // preview (test values)
  const [testValues, setTestValues] = useState("{}");
  const [previewResult, setPreviewResult] = useState("");
  const [previewError, setPreviewError] = useState("");

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError("");
      const [d, vars, a] = await Promise.all([getAdminMetric(id), listVariables(), listFormulaAudit(id)]);
      setDetail(d);
      setVariables(vars);
      setAudit(a);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!detail) {
    return (
      <div className="stack">
        {error ? <ErrorView message={error} onRetry={() => void load()} /> : <Loading label="Loading metric…" />}
      </div>
    );
  }

  const { metric, versions } = detail;
  const published = versions.find((v) => v.status === "published");
  const latestEditable = versions.find((v) => v.status === "draft" || v.status === "validated");

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    setSaveError("");
    setValidatedMsg("");
    setBusy(true);
    try {
      await validateFormula(metric.id, { expression });
      await createFormula(metric.id, expression, notes.trim() || undefined);
      setExpression("");
      setNotes("");
      await load();
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Unexpected error.");
    } finally {
      setBusy(false);
    }
  }

  async function validateDraft(versionId: string) {
    return run(async () => {
      const r = await validateFormula(metric.id, { version_id: versionId });
      setValidatedMsg(r.ok ? "Formula is valid." : `Invalid: ${r.error?.message ?? "unknown error"}`);
    });
  }

  async function preview(e: React.FormEvent) {
    e.preventDefault();
    setPreviewError("");
    setPreviewResult("");
    let values: Record<string, number | null>;
    try {
      const parsed = JSON.parse(testValues || "{}");
      if (typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("expected an object");
      values = parsed;
    } catch {
      setPreviewError("Test values must be JSON like {\"ActivityCount\": 10}");
      return;
    }
    setBusy(true);
    try {
      const r = await previewFormula(metric.id, { expression: expression || undefined, version_id: expression ? undefined : latestEditable?.id, values });
      if (r.ok) setPreviewResult(`Result: ${r.value}`);
      else setPreviewResult(`Error: ${r.error.message}`);
    } catch (err) {
      setPreviewError(err instanceof ApiError ? err.message : "Unexpected error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="detail-head">
        <Link to="/admin/metrics" className="link">← Metrics</Link>
        <div className="detail-title">
          <h1>{metric.display_name} <code>{metric.key}</code></h1>
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => void run(() => patchMetric(metric.id, { enabled: !metric.enabled }))}
          >
            {metric.enabled ? "Disable metric" : "Enable metric"}
          </button>
        </div>
      </div>

      <p className="muted">
        {metric.category}{metric.unit ? ` · unit: ${metric.unit}` : ""} · precision {metric.decimal_precision}
        {published ? ` · published v${published.version_number}` : " · nothing published"}
        {" · "}engine {detail.engine_version}
      </p>

      {error && <ErrorView message={error} onRetry={() => void load()} />}

      <h2>New formula draft</h2>
      <form className="card form" onSubmit={saveDraft}>
        <label className="form-row" htmlFor="formula-expression">
          <span>Formula expression</span>
          <textarea
            id="formula-expression"
            value={expression}
            onChange={(e) => setExpression(e.target.value)}
            placeholder="e.g. CompletedActivityCount / ActivityCount"
            rows={3}
            required
          />
        </label>
        <FormRow id="formula-notes" label="Notes (optional)" value={notes} onChange={setNotes} required={false} />
        <button className="btn btn-primary" disabled={busy || !expression.trim()} aria-busy={busy}>
          Validate &amp; save draft
        </button>
        {saveError && <p className="field-error" role="alert">{saveError}</p>}
        {validatedMsg && <p className="muted">{validatedMsg}</p>}
        <details>
          <summary>Available variables &amp; functions</summary>
          <ul>
            {Object.entries(variables).map(([k, desc]) => (
              <li key={k}><code>{k}</code> — {desc}</li>
            ))}
          </ul>
          <p className="muted">
            Operators: + − * / ( ) and comparisons &gt; &lt; &gt;= &lt;= = &lt;&gt;. Functions: MIN, MAX, ABS,
            ROUND, IF, COALESCE. Unknown variables or functions are rejected. Division by zero is an error.
          </p>
        </details>
      </form>

      <h2>Preview with test values</h2>
      <form className="card form" onSubmit={preview}>
        <p className="muted">TEST DATA ONLY — sample inputs below are never stored and never publish anything.</p>
        <FormRow
          id="preview-values"
          label='Test values (JSON, e.g. {"ActivityCount": 10, "CompletedActivityCount": 8})'
          value={testValues}
          onChange={setTestValues}
          required={false}
        />
        <button className="btn" disabled={busy || (!expression.trim() && !latestEditable)}>
          Evaluate
        </button>
        {previewResult && <p>{previewResult}</p>}
        {previewError && <p className="field-error" role="alert">{previewError}</p>}
      </form>

      <h2>Formula versions</h2>
      {versions.length === 0 ? (
        <p className="muted">No formula versions yet.</p>
      ) : (
        <ul className="card list" aria-label="Formula versions">
          {versions.map((v) => (
            <li key={v.id}>
              <div className="list-item" style={{ display: "block" }}>
                <div className="list-title">
                  v{v.version_number} <StatusChip status={v.status} />
                </div>
                <code style={{ display: "block", margin: "0.25rem 0" }}>{v.expression}</code>
                <span className="muted">
                  created by {v.created_by_email} · {fmt(v.created_at)}
                  {v.approved_by_email ? ` · approved by ${v.approved_by_email}` : ""}
                  {v.published_at ? ` · published ${fmt(v.published_at)}` : ""}
                  {v.notes ? ` · ${v.notes}` : ""}
                </span>
                <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  {(v.status === "draft" || v.status === "validated") && (
                    <button className="btn" type="button" disabled={busy} onClick={() => void validateDraft(v.id)}>
                      Validate
                    </button>
                  )}
                  {(v.status === "validated" || v.status === "pending_approval" || v.status === "draft") &&
                    userId !== v.created_by && (
                      <button
                        className="btn"
                        type="button"
                        disabled={busy}
                        onClick={() => void run(() => approveFormula(metric.id, v.id))}
                        title="Only an admin other than the creator can approve"
                      >
                        Approve
                      </button>
                    )}
                  {v.status === "approved" && (
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={busy}
                      onClick={() => void run(() => publishFormula(metric.id, v.id))}
                    >
                      Publish
                    </button>
                  )}
                  {v.status !== "draft" && (
                    <button
                      className="btn"
                      type="button"
                      disabled={busy}
                      onClick={() => void run(() => rollbackFormula(metric.id, v.id))}
                      title="Creates a new draft version from this expression — history is never changed"
                    >
                      Roll back to this version
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h2>Audit history</h2>
      {audit.length === 0 ? (
        <p className="muted">No audit entries yet.</p>
      ) : (
        <ul className="card list" aria-label="Audit history">
          {audit.map((a) => (
            <li key={a.id}>
              <div className="list-item" style={{ display: "block" }}>
                <span className="list-title">{a.action.replace("formula_", "").replace("metric_", "metric ")}</span>
                <span className="muted"> — {a.user_email} · {fmt(a.created_at)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
