const apiBase = import.meta.env.VITE_API_URL ?? "/api";

let tokenKey = "token";

export function getToken(): string | null {
  return localStorage.getItem(tokenKey);
}
export function clearToken() {
  localStorage.removeItem(tokenKey);
}
export function putToken(token: string) {
  localStorage.setItem(tokenKey, token);
}

/*
 * SECURITY NOTE (localStorage JWT):
 * The access token lives in localStorage today. It is readable by any JS
 * running in the page, so a successful XSS = a hijacked session. Current
 * mitigations: React escapes all output and we never use
 * dangerouslySetInnerHTML, no third-party scripts in the bundle, and a CSP
 * policy is required before production. Recorded future security
 * improvement: migrate to HttpOnly + Secure + SameSite cookies (requires
 * backend changes + CSRF protection) — see ARCHITECTURE.md §11.
 */

export type ApiErrorKind = "network" | "auth" | "validation" | "notFound" | "server" | "client";

export type FieldError = { field: string; message: string };

export class ApiError extends Error {
  kind: ApiErrorKind;
  status: number;
  fieldErrors: FieldError[];

  constructor(kind: ApiErrorKind, status: number, fieldErrors: FieldError[], message: string) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

export function defaultMessage(kind: ApiErrorKind): string {
  switch (kind) {
    case "network":
      return "Cannot reach the ScheduleIQ server — check your connection and try again.";
    case "auth":
      return "Your session has expired or is invalid. Please sign in again.";
    case "notFound":
      return "Not found.";
    case "server":
      return "The server had a problem. Please try again.";
    default:
      return "Something went wrong. Please try again.";
  }
}

// Classifies an HTTP failure response into (kind, human message).
export function classifyError(status: number, body: unknown): { kind: ApiErrorKind; message: string } {
  const errors = (body as any)?.errors;
  const fieldErrors: FieldError[] = Array.isArray(errors) ? errors.map((e: any) => ({ field: String(e?.field ?? ""), message: String(e?.message ?? "") })) : [];
  const first = fieldErrors[0]?.message;
  const kind: ApiErrorKind =
    status === 401 ? "auth"
    : status === 400 ? "validation"
    : status === 404 ? "notFound"
    : status >= 500 ? "server"
    : "client";
  return { kind, message: first ?? defaultMessage(kind) };
}

export function fieldErrorsOf(body: unknown): FieldError[] {
  const errors = (body as any)?.errors;
  return Array.isArray(errors)
    ? errors.map((e: any) => ({ field: String(e?.field ?? ""), message: String(e?.message ?? "") }))
    : [];
}

let unauthorizedHandler: (() => void) | null = null;

// auth.tsx registers this so every API call can retire the session on 401.
export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

export async function request<T>(
  path: string,
  init: RequestInit = {},
  opts: { accept?: number[] } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}), ...init.headers },
    });
  } catch {
    throw new ApiError("network", 0, [], defaultMessage("network"));
  }
  if (opts.accept?.includes(res.status)) return null as T;
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const fieldErrors = fieldErrorsOf(body);
    const { kind, message } = classifyError(res.status, body);
    if (res.status === 401) unauthorizedHandler?.();
    throw new ApiError(kind, res.status, fieldErrors, message);
  }
  return body as T;
}

export type User = { id: string; email: string; created_at: string };
export type Project = { id: string; name: string; created_at: string };

export type UploadStatus = "uploaded" | "processing" | "parsed" | "parse_failed";
export type Upload = { id: string; filename: string; size_bytes: number; ext: string; status: UploadStatus; created_at: string };

export async function login(email: string, password: string): Promise<{ token: string }> {
  return request("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export async function register(email: string, password: string): Promise<User> {
  return request("/auth/register", { method: "POST", body: JSON.stringify({ email, password }) });
}

export async function whoami(): Promise<{ userId: string }> {
  // 401 is the expected invalid-token outcome here, handled by the caller.
  const res = await fetch(`${apiBase}/whoami`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new ApiError("auth", res.status, [], defaultMessage("auth"));
  return res.json();
}

export async function listProjects(): Promise<Project[]> {
  return request("/projects");
}

export async function createProject(name: string): Promise<Project> {
  return request("/projects", { method: "POST", body: JSON.stringify({ name }) });
}

export async function getProject(id: string): Promise<Project> {
  return request(`/projects/${id}`);
}

export async function deleteProject(id: string): Promise<null> {
  return request(`/projects/${id}`, { method: "DELETE" }, { accept: [204] });
}

export async function listUploads(projectId: string): Promise<Upload[]> {
  return request(`/projects/${projectId}/uploads`);
}

export async function getUpload(id: string): Promise<Upload> {
  return request(`/uploads/${id}`);
}

// Deliberate: a parse-failed upload answers 422 with the parse error_log, and
// this UI needs that body — so 409/422 are accepted and returned as-is.
export async function uploadMetrics(
  id: string,
): Promise<{ status: UploadStatus; error_log?: { errors?: FieldError[] } }> {
  return request(`/uploads/${id}/metrics`, {}, { accept: [409, 422] });
}

// Upload with real progress: fetch cannot report upload progress, so this
// one call uses XMLHttpRequest (progress events are why).
export function uploadSchedule(projectId: string, file: File, onProgress: (pct: number) => void): Promise<Upload> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${apiBase}/projects/${projectId}/uploads`);
    const t = getToken();
    if (t) xhr.setRequestHeader("Authorization", `Bearer ${t}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () => reject(new ApiError("network", 0, [], "Network error during upload. Nothing was sent to processing."));
    xhr.onload = () => {
      const body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      if (xhr.status === 201) return resolve(body as Upload);
      const { kind, message } = classifyError(xhr.status, body);
      if (xhr.status === 401) unauthorizedHandler?.();
      reject(new ApiError(kind, xhr.status, fieldErrorsOf(body), message));
    };
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}
