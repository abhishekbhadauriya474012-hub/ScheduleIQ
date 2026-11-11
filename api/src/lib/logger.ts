// Minimal structured logging (Phase 7; Phase 8 adds redaction). JSON lines to
// stdout — parseable by any log collector. SECURITY RULE: never log tokens,
// passwords, secrets, cookies, or request bodies (uploaded schedule contents
// stay in the DB/files, never in logs). Field values matching sensitive key
// names are replaced with [redacted]; long/unknown values are truncated.
type Level = "info" | "warn" | "error";

const REDACT_KEY_RE = /pass|secret|token|auth|cookie|csrf|password_hash|file|body|hash/i;

function redact(fields: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (REDACT_KEY_RE.test(k)) {
      safe[k] = "[redacted]";
      continue;
    }
    let s = typeof v === "string" ? v : JSON.stringify(v) ?? String(v);
    if (s.length > 500) s = s.slice(0, 500) + "…";
    safe[k] = s;
  }
  return safe;
}

export function redactFields(fields: Record<string, unknown>): Record<string, unknown> {
  return redact(fields);
}

function emit(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...redact(fields) }) + "\n");
}

export const log = {
  info: (msg: string, fields?: Record<string, unknown>) => emit("info", msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => emit("warn", msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => emit("error", msg, fields),
};
