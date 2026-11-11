import { useCallback, useEffect, useState } from "react";
import { ApiError, addCompanyMember, changeMemberRole, CompanyMember, CompanyRole, getCompany, listCompanyMembers, removeCompanyMember, renameCompany } from "../api";
import { ErrorView, Loading } from "../components/StateViews";
import { FormRow } from "../components/form";
import { useAuth } from "../auth";

const ROLE_LABELS: Record<CompanyRole, string> = {
  owner: "Company Owner",
  company_admin: "Company Admin",
  project_manager: "Project Manager",
  member: "Member",
};

/** Company settings — profile + member management. All mutations are enforced
 *  server-side (company-admin/owner roles); the UI just renders the outcome. */
export function CompanySettings() {
  const { companyId, refreshCompanies } = useAuth();
  const [name, setName] = useState("");
  const [entName, setEntName] = useState<string | null>(null);
  const [members, setMembers] = useState<CompanyMember[] | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<CompanyRole>("member");
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!companyId) return;
    try {
      setError("");
      const detail = await getCompany(companyId);
      setName(detail.company.name);
      setEntName(detail.my_role);
      setMembers(await listCompanyMembers(companyId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Unexpected error.");
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!companyId || members === null) {
    return <div className="stack">{error ? <ErrorView message={error} onRetry={() => void load()} /> : <Loading label="Loading company…" />}</div>;
  }

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setActionError("");
    try {
      await fn();
      await load();
      await refreshCompanies();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "Unexpected error.");
    } finally {
      setBusy(false);
    }
  }

  const canManage = entName === "owner" || entName === "company_admin";

  return (
    <div className="stack">
      <h1>Company settings</h1>
      {error && <ErrorView message={error} onRetry={() => void load()} />}
      {actionError && <p className="field-error" role="alert">{actionError}</p>}

      <form
        className="card form-inline"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => renameCompany(companyId, name.trim()));
        }}
      >
        <FormRow id="company-name" label="Company name" value={name} onChange={setName} />
        <button className="btn btn-primary" disabled={busy || !canManage || !name.trim()}>
          Save name
        </button>
        {!canManage && <span className="muted">Only company admins can edit settings.</span>}
      </form>

      <h2>Members ({members.length})</h2>
      {canManage && (
        <form
          className="card form-inline"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => addCompanyMember(companyId, email.trim(), role));
            setEmail("");
          }}
        >
          <FormRow id="member-email" label="Email of a registered user" value={email} onChange={setEmail} placeholder="user@example.com" />
          <label className="form-row" htmlFor="member-role">
            <span>Role</span>
            <select id="member-role" value={role} onChange={(e) => setRole(e.target.value as CompanyRole)}>
              <option value="member">Member</option>
              <option value="project_manager">Project Manager</option>
              <option value="company_admin">Company Admin</option>
              {entName === "owner" && <option value="owner">Company Owner</option>}
            </select>
          </label>
          <button className="btn btn-primary" disabled={busy || !email.trim()}>
            Add member
          </button>
          <p className="muted form-inline-error">
            Members must already be registered — email invitations are not implemented yet.
          </p>
        </form>
      )}

      <ul className="card list" aria-label="Company members">
        {members.map((m) => (
          <li key={m.user_id}>
            <div className="list-item" style={{ display: "block" }}>
              <div className="list-title">
                {m.email} <span className="badge">{ROLE_LABELS[m.role]}</span>
              </div>
              <span className="muted">joined {new Date(m.joined_at).toLocaleDateString()}</span>
              {canManage && m.role !== "owner" && (
                <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  <select
                    aria-label={`Role for ${m.email}`}
                    value={m.role}
                    disabled={busy}
                    onChange={(e) => void run(() => changeMemberRole(companyId, m.user_id, e.target.value as CompanyRole))}
                  >
                    <option value="member">Member</option>
                    <option value="project_manager">Project Manager</option>
                    <option value="company_admin">Company Admin</option>
                    {entName === "owner" && <option value="owner">Company Owner</option>}
                  </select>
                  <button className="btn btn-danger" type="button" disabled={busy} onClick={() => void run(() => removeCompanyMember(companyId, m.user_id))}>
                    Remove
                  </button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
