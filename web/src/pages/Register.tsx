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

  const currentPort = typeof window !== "undefined" ? window.location.port : "";
  const isStaging = currentPort === "8082";
  const isDev = currentPort === "5173";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors([]);
    setMessage("");
    const trimmedEmail = email.trim();
    // client-side mirror of the server rules, so users get instant feedback
    if (!EMAIL_RE.test(trimmedEmail)) {
      setErrors([{ field: "email", message: "Enter a valid email address." }]);
      return;
    }
    if (password.length < 8) {
      setErrors([{ field: "password", message: "Password must be at least 8 characters." }]);
      return;
    }
    setBusy(true);
    try {
      await register(trimmedEmail, password); // register + auto-login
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
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
          <h1 style={{ margin: 0 }}>Create your account</h1>
          {isStaging && (
            <span style={{ fontSize: "11px", fontWeight: 600, padding: "2px 8px", borderRadius: "4px", background: "rgba(245, 158, 11, 0.15)", color: "#FBBF24", border: "1px solid rgba(245, 158, 11, 0.3)" }}>
              Staging (:8082)
            </span>
          )}
          {isDev && (
            <span style={{ fontSize: "11px", fontWeight: 600, padding: "2px 8px", borderRadius: "4px", background: "rgba(37, 99, 235, 0.15)", color: "#60A5FA", border: "1px solid rgba(37, 99, 235, 0.3)" }}>
              Development (:5173)
            </span>
          )}
        </div>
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
