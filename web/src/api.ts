const apiBase = import.meta.env.VITE_API_URL ?? "/api";

/* Phase 8: cookie sessions. The access JWT and refresh token are HttpOnly —
 * JS never reads or stores them. The only cookie JS touches is the CSRF token
 * (double-submit: sent back in the X-CSRF-Token header on mutating calls). */

function csrfToken(): string | null {
  const match = /(?:^|;\s*)siq_csrf=([^;]+)/.exec(document.cookie);
  return match ? decodeURIComponent(match[1]) : null;
}

// Active company (workspace) — sent as X-Company-Id on every request; the
// backend validates membership, so a stale value can only fail, never leak.
let companyKey = "companyId";

export function getActiveCompanyId(): string | null {
  return localStorage.getItem(companyKey);
}
export function putActiveCompanyId(id: string | null) {
  if (id) localStorage.setItem(companyKey, id);
  else localStorage.removeItem(companyKey);
}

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

// One transparent refresh attempt per 401 with cross-tab Web Locks coordination:
// - JavaScript never reads or transmits raw HttpOnly tokens.
// - navigator.locks coordinates tabs so only one tab fires /api/auth/refresh.
// - localStorage shares the non-sensitive numeric timestamp across tabs of the origin.
// - BroadcastChannel signals non-secret session state changes across tabs.
const REFRESH_CHANNEL = "siq_auth_sync";
const REFRESH_LOCK = "siq_refresh_mutex";
const REFRESH_STORAGE_KEY = "siq_last_refresh_at";
const REFRESH_COOLDOWN_MS = 2500;

function readSharedRefreshTimestamp(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = localStorage.getItem(REFRESH_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = parseInt(raw, 10);
    // Sanity validation: must be a positive finite integer, not skewed far into the future
    const now = Date.now();
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > now + 60000) {
      return 0;
    }
    return parsed;
  } catch {
    return 0; // localStorage restricted or unavailable
  }
}

function writeSharedRefreshTimestamp(time: number): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(REFRESH_STORAGE_KEY, time.toString());
  } catch {
    // localStorage restricted or unavailable
  }
}

if (typeof window !== "undefined" && "BroadcastChannel" in window) {
  try {
    const authChannel = new BroadcastChannel(REFRESH_CHANNEL);
    authChannel.onmessage = (event) => {
      if (event.data?.type === "SESSION_EXPIRED") {
        unauthorizedHandler?.();
      }
    };
  } catch {
    // BroadcastChannel unsupported or restricted; graceful fallback
  }
}

let refreshing: Promise<boolean> | null = null;

async function executeRefreshHttp(): Promise<boolean> {
  try {
    const res = await fetch(`${apiBase}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { ...(csrfToken() ? { "X-CSRF-Token": csrfToken()! } : {}) },
    });
    if (res.ok) {
      writeSharedRefreshTimestamp(Date.now());
      if (typeof window !== "undefined") {
        try {
          const bc = new BroadcastChannel(REFRESH_CHANNEL);
          bc.postMessage({ type: "SESSION_REFRESHED", at: Date.now() });
          bc.close();
        } catch {
          // BroadcastChannel blocked or unavailable
        }
      }
      return true;
    }
    if (typeof window !== "undefined") {
      try {
        const bc = new BroadcastChannel(REFRESH_CHANNEL);
        bc.postMessage({ type: "SESSION_EXPIRED", at: Date.now() });
        bc.close();
      } catch {
        // ignore
      }
    }
    return false;
  } catch {
    return false;
  }
}

export async function tryRefresh(): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(REFRESH_LOCK, async () => {
      const lastRefresh = readSharedRefreshTimestamp();
      if (Date.now() - lastRefresh < REFRESH_COOLDOWN_MS) {
        // Cookies were already updated in the shared browser cookie jar by another tab!
        return true;
      }
      refreshing ??= executeRefreshHttp().finally(() => {
        refreshing = null;
      });
      return refreshing;
    });
  }

  refreshing ??= executeRefreshHttp().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = {};
  const company = getActiveCompanyId();
  if (company) h["X-Company-Id"] = company;
  const csrf = csrfToken();
  if (csrf) h["X-CSRF-Token"] = csrf;
  return h;
}

export async function request<T>(
  path: string,
  init: RequestInit = {},
  opts: { accept?: number[]; retried?: boolean } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase}${path}`, {
      ...init,
      credentials: "include",
      headers: { "Content-Type": "application/json", ...authHeaders(), ...init.headers },
    });
  } catch {
    throw new ApiError("network", 0, [], defaultMessage("network"));
  }
  if (res.status === 401 && !opts.retried && !path.startsWith("/auth/") && (await tryRefresh())) {
    return request<T>(path, init, { ...opts, retried: true });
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

export async function login(email: string, password: string): Promise<{ userId: string; role: string }> {
  return request("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export async function register(email: string, password: string): Promise<User> {
  return request("/auth/register", { method: "POST", body: JSON.stringify({ email, password }) });
}

export async function logout(): Promise<void> {
  // server-side revocation + cookie clearing; failure is non-fatal
  await request("/auth/logout", { method: "POST" }, { accept: [204, 401] }).catch(() => undefined);
}

export async function whoami(): Promise<{ userId: string; role: string }> {
  // 401 is the expected invalid-session outcome here, handled by the caller.
  const res = await fetch(`${apiBase}/whoami`, { credentials: "include", headers: authHeaders() });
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
    xhr.withCredentials = true; // cookie session (Phase 8)
    const csrf = csrfToken();
    if (csrf) xhr.setRequestHeader("X-CSRF-Token", csrf);
    if (getActiveCompanyId()) xhr.setRequestHeader("X-Company-Id", getActiveCompanyId()!);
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

/* ---------- Admin: metric formula management (backend still enforces every
   one of these actions; the UI gating is convenience only) ---------- */

export type FormulaStatus = "draft" | "validated" | "pending_approval" | "approved" | "published" | "archived";

export type MetricDefinition = {
  id: string;
  key: string;
  display_name: string;
  description: string | null;
  category: string;
  unit: string | null;
  decimal_precision: number;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  published_version: number | null;
};

export type FormulaVersion = {
  id: string;
  version_number: number;
  expression: string;
  status: FormulaStatus;
  created_by: string;
  approved_by: string | null;
  published_at: string | null;
  notes: string | null;
  created_at: string;
  created_by_email: string;
  approved_by_email: string | null;
};

export type AuditEntry = {
  id: string;
  action: string;
  user_email: string;
  previous_value: unknown;
  new_value: unknown;
  created_at: string;
};

export type MetricDetail = {
  metric: MetricDefinition;
  versions: FormulaVersion[];
  dependencies: { depends_on: string; key: string }[];
  engine_version: string;
};

export type FormulaError = { code: string; message: string; position?: number };
export type PreviewResult =
  | { ok: true; value: number | boolean | null; test_data: true; engine_version?: string }
  | { ok: false; error: FormulaError; test_data: true };

export async function listAdminMetrics(): Promise<{ engine_version: string; metrics: MetricDefinition[] }> {
  return request("/admin/metrics");
}

export async function createMetric(body: {
  key: string;
  display_name: string;
  description?: string;
  category?: string;
  unit?: string;
  decimal_precision?: number;
}): Promise<MetricDefinition> {
  return request("/admin/metrics", { method: "POST", body: JSON.stringify(body) });
}

export async function getAdminMetric(id: string): Promise<MetricDetail> {
  return request(`/admin/metrics/${id}`);
}

export async function patchMetric(id: string, body: Partial<Pick<MetricDefinition, "display_name" | "description" | "category" | "unit" | "enabled" | "decimal_precision">>): Promise<MetricDefinition> {
  return request(`/admin/metrics/${id}`, { method: "PATCH", body: JSON.stringify(body) });
}

export async function createFormula(metricId: string, expression: string, notes?: string): Promise<FormulaVersion> {
  return request(`/admin/metrics/${metricId}/formulas`, { method: "POST", body: JSON.stringify({ expression, notes }) });
}

export async function validateFormula(metricId: string, body: { expression?: string; version_id?: string }): Promise<{ ok: boolean; error?: FormulaError }> {
  return request(`/admin/metrics/${metricId}/validate`, { method: "POST", body: JSON.stringify(body) });
}

export async function previewFormula(metricId: string, body: { expression?: string; version_id?: string; values?: Record<string, number | null> }): Promise<PreviewResult> {
  return request(`/admin/metrics/${metricId}/preview`, { method: "POST", body: JSON.stringify(body) });
}

export async function approveFormula(metricId: string, versionId: string): Promise<FormulaVersion> {
  return request(`/admin/metrics/${metricId}/approve`, { method: "POST", body: JSON.stringify({ version_id: versionId }) });
}

export async function publishFormula(metricId: string, versionId: string): Promise<FormulaVersion> {
  return request(`/admin/metrics/${metricId}/publish`, { method: "POST", body: JSON.stringify({ version_id: versionId }) });
}

export async function rollbackFormula(metricId: string, versionId: string): Promise<FormulaVersion> {
  return request(`/admin/metrics/${metricId}/rollback`, { method: "POST", body: JSON.stringify({ version_id: versionId }) });
}

export async function listFormulaAudit(metricId: string): Promise<AuditEntry[]> {
  return request(`/admin/metrics/${metricId}/audit`);
}

export async function listVariables(): Promise<Record<string, string>> {
  return (await request<{ variables: Record<string, string> }>("/admin/metrics/variables")).variables;
}

/* ---------- Phase 6: companies (tenants), billing, platform admin ---------- */

export type CompanyRole = "owner" | "company_admin" | "project_manager" | "member";
export type CompanyMembership = { id: string; name: string; status: "active" | "suspended"; role: CompanyRole; joined_at: string };

export type Usage = { projects: number; users: number; monthly_uploads: number; storage_bytes: number };
export type Limits = { projects?: number; users?: number; monthly_uploads?: number; storage_mb?: number };

export type Entitlements = {
  company_id: string;
  company_name: string;
  company_status: "active" | "suspended";
  subscription_status: "trialing" | "active" | "past_due" | "expired" | "canceled";
  plan_id: string;
  trial_ends_at: string | null;
  days_left: number | null;
  writable: boolean;
  read_only_reason: string | null;
  features: Record<string, unknown>;
  limits: Limits;
  usage: Usage;
};

export type CompanyMember = { user_id: string; email: string; role: CompanyRole; joined_at: string };

export async function listCompanies(): Promise<CompanyMembership[]> {
  return request("/companies");
}

export async function createCompany(name: string): Promise<CompanyMembership> {
  return request("/companies", { method: "POST", body: JSON.stringify({ name }) });
}

export async function getCompany(id: string): Promise<{ company: { id: string; name: string; status: string }; my_role: CompanyRole; entitlements: Entitlements }> {
  return request(`/companies/${id}`);
}

export async function renameCompany(id: string, name: string): Promise<{ id: string; name: string }> {
  return request(`/companies/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
}

export async function listCompanyMembers(id: string): Promise<CompanyMember[]> {
  return request(`/companies/${id}/members`);
}

export async function addCompanyMember(id: string, email: string, role: CompanyRole): Promise<CompanyMember> {
  return request(`/companies/${id}/members`, { method: "POST", body: JSON.stringify({ email, role }) });
}

export async function changeMemberRole(id: string, userId: string, role: CompanyRole): Promise<CompanyMember> {
  return request(`/companies/${id}/members/${userId}`, { method: "PATCH", body: JSON.stringify({ role }) });
}

export async function removeCompanyMember(id: string, userId: string): Promise<null> {
  return request(`/companies/${id}/members/${userId}`, { method: "DELETE" }, { accept: [204] });
}

export type PlatformCompany = {
  id: string;
  name: string;
  status: "active" | "suspended";
  created_at: string;
  plan_id: string | null;
  subscription_status: string | null;
  trial_ends_at: string | null;
  users: string;
  projects: string;
};

export type PlatformPlan = {
  id: string;
  name: string;
  features: Record<string, unknown>;
  limits: Record<string, unknown>;
  price_cents: number | null;
  currency: string | null;
  is_default: boolean;
  active: boolean;
};

export async function platformListCompanies(): Promise<PlatformCompany[]> {
  return request("/platform/companies");
}

export async function platformStats(): Promise<Record<string, number>> {
  return request("/platform/stats");
}

export async function platformSuspend(id: string): Promise<{ id: string; status: string }> {
  return request(`/platform/companies/${id}/suspend`, { method: "POST" });
}

export async function platformReactivate(id: string): Promise<{ id: string; status: string }> {
  return request(`/platform/companies/${id}/reactivate`, { method: "POST" });
}

export async function platformActivateSubscription(id: string, planId: string, months = 12): Promise<PlatformCompany> {
  return request(`/platform/companies/${id}/subscription`, { method: "POST", body: JSON.stringify({ plan_id: planId, status: "active", months }) });
}

export async function platformCancelSubscription(id: string): Promise<PlatformCompany> {
  return request(`/platform/companies/${id}/subscription`, { method: "POST", body: JSON.stringify({ plan_id: "trial", status: "canceled" }) });
}

export async function platformListPlans(): Promise<PlatformPlan[]> {
  return request("/platform/plans");
}

export async function platformAudit(): Promise<{ id: string; action: string; company_name: string; user_email: string | null; created_at: string }[]> {
  return request("/platform/audit");
}
