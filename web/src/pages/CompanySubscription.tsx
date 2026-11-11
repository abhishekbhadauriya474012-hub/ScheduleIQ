import { useCallback, useEffect, useState } from "react";
import { ApiError, getCompany, Entitlements } from "../api";
import { ErrorView, Loading } from "../components/StateViews";
import { useAuth } from "../auth";

const STATUS_LABELS: Record<string, string> = {
  trialing: "Free trial",
  active: "Subscribed",
  expired: "Trial ended",
  canceled: "Canceled",
  past_due: "Payment due",
};

function usageLine(label: string, current: number, limit?: number, unit = ""): string {
  const l = typeof limit === "number" ? limit : "—";
  return `${label}: ${current.toLocaleString()}${unit} of ${l}`;
}

/** Subscription page — trial countdown, status, usage vs plan limits, and an
 *  upgrade placeholder. No payment gateway is integrated in this phase; the
 *  upgrade flow is a documented placeholder that will call the same
 *  provider-agnostic subscription endpoints. */
export function CompanySubscription() {
  const { companyId } = useAuth();
  const [ent, setEnt] = useState<Entitlements | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!companyId) return;
    try {
      setError("");
      setEnt((await getCompany(companyId)).entitlements);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!ent) return <div className="stack">{error ? <ErrorView message={error} onRetry={() => void load()} /> : <Loading label="Loading subscription…" />}</div>;

  const trialSoon = ent.subscription_status === "trialing" && (ent.days_left ?? 99) <= 3;

  return (
    <div className="stack">
      <h1>Subscription</h1>

      <div className="card" style={{ display: "grid", gap: "0.5rem" }}>
        <div className="list-title">
          <span className="badge">{STATUS_LABELS[ent.subscription_status] ?? ent.subscription_status}</span>{" "}
          <span className="muted">plan: {ent.plan_id}</span>
        </div>
        {ent.read_only_reason && <p className="field-error" role="alert">{ent.read_only_reason}</p>}
        {ent.subscription_status === "trialing" && ent.trial_ends_at && (
          <p className={trialSoon ? "field-error" : undefined}>
            {ent.days_left === 1 ? "1 day" : `${ent.days_left} days`} left in your free trial (ends{" "}
            {new Date(ent.trial_ends_at).toLocaleDateString()}). After the trial, editing is paused — your data is
            kept and access resumes with a subscription.
          </p>
        )}
        {ent.company_status === "suspended" && <p className="field-error">This workspace is suspended by the platform administrator.</p>}
      </div>

      <h2>Usage this period</h2>
      <ul className="card list" aria-label="Usage">
        <li><div className="list-item">{usageLine("Projects", ent.usage.projects, ent.limits.projects)}</div></li>
        <li><div className="list-item">{usageLine("Users", ent.usage.users, ent.limits.users)}</div></li>
        <li><div className="list-item">{usageLine("Uploads this month", ent.usage.monthly_uploads, ent.limits.monthly_uploads)}</div></li>
        <li><div className="list-item">{usageLine("Storage", ent.usage.storage_bytes / (1024 * 1024), ent.limits.storage_mb, " MB")}</div></li>
      </ul>

      <h2>Upgrade</h2>
      <div className="card">
        <p className="muted">
          Paid plans are being configured with the payment provider. Card payments are NOT integrated yet — nothing
          can be charged, and no pricing is displayed until it is approved. When billing goes live, upgrading from
          this page restores full write access immediately.
        </p>
        <button className="btn btn-primary" disabled title="Payment provider integration is planned, not available yet">
          Upgrade — coming soon
        </button>
      </div>
    </div>
  );
}
