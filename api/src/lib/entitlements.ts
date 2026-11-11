// Server-side entitlements + usage enforcement (Phase 6).
//
// The subscription row is the single source of truth for trial state.
// getEntitlements() also records idempotent lifecycle milestones (3-day /
// 1-day trial reminders, expiry) in subscription_events — the unique partial
// index makes each fire exactly once. Email delivery of those reminders is a
// future integration (no mail provider exists yet); the events are the
// provider-agnostic trigger point.
import { pool } from "../db/pool";

export type Limits = { projects?: number; users?: number; monthly_uploads?: number; storage_mb?: number };

export type Entitlements = {
  company_id: string;
  company_name: string;
  company_status: "active" | "suspended";
  subscription_status: "trialing" | "active" | "past_due" | "expired" | "canceled";
  plan_id: string;
  trial_ends_at: string | null;
  days_left: number | null; // trial days remaining; null when not trialing
  writable: boolean; // false = suspended or expired trial without active subscription
  read_only_reason: string | null;
  features: Record<string, unknown>;
  limits: Limits;
  usage: { projects: number; users: number; monthly_uploads: number; storage_bytes: number };
};

export class EntitlementError extends Error {
  constructor(message: string, public status: number, public field = "subscription") {
    super(message);
  }
}

/** Serializes count-then-insert limit checks per company (Phase 7). Callers
 *  run BEGIN → lockCompany → read usage → check limit → insert → COMMIT; the
 *  transaction-scoped advisory lock guarantees concurrent requests cannot
 *  both pass the same limit check. */
export async function lockCompany(client: { query: (sql: string, vals?: unknown[]) => Promise<unknown> }, companyId: string) {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [companyId]);
}

/** Precise, duplicate-proof usage: always computed from the source tables, never accumulated counters. */
async function computeUsage(companyId: string) {
  const { rows } = await pool.query<{ projects: string; users: string; monthly_uploads: string; storage_bytes: string }>(
    `SELECT
       (SELECT count(*) FROM projects WHERE company_id = $1) AS projects,
       (SELECT count(*) FROM company_memberships WHERE company_id = $1) AS users,
       (SELECT count(*) FROM uploads u JOIN projects p ON p.id = u.project_id
          WHERE p.company_id = $1 AND u.created_at >= date_trunc('month', now())) AS monthly_uploads,
       (SELECT coalesce(sum(u.size_bytes), 0) FROM uploads u JOIN projects p ON p.id = u.project_id
          WHERE p.company_id = $1) AS storage_bytes`,
    [companyId],
  );
  return {
    projects: Number(rows[0].projects),
    users: Number(rows[0].users),
    monthly_uploads: Number(rows[0].monthly_uploads),
    storage_bytes: Number(rows[0].storage_bytes),
  };
}

async function recordMilestone(companyId: string, action: string, userId: string | null, details: Record<string, unknown>) {
  // The conflict target must repeat the partial index's WHERE clause; combined
  // with DO NOTHING each milestone fires exactly once.
  await pool.query(
    `INSERT INTO subscription_events (company_id, user_id, action, details)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (company_id, action) WHERE action IN ('trial_reminder_3d','trial_reminder_1d','trial_expired') DO NOTHING`,
    [companyId, userId, action, JSON.stringify(details)],
  );
}

export async function getEntitlements(companyId: string, userId: string | null): Promise<Entitlements> {  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.status AS company_status,
            s.status AS subscription_status, s.trial_ends_at, s.current_period_end,
            p.features, p.limits
     FROM companies c
     JOIN subscriptions s ON s.company_id = c.id
     JOIN plans p ON p.id = s.plan_id
     WHERE c.id = $1`,
    [companyId],
  );
  const row = rows[0];
  if (!row) throw new EntitlementError("company has no subscription configured", 500, "company");

  let daysLeft: number | null = null;
  let status = row.subscription_status as Entitlements["subscription_status"];
  const trialEndsAt: string | null = row.trial_ends_at;

  if (status === "trialing") {
    const msLeft = new Date(trialEndsAt!).getTime() - Date.now();
    daysLeft = Math.max(0, Math.ceil(msLeft / 86_400_000));
    if (msLeft <= 0) {
      status = "expired";
      await recordMilestone(companyId, "trial_expired", userId, { trial_ends_at: trialEndsAt });
    } else if (daysLeft <= 3) {
      await recordMilestone(companyId, daysLeft <= 1 ? "trial_reminder_1d" : "trial_reminder_3d", userId, { days_left: daysLeft });
    }
    // A paid subscription restores access even while the trialing row lingers.
    const active = await pool.query(
      `SELECT 1 FROM subscriptions WHERE company_id=$1 AND status='active'`,
      [companyId],
    );
    if (active.rowCount) status = "active";
  }

  const suspended = row.company_status === "suspended";
  const expired = status === "expired" || status === "canceled";
  const writable = !suspended && !expired;
  const readOnlyReason = suspended
    ? "this company is suspended — contact the platform administrator"
    : expired
      ? "your trial has ended — activate a subscription to continue editing"
      : null;

  return {
    company_id: row.id,
    company_name: row.name,
    company_status: row.company_status,
    subscription_status: status,
    plan_id: row.plan_id,
    trial_ends_at: trialEndsAt,
    days_left: daysLeft,
    writable,
    read_only_reason: readOnlyReason,
    features: row.features ?? {},
    limits: row.limits ?? {},
    usage: await computeUsage(companyId),
  };
}

/** Rejects writes for suspended companies and expired trials (403/402 style).
 *  GETs stay allowed: expiry makes a company READ-ONLY, never deleted. */
export async function assertCompanyWritable(companyId: string, userId: string | null): Promise<Entitlements> {
  const ent = await getEntitlements(companyId, userId);
  if (!ent.writable) throw new EntitlementError(ent.read_only_reason!, 403, "subscription");
  return ent;
}

/** Enforce one plan limit. `current` includes the entity about to be created. */
export function assertWithinLimit(ent: Entitlements, dimension: keyof Limits, current: number) {
  const limit = ent.limits[dimension];
  if (typeof limit === "number" && current > limit) {
    throw new EntitlementError(
      `plan limit reached: ${dimension} (${current} > ${limit}) — upgrade to continue`,
      403,
      "limits",
    );
  }
}
