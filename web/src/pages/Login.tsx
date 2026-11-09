import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ApiError, FieldError } from "../api";
import { useAuth } from "../auth";
import { FieldMessage, FormError, FormRow, SubmitButton, useSubmitError } from "../components/form";

export function Login() {
  const { expired, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const from = (location.state as { from?: string } | null)?.from ?? "/projects";
  const sessionExpired = expired || (location.state as { expired?: boolean } | null)?.expired;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors([]);
    setMessage("");
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true }); // replace: login must not be history-browsable
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors);
        setMessage(err.message);
      } else {
        setMessage("Unexpected error. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page page-narrow">
      <section className="card">
        <h1>Sign in</h1>
        {sessionExpired && !message && (
          <div className="state state-warn" role="status">
            <p>Your session expired. Please sign in again.</p>
          </div>
        )}
        <form onSubmit={submit} noValidate>
          <FormRow id="email" label="Email" type="email" autoComplete="email" value={email} onChange={setEmail} />
          <FieldMessage name="email" errors={errors} />
          <FormRow id="password" label="Password" type="password" autoComplete="current-password" value={password} onChange={setPassword} />
          <FieldMessage name="password" errors={errors} />
          <FormError error={message} />
          <div className="form-actions">
            <SubmitButton busy={busy} label="Sign in" busyLabel="Signing in…" />
            <Link className="link" to="/register">
              Create an account
            </Link>
          </div>
        </form>
      </section>
    </main>
  );
}
