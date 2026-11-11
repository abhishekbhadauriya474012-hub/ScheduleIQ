import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  PlatformCompany,
  PlatformPlan,
  platformActivateSubscription,
  platformAudit,
  platformCancelSubscription,
  platformListCompanies,
  platformListPlans,
  platformReactivate,
  platformStats,
  platformSuspend,
} from "../api";
import { EmptyState, ErrorView, Loading } from "../components/StateViews";

/** Platform Super Admin dashboard — companies, subscriptions, plans, usage
 *  statistics and the platform audit trail. Backend-enforced: only
 *  platform_super_admin (or the Phase-5 admin alias) reaches these APIs. */
export function PlatformAdmin() {
  const [companies, setCompanies] = useState<PlatformCompany[] | null>(null);
  const [plans, setPlans] = useState<PlatformPlan[]>([]);
  const [stats, setStats] = useState<Record<string, number> | null>(null);
  const [audit, setAudit] = useState<{ id: string; action: string; company_name: string; user_email: string | null; created_at: string }[]>([]);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError("");
      const [c, s, p, a] = await Promise.all([platformListCompanies(), platformStats(), platformListPlans(), platformAudit()]);
      setCompanies(c);
      setStats(s);
      setPlans(p);
      setAudit(a);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setActionError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "Unexpected error.");
    } finally {
      setBusy(false);
    }
  }

  if (companies === null) {
    return <div className="stack">{error ? <ErrorView message={error} onRetry={() => void load()} /> : <Loading label="Loading platform data…" />}</div>;
  }

  return (
    <div className="stack">
      <h1>Platform admin</h1>
      {error && <ErrorView message={error} onRetry={() => void load()} />}
      {actionError && <p className="field-error" role="alert">{actionError}</p>}

      {stats && (
        <div className="card form-inline">
          {Object.entries(stats).map(([k, v]) => (
            <span key={k} className="muted">
              <strong>{v.toLocaleString()}</strong> {k.replace(/_/g, " ")}
            </span>
          ))}
        </div>
      )}

      <h2>Companies ({companies.length})</h2>
      {companies.length === 0 ? (
        <EmptyState title="No companies registered" />
      ) : (
        <ul className="card list" aria-label="Companies">
          {companies.map((c) => (
            <li key={c.id}>
              <div className="list-item" style={{ display: "block" }}>
                <div className="list-title">
                  {c.name}{" "}
                  <span className="badge">{c.status === "suspended" ? "Suspended" : "Active"}</span>{" "}
                  <span className="badge">{c.subscription_status ?? "no subscription"}</span>
                </div>
                <span className="muted">
                  {c.users} users · {c.projects} projects · plan {c.plan_id ?? "—"}
                  {c.trial_ends_at ? ` · trial ends ${new Date(c.trial_ends_at).toLocaleDateString()}` : ""}
                </span>
                <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  {c.status === "active" ? (
                    <button className="btn" type="button" disabled={busy} onClick={() => void run(() => platformSuspend(c.id))}>
                      Suspend
                    </button>
                  ) : (
                    <button className="btn" type="button" disabled={busy} onClick={() => void run(() => platformReactivate(c.id))}>
                      Reactivate
                    </button>
                  )}
                  {c.subscription_status !== "active" && (
                    <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void run(() => platformActivateSubscription(c.id, "trial", 12))}>
                      Mark subscribed (manual)
                    </button>
                  )}
                  {c.subscription_status === "active" && (
                    <button className="btn btn-danger" type="button" disabled={busy} onClick={() => void run(() => platformCancelSubscription(c.id))}>
                      End subscription
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h2>Plans</h2>
      <ul className="card list" aria-label="Plans">
        {plans.map((p) => (
          <li key={p.id}>
            <div className="list-item" style={{ display: "block" }}>
              <span className="list-title">
                {p.name} <code>{p.id}</code> {p.is_default ? "· default" : ""} {p.active ? "" : "· inactive"}
              </span>
              <span className="muted">
                limits: {JSON.stringify(p.limits)} · price: {p.price_cents === null || p.price_cents === undefined ? "not configured" : `${(p.price_cents / 100).toFixed(2)} ${p.currency ?? ""}`}
              </span>
            </div>
          </li>
        ))}
      </ul>

      <h2>Platform audit</h2>
      <ul className="card list" aria-label="Platform audit">
        {audit.map((a) => (
          <li key={a.id}>
            <div className="list-item" style={{ display: "block" }}>
              <span className="list-title">{a.action.replace(/_/g, " ")}</span>
              <span className="muted"> — {a.company_name}{a.user_email ? ` · ${a.user_email}` : ""} · {new Date(a.created_at).toLocaleString()}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
