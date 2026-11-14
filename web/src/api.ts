const apiBase = import.meta.env.VITE_API_URL ?? "/api";

/* Phase 8: cookie sessions. The access JWT and refresh token are HttpOnly —
 * JS never reads or stores them. The only cookie JS touches is the CSRF token
 * (double-submit: sent back in the X-CSRF-Token header on mutating calls). */

function csrfToken(): string | null {
  const match = /(?:^|;\s*)(?:siq_staging_csrf|siq_csrf)=([^;]+)/.exec(document.cookie);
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
    if (res.status === 403 && fieldErrors.some((e) => e.field === "company")) {
      putActiveCompanyId(null);
    }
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

export type SchedulePredecessorSuccessor = {
  relationship_id: string;
  activity_id: string;
  code: string | null;
  name: string;
  type: string;
  lag_value: number | null;
  lag_unit: string | null;
};

export type ScheduleActivity = {
  id: string;
  code: string | null;
  name: string;
  wbs_id: string | null;
  calendar_id: string | null;
  type: string | null;
  status: string | null;
  planned_start: string | null;
  planned_finish: string | null;
  actual_start: string | null;
  actual_finish: string | null;
  duration_hours: number | null;
  pct_value: number | null;
  pct_type: string | null;
  remaining_duration_hours: number | null;
  constraint_type_raw: string | null;
  constraint_date: string | null;
  // CPM fields calculated strictly by backend:
  early_start_hours: number | null;
  early_finish_hours: number | null;
  late_start_hours: number | null;
  late_finish_hours: number | null;
  total_float_hours: number | null;
  free_float_hours: number | null;
  is_critical: boolean;
  predecessors: SchedulePredecessorSuccessor[];
  successors: SchedulePredecessorSuccessor[];
};

export type ScheduleRelationship = {
  id: string;
  predecessor_id: string;
  successor_id: string;
  type: string;
  lag_value: number | null;
  lag_unit: string | null;
};

export type ScheduleWbsNode = {
  id: string;
  parent_id: string | null;
  name: string | null;
  code: string | null;
  is_project_root: boolean;
};

export type ScheduleViewerData = {
  upload_id: string;
  filename: string;
  status: UploadStatus;
  project_id: string | null;
  project_code: string | null;
  project_name: string | null;
  planned_start: string | null;
  planned_finish: string | null;
  data_date: string | null;
  cpm: {
    ok: boolean;
    project_finish_hours: number | null;
    critical_activities_count: number;
    total_activities_count: number;
    issues?: Array<{ code: string; message: string; entity?: unknown }>;
  };
  activities: ScheduleActivity[];
  relationships: ScheduleRelationship[];
  wbs_nodes?: ScheduleWbsNode[];
};

export async function getSchedule(uploadId: string): Promise<ScheduleViewerData> {
  return request(`/uploads/${uploadId}/schedule`);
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

/* ---------- Phase 12: Baselines & Schedule Comparison ---------- */

export type CriticalitySource = "cpm_calculated" | "primavera_provided" | "none";

export type ProjectCompletionSource =
  | "project_header"
  | "cpm_calculated"
  | "latest_activity_finish"
  | "none";

export type Baseline = {
  id: string;
  project_id: string;
  company_id: string;
  source_upload_id: string;
  source_filename?: string;
  name: string;
  description: string | null;
  status: "active" | "archived";
  data_date: string | null;
  planned_start: string | null;
  planned_finish: string | null;
  cpm_project_finish_hours: number | null;
  total_activities: number;
  critical_activities: number;
  criticality_source?: CriticalitySource;
  latest_activity_finish?: string | null;
  created_by: string | null;
  created_by_email?: string | null;
  created_at: string;
  archived_at: string | null;
};

export type CriticalityChange =
  | "became_critical"
  | "no_longer_critical"
  | "maintained_critical"
  | "non_critical"
  | "added_critical"
  | "added_non_critical"
  | "removed_critical"
  | "removed_non_critical";

export type ActivityComparisonStatus =
  | "delayed"
  | "early"
  | "unchanged"
  | "added"
  | "removed";

export type MilestoneComparisonStatus =
  | "delayed"
  | "early"
  | "on_schedule"
  | "added"
  | "removed"
  | "missing_date";

export type ActivityComparisonResult = {
  activity_id: string;
  code: string | null;
  name: string;
  type: string | null;
  status: ActivityComparisonStatus;
  baseline_start: string | null;
  current_start: string | null;
  start_variance_days: number | null;
  start_variance_hours: number | null;
  baseline_finish: string | null;
  current_finish: string | null;
  finish_variance_days: number | null;
  finish_variance_hours: number | null;
  baseline_duration_hours: number | null;
  current_duration_hours: number | null;
  duration_variance_hours: number | null;
  baseline_total_float_hours: number | null;
  current_total_float_hours: number | null;
  float_variance_hours: number | null;
  baseline_is_critical: boolean | null;
  current_is_critical: boolean | null;
  criticality_change: CriticalityChange;
  baseline_pct_value: number | null;
  current_pct_value: number | null;
  progress_change_pct: number | null;
};

export type MilestoneComparisonResult = {
  activity_id: string;
  code: string | null;
  name: string;
  baseline_date: string | null;
  current_date: string | null;
  slippage_calendar_days: number | null;
  status: MilestoneComparisonStatus;
  is_critical: boolean;
};

export type CriticalPathComparisonResult = {
  baseline_critical_activities: string[];
  current_critical_activities: string[];
  activities_entering_critical_path: Array<{ activity_id: string; code: string | null; name: string }>;
  activities_leaving_critical_path: Array<{ activity_id: string; code: string | null; name: string }>;
  critical_path_changed: boolean;
  baseline_project_finish_hours: number | null;
  current_project_finish_hours: number | null;
  project_finish_variance_hours: number | null;
  baseline_project_finish_date: string | null;
  current_project_finish_date: string | null;
  project_finish_variance_days: number | null;
  criticality_source: CriticalitySource;
  criticality_source_note: string;
};

export type ProjectDelaySummary = {
  baseline_id: string;
  baseline_name: string;
  current_upload_id: string;
  current_filename: string;
  baseline_data_date: string | null;
  current_data_date: string | null;
  baseline_completion_date: string | null;
  current_projected_completion_date: string | null;
  overall_completion_variance_days: number | null;
  overall_completion_variance_hours: number | null;
  baseline_latest_activity_finish: string | null;
  current_latest_activity_finish: string | null;
  latest_activity_finish_variance_days: number | null;
  latest_activity_finish_variance_hours: number | null;
  project_completion_source: ProjectCompletionSource;
  criticality_source: CriticalitySource;
  criticality_source_note: string;
  total_activities_compared: number;
  total_baseline_activities: number;
  total_current_activities: number;
  delayed_activities_count: number;
  early_activities_count: number;
  unchanged_activities_count: number;
  added_activities_count: number;
  removed_activities_count: number;
  newly_critical_count: number;
  no_longer_critical_count: number;
  milestones_delayed_count: number;
  total_milestones_compared: number;
  critical_path_changed: boolean;
};

export type ScheduleComparisonPayload = {
  summary: ProjectDelaySummary;
  critical_path: CriticalPathComparisonResult;
  milestones: MilestoneComparisonResult[];
  activities: ActivityComparisonResult[];
};

export async function createBaseline(
  projectId: string,
  body: { source_upload_id: string; name: string; description?: string },
): Promise<Baseline> {
  return request(`/projects/${projectId}/baselines`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function listBaselines(
  projectId: string,
  includeArchived = false,
): Promise<Baseline[]> {
  const query = includeArchived ? "?include_archived=true" : "";
  return request(`/projects/${projectId}/baselines${query}`);
}

export async function getBaseline(baselineId: string): Promise<Baseline> {
  return request(`/baselines/${baselineId}`);
}

export async function archiveBaseline(
  projectId: string,
  baselineId: string,
): Promise<Baseline> {
  return request(`/projects/${projectId}/baselines/${baselineId}/archive`, {
    method: "PATCH",
  });
}

export async function compareSchedules(
  projectId: string,
  baselineId: string,
  currentUploadId: string,
): Promise<ScheduleComparisonPayload> {
  const params = new URLSearchParams({
    baseline_id: baselineId,
    current_upload_id: currentUploadId,
  });
  return request(`/projects/${projectId}/compare?${params.toString()}`);
}

// -----------------------------------------------------------------------------
// Phase 13: Advanced Schedule Analytics & Executive Dashboard
// -----------------------------------------------------------------------------

export type AnalyticsProjectCompletionProvenance =
  | "project_header"
  | "cpm_calculated"
  | "latest_activity_finish"
  | "none"
  | "project_header_finish"
  | "cpm_calculated_finish"
  | "unspecified";

export interface AnalyticsDataQuality {
  completeness_score: number;
  total_activities: number;
  activities_with_planned_dates: number;
  activities_with_durations: number;
  activities_with_actuals: number;
  total_relationships: number;
  has_data_date: boolean;
  has_baseline: boolean;
  has_cycle: boolean;
}

export type HealthSeverity = "critical" | "warning" | "info" | "pass";

export interface HealthIndicatorResult {
  id: string;
  name: string;
  category: "logic" | "constraints" | "float" | "duration" | "progress" | "integrity" | string;
  severity: HealthSeverity;
  status?: string;
  score: number | null;
  weight: number;
  defect_count: number;
  applicable_count: number;
  defect_ratio_pct: number;
  threshold_target: string;
  passed: boolean;
  explanation: string;
  violating_activity_ids: string[];
  violating_activity_codes: string[];
}

export type HealthStatusLabel = "Excellent" | "Good" | "Fair" | "Poor" | "Critical Risk";

export interface ScheduleHealthData {
  overall_score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  status_label: HealthStatusLabel;
  total_indicators: number;
  passed_indicators: number;
  failed_indicators: number;
  info_indicators?: number;
  warning_indicators?: number;
  critical_deficiencies?: number;
  indicators: HealthIndicatorResult[];
  calculation_timestamp?: string;
}

export interface FloatBucket {
  label: string;
  range_hours: string;
  count: number;
  percentage: number;
  severity: "critical" | "warning" | "caution" | "safe";
}

export interface HighestImpactCriticalActivity {
  activity_id: string;
  code: string | null;
  name: string;
  total_float_hours: number | null;
  direct_predecessors_count: number;
  impacted_successors_count: number;
}

export interface CriticalRiskData {
  total_activities: number;
  critical_activities_count: number;
  critical_activities_pct: number;
  near_critical_activities_count: number;
  near_critical_activities_pct: number;
  negative_float_count: number;
  negative_float_pct: number;
  criticality_source: "internal_cpm" | "primavera_source" | "unspecified";
  criticality_source_note: string;
  float_buckets: FloatBucket[];
  highest_impact_critical_activities: HighestImpactCriticalActivity[];
}

export interface OverdueActivity {
  activity_id: string;
  code: string | null;
  name: string;
  planned_finish: string | null;
  data_date: string | null;
  slip_days: number | null;
  pct_value: number | null;
}

export interface ProgressAnalyticsData {
  total_activities: number;
  completed_count: number;
  in_progress_count: number;
  not_started_count: number;
  completed_pct: number;
  in_progress_pct: number;
  not_started_pct: number;
  unweighted_average_progress_pct: number;
  duration_weighted_progress_pct: number | null;
  overdue_activities_count: number;
  overdue_activities: OverdueActivity[];
  data_date: string | null;
  earned_value_available: false;
  earned_value_disclaimer: string;
}

export interface DelayDriver {
  activity_id: string;
  code: string | null;
  name: string;
  delay_type: "primary_root_cause" | "consequential";
  variance_days: number;
  variance_hours: number;
  total_float_hours: number | null;
  impacted_successors_count: number;
  direct_predecessor_count: number;
}

export interface MilestoneRisk {
  activity_id: string;
  code: string | null;
  name: string;
  planned_date: string | null;
  current_date: string | null;
  slippage_days: number | null;
  status: "delayed" | "early" | "on_schedule" | "unspecified";
  is_critical: boolean;
  driving_delayed_predecessors_count: number;
}

export interface DelayAttributionData {
  has_baseline: boolean;
  baseline_name: string | null;
  total_delayed_activities: number;
  primary_delay_drivers: DelayDriver[];
  consequential_delays: DelayDriver[];
  milestone_risks: MilestoneRisk[];
}

export interface ForecastAnalyticsData {
  project_completion_source: AnalyticsProjectCompletionProvenance;
  source_note: string;
  baseline_completion_date: string | null;
  current_projected_completion_date: string | null;
  latest_activity_finish_date: string | null;
  completion_variance_days: number | null;
  velocity_ratio: number | null;
  velocity_status: "ahead" | "on_pace" | "behind" | "insufficient_data";
  run_rate_forecast_finish: string | null;
  forecast_slippage_days: number | null;
  confidence_rating: "high" | "medium" | "low" | "uncalibrated";
  confidence_explanation: string;
}

export interface AIInsightAction {
  title: string;
  description: string;
  priority: "high" | "medium" | "low";
  related_activity_codes?: string[];
}

export interface AIInsightsData {
  source: "gemini_service" | "deterministic_rules";
  executive_briefing: string;
  key_risks: string[];
  recommended_actions: AIInsightAction[];
  generated_at: string;
  disclaimer: string;
}

export interface ExecutiveDashboardPayload {
  project_id: string;
  project_name: string;
  upload_id: string;
  filename: string;
  upload_date: string;
  data_date: string | null;
  baseline_id: string | null;
  baseline_name: string | null;
  data_quality: AnalyticsDataQuality;
  health: ScheduleHealthData;
  risk: CriticalRiskData;
  progress: ProgressAnalyticsData;
  delays: DelayAttributionData;
  forecast: ForecastAnalyticsData;
  ai_insights?: AIInsightsData;
}

export async function getExecutiveDashboard(
  projectId: string,
  uploadId?: string,
  baselineId?: string,
  includeAi = false,
): Promise<ExecutiveDashboardPayload> {
  const params = new URLSearchParams();
  if (uploadId) params.set("upload_id", uploadId);
  if (baselineId) params.set("baseline_id", baselineId);
  if (includeAi) params.set("include_ai", "true");
  const query = params.toString() ? `?${params.toString()}` : "";
  return request(`/projects/${projectId}/dashboard${query}`);
}

export async function generateAIInsights(
  projectId: string,
  uploadId?: string,
  baselineId?: string,
): Promise<AIInsightsData> {
  return request(`/projects/${projectId}/analytics/ai-insights`, {
    method: "POST",
    body: JSON.stringify({ upload_id: uploadId, baseline_id: baselineId }),
  });
}

/* =========================================================================
 * PHASE 14: Portfolio, S-Curves, Simulation & Reporting
 * ========================================================================= */

// Module 14.1: Workspace Portfolio Intelligence
export type PortfolioRiskLevel = "low" | "medium" | "high" | "critical" | "uncalibrated";

export interface PortfolioProjectSummary {
  project_id: string;
  project_name: string;
  client_name: string | null;
  created_at: string;
  latest_upload_id: string | null;
  latest_upload_filename: string | null;
  latest_upload_date: string | null;
  data_date: string | null;
  health_score: number | null;
  health_grade: "A" | "B" | "C" | "D" | "F" | null;
  health_status: string | null;
  total_activities: number;
  critical_activities_count: number | null;
  critical_activities_pct: number | null;
  overdue_activities_count: number | null;
  projected_completion_date: string | null;
  baseline_completion_date: string | null;
  completion_variance_days: number | null;
  criticality_source: string | null;
  has_active_baseline: boolean;
  has_circular_dependency: boolean;
  risk_level: PortfolioRiskLevel;
}

export interface PortfolioSummary {
  company_id: string;
  total_projects: number;
  projects_with_schedules: number;
  average_health_score: number | null;
  health_grade_distribution: {
    A: number;
    B: number;
    C: number;
    D: number;
    F: number;
    uncalibrated: number;
  };
  total_activities: number;
  total_critical_activities: number;
  total_overdue_activities: number;
  projects_at_risk: number;
  projects: PortfolioProjectSummary[];
  calculation_timestamp: string;
}

export async function getPortfolioSummary(): Promise<PortfolioSummary> {
  return request("/portfolio/summary");
}

export async function getPortfolioProjects(): Promise<{ projects: PortfolioProjectSummary[] }> {
  return request("/portfolio/projects");
}

// Module 14.2: Multi-Period S-Curves
export interface SCurveDataPoint {
  date: string;
  timestamp_ms: number;
  planned_early_pct: number;
  planned_late_pct: number | null;
  actual_pct: number | null;
  forecast_pct: number | null;
  baseline_pct: number | null;
}

export interface SCurvePayload {
  project_id: string;
  upload_id: string;
  data_date: string | null;
  start_date: string;
  planned_finish_date: string | null;
  projected_finish_date: string | null;
  baseline_finish_date: string | null;
  granularity: "week" | "month";
  current_actual_progress_pct: number;
  points: SCurveDataPoint[];
  provenance: {
    has_late_dates: boolean;
    has_baseline: boolean;
    calculation_method: string;
    assumptions: string[];
  };
}

export async function getSCurve(
  projectId: string,
  params?: { upload_id?: string; baseline_id?: string; granularity?: "week" | "month" },
): Promise<SCurvePayload> {
  const query = new URLSearchParams();
  if (params?.upload_id) query.set("upload_id", params.upload_id);
  if (params?.baseline_id) query.set("baseline_id", params.baseline_id);
  if (params?.granularity) query.set("granularity", params.granularity);
  const qStr = query.toString() ? `?${query.toString()}` : "";
  return request(`/projects/${projectId}/analytics/scurve${qStr}`);
}

// Module 14.3: What-If Simulation & Delay Recovery
export interface ActivityDurationOverride {
  activity_id: string;
  duration_hours?: number;
  duration_delta_pct?: number;
}

export interface RelationshipOverride {
  action: "add" | "remove" | "modify";
  predecessor_id: string;
  successor_id: string;
  type?: "FS" | "SS" | "FF" | "SF";
  lag_hours?: number;
}

export interface SimulationOverrides {
  activity_overrides?: ActivityDurationOverride[];
  relationship_overrides?: RelationshipOverride[];
}

export interface SimulatedActivityComparison {
  activity_id: string;
  code: string | null;
  name: string;
  base_duration_hours: number;
  simulated_duration_hours: number;
  duration_delta_hours: number;
  base_early_start_hours: number | null;
  simulated_early_start_hours: number | null;
  base_early_finish_hours: number | null;
  simulated_early_finish_hours: number | null;
  base_total_float_hours: number | null;
  simulated_total_float_hours: number | null;
  base_is_critical: boolean;
  simulated_is_critical: boolean;
  float_delta_hours: number;
  finish_delta_hours: number;
  criticality_shift: "none" | "became_critical" | "became_non_critical" | "remained_critical";
}

export interface SimulationResult {
  ok: boolean;
  base_project_finish_hours: number | null;
  simulated_project_finish_hours: number | null;
  variance_hours: number;
  variance_days: number;
  issues: string[];
  impact_summary: {
    critical_activities_added: string[];
    critical_activities_removed: string[];
    total_critical_count_before: number;
    total_critical_count_after: number;
    average_float_delta_hours: number;
    max_delayed_activity: { id: string; code: string | null; name: string; delta_hours: number } | null;
    max_accelerated_activity: { id: string; code: string | null; name: string; delta_hours: number } | null;
  };
  activity_comparisons: SimulatedActivityComparison[];
  feasibility_assessment: {
    feasibility_score: number;
    level: "high" | "moderate" | "low" | "unrealistic";
    recommendations: string[];
    warnings: string[];
  };
}

export interface SavedScenario {
  id: string;
  project_id: string;
  company_id: string;
  base_upload_id: string;
  name: string;
  description: string | null;
  overrides: SimulationOverrides;
  simulation_result: SimulationResult;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export async function runSimulation(
  projectId: string,
  body: { upload_id?: string; overrides?: SimulationOverrides },
): Promise<{ project_id: string; upload_id: string; result: SimulationResult }> {
  return request(`/projects/${projectId}/simulation/run`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function listScenarios(projectId: string): Promise<{ scenarios: SavedScenario[] }> {
  return request(`/projects/${projectId}/scenarios`);
}

export async function createScenario(
  projectId: string,
  body: {
    base_upload_id?: string;
    name: string;
    description?: string;
    overrides?: SimulationOverrides;
    simulation_result?: SimulationResult;
  },
): Promise<SavedScenario> {
  return request(`/projects/${projectId}/scenarios`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function deleteScenario(projectId: string, scenarioId: string): Promise<void> {
  return request(`/projects/${projectId}/scenarios/${scenarioId}`, {
    method: "DELETE",
  });
}

// Module 14.4: Executive Reporting URLs
export function getHealthReportCsvUrl(projectId: string, uploadId?: string): string {
  const q = uploadId ? `?upload_id=${encodeURIComponent(uploadId)}` : "";
  return `${apiBase}/projects/${projectId}/reports/health.csv${q}`;
}

export function getComparisonReportCsvUrl(projectId: string, uploadId?: string, baselineId?: string): string {
  const p = new URLSearchParams();
  if (uploadId) p.set("upload_id", uploadId);
  if (baselineId) p.set("baseline_id", baselineId);
  const q = p.toString() ? `?${p.toString()}` : "";
  return `${apiBase}/projects/${projectId}/reports/comparison.csv${q}`;
}

export function getCriticalPathReportCsvUrl(projectId: string, uploadId?: string): string {
  const q = uploadId ? `?upload_id=${encodeURIComponent(uploadId)}` : "";
  return `${apiBase}/projects/${projectId}/reports/critical-path.csv${q}`;
}

export function getExecutiveReportHtmlUrl(projectId: string, uploadId?: string, baselineId?: string): string {
  const p = new URLSearchParams();
  if (uploadId) p.set("upload_id", uploadId);
  if (baselineId) p.set("baseline_id", baselineId);
  const q = p.toString() ? `?${p.toString()}` : "";
  return `${apiBase}/projects/${projectId}/reports/executive-summary.html${q}`;
}

// ==========================================
// Phase 15: Lookahead & Field Commitments API
// ==========================================

export type VarianceCategory =
  | "LABOR"
  | "MATERIAL"
  | "EQUIPMENT"
  | "DESIGN_RFI"
  | "PREDECESSOR_TRADE"
  | "WEATHER"
  | "PERMIT_INSPECTION"
  | "CLIENT_CHANGE"
  | "OTHER";

export type CommitmentStatus =
  | "committed"
  | "in_progress"
  | "completed"
  | "delayed"
  | "cancelled";

export type ReadinessStatus =
  | "READY"
  | "BLOCKED"
  | "UNVERIFIABLE"
  | "NO_PREDECESSORS";

export interface BlockingPredecessorInfo {
  predecessor_id: string;
  predecessor_code: string | null;
  predecessor_name: string;
  relationship_type: string;
  lag_hours: number;
  status: string | null;
  reason: string;
}

export interface PredecessorReadinessResult {
  status: ReadinessStatus;
  is_ready: boolean;
  explanation: string;
  blocking_predecessors: BlockingPredecessorInfo[];
  total_predecessors: number;
  satisfied_predecessors: number;
  unverifiable_predecessors: number;
}

export interface LookaheadActivity {
  source_id: string;
  code: string | null;
  name: string;
  type: string | null;
  status: string | null;
  planned_start: string | null;
  planned_finish: string | null;
  actual_start: string | null;
  actual_finish: string | null;
  duration_hours: number | null;
  total_float_hours: number | null;
  free_float_hours: number | null;
  is_critical: boolean;
  is_near_critical: boolean;
  is_milestone: boolean;
  readiness: PredecessorReadinessResult;
  week_number: number;
  assigned_trade_id?: string | null;
  assigned_trade_name?: string | null;
  assigned_trade_color?: string | null;
  active_commitment?: {
    id: string;
    work_plan_id: string;
    status: CommitmentStatus;
    committed_date: string;
    completed_date: string | null;
    variance_category: VarianceCategory | null;
  } | null;
}

export interface LookaheadWindowResult {
  project_id: string;
  upload_id: string;
  data_date: string;
  window_days: number;
  window_start: string;
  window_end: string;
  total_activities_in_window: number;
  critical_activities_count: number;
  near_critical_activities_count: number;
  blocked_activities_count: number;
  unverifiable_readiness_count: number;
  weeks: Array<{
    week_number: number;
    week_start: string;
    week_end: string;
    activities: LookaheadActivity[];
  }>;
}

export interface ProjectTrade {
  id: string;
  company_id: string;
  project_id: string;
  name: string;
  trade_code: string | null;
  contact_name: string | null;
  contact_email: string | null;
  color: string;
  created_at: string;
  updated_at: string;
}

export interface WeeklyWorkPlan {
  id: string;
  company_id: string;
  project_id: string;
  upload_id: string;
  plan_week_start: string;
  plan_week_end: string;
  status: "active" | "closed" | "archived";
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  metrics?: {
    total_commitments: number;
    completed: number;
    delayed: number;
    in_progress: number;
    cancelled: number;
    on_time_completed: number;
    ppc: number | null;
    on_time_rate: number | null;
  };
}

export interface LookaheadCommitment {
  id: string;
  company_id: string;
  work_plan_id: string;
  project_id: string;
  upload_id: string;
  activity_source_id: string;
  trade_id: string | null;
  trade_name?: string | null;
  trade_color?: string | null;
  snapshot_activity_code: string | null;
  snapshot_activity_name: string | null;
  snapshot_planned_start: string | null;
  snapshot_planned_finish: string | null;
  snapshot_is_critical: boolean;
  committed_date: string;
  status: CommitmentStatus;
  completed_date: string | null;
  variance_category: VarianceCategory | null;
  variance_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TradeReliabilityScore {
  trade_id: string;
  trade_name: string;
  trade_code: string | null;
  color: string;
  total_commitments: number;
  active_commitments: number;
  completed_commitments: number;
  on_time_completed: number;
  delayed_commitments: number;
  cancelled_commitments: number;
  ppc: number | null;
  on_time_rate: number | null;
  dominant_variance_category: VarianceCategory | null;
}

export interface VarianceParetoItem {
  category: VarianceCategory;
  count: number;
  percentage: number;
  cumulative_percentage: number;
}

export interface LookaheadAnalyticsResult {
  project_id: string;
  total_plans: number;
  active_plan_id: string | null;
  overall_metrics: {
    total_commitments: number;
    completed_commitments: number;
    on_time_completed: number;
    delayed_commitments: number;
    cancelled_commitments: number;
    overall_ppc: number | null;
    overall_on_time_rate: number | null;
  };
  weekly_ppc_trend: Array<{
    plan_id: string;
    plan_week_start: string;
    plan_week_end: string;
    status: string;
    total_commitments: number;
    net_commitments: number;
    completed: number;
    on_time_completed: number;
    ppc: number | null;
    on_time_rate: number | null;
  }>;
  subcontractor_reliability: TradeReliabilityScore[];
  variance_pareto: VarianceParetoItem[];
}

export async function getRollingLookahead(
  projectId: string,
  uploadId?: string,
  windowDays = 21,
): Promise<LookaheadWindowResult> {
  const p = new URLSearchParams();
  if (uploadId) p.set("upload_id", uploadId);
  p.set("window_days", String(windowDays));
  return request(`/projects/${projectId}/lookahead?${p.toString()}`);
}

export async function getProjectTrades(projectId: string): Promise<ProjectTrade[]> {
  const res = await request<{ trades: ProjectTrade[] }>(`/projects/${projectId}/trades`);
  return res.trades;
}

export async function createProjectTrade(
  projectId: string,
  data: {
    name: string;
    trade_code?: string;
    contact_name?: string;
    contact_email?: string;
    color?: string;
  },
): Promise<ProjectTrade> {
  return request(`/projects/${projectId}/trades`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function deleteProjectTrade(projectId: string, tradeId: string): Promise<void> {
  return request(`/projects/${projectId}/trades/${tradeId}`, {
    method: "DELETE",
  });
}

export async function getWeeklyWorkPlans(projectId: string): Promise<WeeklyWorkPlan[]> {
  const res = await request<{ work_plans: WeeklyWorkPlan[] }>(`/projects/${projectId}/work-plans`);
  return res.work_plans;
}

export async function createWeeklyWorkPlan(
  projectId: string,
  data: {
    upload_id: string;
    plan_week_start: string;
    plan_week_end?: string;
    notes?: string;
  },
): Promise<WeeklyWorkPlan> {
  return request(`/projects/${projectId}/work-plans`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function getWorkPlanCommitments(
  projectId: string,
  planId: string,
): Promise<LookaheadCommitment[]> {
  const res = await request<{ commitments: LookaheadCommitment[] }>(
    `/projects/${projectId}/work-plans/${planId}`,
  );
  return res.commitments;
}

export async function addCommitmentsToPlan(
  projectId: string,
  planId: string,
  items: Array<{
    activity_source_id: string;
    trade_id?: string | null;
    committed_date: string;
  }>,
): Promise<LookaheadCommitment[]> {
  const res = await request<{ commitments: LookaheadCommitment[] }>(
    `/projects/${projectId}/work-plans/${planId}/commitments`,
    {
      method: "POST",
      body: JSON.stringify({ items }),
    },
  );
  return res.commitments;
}

export async function updateCommitmentStatus(
  projectId: string,
  commitmentId: string,
  update: {
    status?: CommitmentStatus;
    completed_date?: string | null;
    variance_category?: VarianceCategory | null;
    variance_notes?: string | null;
    trade_id?: string | null;
    committed_date?: string;
  },
): Promise<LookaheadCommitment> {
  return request(`/projects/${projectId}/commitments/${commitmentId}`, {
    method: "PATCH",
    body: JSON.stringify(update),
  });
}

export async function getLookaheadAnalytics(projectId: string): Promise<LookaheadAnalyticsResult> {
  return request(`/projects/${projectId}/lookahead/analytics`);
}
