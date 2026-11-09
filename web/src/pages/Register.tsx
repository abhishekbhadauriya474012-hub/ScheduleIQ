import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, FieldError } from "../api";
import { useAuth } from "../auth";
import { FieldMessage, FormError, FormRow, SubmitButton } from "../components/form";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors([]);
    setMessage("");
    // client-side mirror of the server rules, so users get instant feedback
    if (!EMAIL_RE.test(email)) {
      setErrors([{ field: "email", message: "Enter a valid email address." }]);
      return;
    }
    if (password.length < 8) {
      setErrors([{ field: "password", message: "Password must be at least 8 characters." }]);
      return;
    }
    setBusy(true);
    try {
      await register(email.trim(), password); // register + auto-login
      navigate("/projects", { replace: true });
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
        <h1>Create your account</h1>
        <form onSubmit={submit} noValidate>
          <FormRow id="email" label="Email" type="email" autoComplete="email" value={email} onChange={setEmail} />
          <FieldMessage name="email" errors={errors} />
          <FormRow
            id="password"
            label="Password (min 8 characters)"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
          />
          <FieldMessage name="password" errors={errors} />
          <FormError error={message} />
          <div className="form-actions">
            <SubmitButton busy={busy} label="Create account" busyLabel="Creating…" />
            <Link className="link" to="/login">
              Already registered? Sign in
            </Link>
          </div>
        </form>
      </section>
    </main>
  );
}
