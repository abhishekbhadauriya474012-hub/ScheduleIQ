import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, createCompany, FieldError, putActiveCompanyId } from "../api";
import { FieldMessage } from "./form";
import { useAuth } from "../auth";

/** Onboarding step 2: users without a workspace see this card on /projects. */
export function CreateCompanyCard({ onCreated }: { onCreated?: (companyId: string) => void }) {
  const { refreshCompanies, setActiveCompany } = useAuth();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [fallback, setFallback] = useState("");
  const navigate = useNavigate();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setErrors([]);
    setFallback("");
    try {
      const company = await createCompany(trimmed);
      putActiveCompanyId(company.id);
      await refreshCompanies();
      setActiveCompany(company.id);
      onCreated?.(company.id);
      navigate("/projects", { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors);
        setFallback(err.message);
      } else setFallback("Unexpected error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form-inline" onSubmit={submit}>
      <strong>Create your company workspace</strong>
      <p className="muted form-inline-error">
        ScheduleIQ is a multi-company platform. Create a workspace to start a 14-day free trial — no credit card
        needed. You will be its Company Owner.
      </p>
      <label className="form-row form-row-grow" htmlFor="company-create-name">
        <span>Company name</span>
        <input id="company-create-name" value={name} placeholder="e.g. Meridian Construction" onChange={(e) => setName(e.target.value)} required />
      </label>
      <button className="btn btn-primary" disabled={busy || !name.trim()} aria-busy={busy}>
        {busy ? "Creating…" : "Create workspace"}
      </button>
      <FieldMessage name="name" errors={errors} fallbackError={fallback} />
    </form>
  );
}
