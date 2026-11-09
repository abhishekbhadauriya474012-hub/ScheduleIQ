import { useState } from "react";
import { FieldError } from "../api";

/** Renders the human message for the first field error whose field matches,
 *  or falls back to extra messages that belong to the payload as a whole. */
export function FieldMessage({
  name,
  errors,
  fallbackError,
}: {
  name: string;
  errors: FieldError[];
  fallbackError?: string;
}) {
  const own = errors.filter((e) => e.field === name);
  const msg = own[0]?.message ?? "";
  if (!msg && !fallbackError) return null;
  return <p className="field-error">{msg || fallbackError}</p>;
}

/** Shared form scaffolding: labeled inputs + submit that disables while busy. */
export function FormRow({
  id,
  label,
  type = "text",
  value,
  autoComplete,
  onChange,
  required = true,
  placeholder,
}: {
  id: string;
  label: string;
  type?: string;
  value: string;
  autoComplete?: string;
  onChange(v: string): void;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="form-row" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        autoComplete={autoComplete}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function SubmitButton({ busy, label, busyLabel }: { busy: boolean; label: string; busyLabel: string }) {
  return (
    <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy}>
      {busy ? busyLabel : label}
    </button>
  );
}

/** Generic error banner for whole-form failures (network, server, auth). */
export function FormError({ error }: { error: string }) {
  if (!error) return null;
  return (
    <div className="state state-error" role="alert">
      <p>{error}</p>
    </div>
  );
}

export function useSubmitError() {
  const [message, setMessage] = useState("");
  return { message, set: setMessage, clear: () => setMessage("") };
}
