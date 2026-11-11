// Platform administration — Phase 6. Separate from company administration:
// only users.role in ('platform_super_admin','admin') pass requirePlatformAdmin
// (DB-checked on every call). The role is grantable only via
// scripts/bootstrap-super-admin.ts, which requires direct DB access.
import { Router } from "express";
import { pool } from "../db/pool";
import { requirePlatformAdmin } from "../middleware/auth";
import { getEntitlements } from "../lib/entitlements";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const badReq = (res: any, field: string, message: string, status = 400) =>
  res.status(status).json({ errors: [{ field, message }] });

const SUBSCRIPTION_STATUSES = new Set(["active", "past_due", "expired", "canceled", "trialing"]);

export const platformRouter = Router();

platformRouter.use(requirePlatformAdmin);

platformRouter.get(
  "/companies",
  wrap(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.status, c.created_at,
              s.plan_id, s.status AS subscription_status, s.trial_ends_at, s.current_period_end,
              (SELECT count(*) FROM company_memberships m WHERE m.company_id = c.id) AS users,
              (SELECT count(*) FROM projects p WHERE p.company_id = c.id) AS projects
       FROM companies c
       LEFT JOIN subscriptions s ON s.company_id = c.id
       ORDER BY c.created_at DESC`,
    );
    res.json(rows);
  }),
);

platformRouter.get(
  "/stats",
  wrap(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT
         (SELECT count(*) FROM companies) AS companies,
         (SELECT count(*) FROM companies WHERE status='suspended') AS suspended,
         (SELECT count(*) FROM subscriptions WHERE status='trialing' AND trial_ends_at > now()) AS active_trials,
         (SELECT count(*) FROM subscriptions WHERE status='trialing' AND trial_ends_at <= now()) AS expired_trials,
         (SELECT count(*) FROM subscriptions WHERE status='active') AS active_subscriptions,
         (SELECT count(*) FROM users) AS users,
         (SELECT count(*) FROM projects) AS projects,
         (SELECT count(*) FROM uploads) AS uploads`,
    );
    res.json(rows[0]);
  }),
);

platformRouter.get(
  "/companies/:id",
  wrap(async (req, res) => {
    const company = (await pool.query(`SELECT id, name, status, created_at FROM companies WHERE id=$1`, [req.params.id])).rows[0];
    if (!company) return badReq(res, "company", "not found", 404);
    const ent = await getEntitlements(company.id, null);
    const { rows: events } = await pool.query(
      `SELECT e.*, u.email AS user_email FROM subscription_events e
       LEFT JOIN users u ON u.id = e.user_id
       WHERE e.company_id=$1 ORDER BY e.created_at DESC LIMIT 100`,
      [company.id],
    );
    res.json({ company, entitlements: ent, events });
  }),
);

platformRouter.post(
  "/companies/:id/suspend",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE companies SET status='suspended', updated_at=now() WHERE id=$1 AND status='active' RETURNING id`,
      [req.params.id],
    );
    if (!rows.length) return badReq(res, "company", "not found or already suspended", 404);
    await pool.query(
      `INSERT INTO subscription_events (company_id, user_id, action) VALUES ($1, $2, 'company_suspended')`,
      [req.params.id, req.userId],
    );
    res.json({ id: req.params.id, status: "suspended" });
  }),
);

platformRouter.post(
  "/companies/:id/reactivate",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE companies SET status='active', updated_at=now() WHERE id=$1 AND status='suspended' RETURNING id`,
      [req.params.id],
    );
    if (!rows.length) return badReq(res, "company", "not found or not suspended", 404);
    await pool.query(
      `INSERT INTO subscription_events (company_id, user_id, action) VALUES ($1, $2, 'company_reactivated')`,
      [req.params.id, req.userId],
    );
    res.json({ id: req.params.id, status: "active" });
  }),
);

// Provider-agnostic manual subscription activation. When a real payment
// gateway arrives, its webhooks will drive the same subscriptions table (and
// record payment_events) — the entitlement checks never change.
platformRouter.post(
  "/companies/:id/subscription",
  wrap(async (req, res) => {
    const { plan_id, status } = req.body ?? {};
    if (!SUBSCRIPTION_STATUSES.has(status)) {
      return badReq(res, "status", `status must be one of: ${[...SUBSCRIPTION_STATUSES].join(", ")}`);
    }
    const plan = (await pool.query(`SELECT id FROM plans WHERE id=$1 AND active`, [plan_id ?? ""])).rows[0];
    if (!plan) return badReq(res, "plan_id", "unknown or inactive plan");
    const months = Number(req.body?.months ?? 1);
    if (!Number.isInteger(months) || months < 1 || months > 36) return badReq(res, "months", "months must be an integer 1-36");
    const { rows } = await pool.query(
      `UPDATE subscriptions
       SET status=$2, current_period_end = CASE WHEN $2 = 'active' THEN now() + make_interval(months => $3::int) ELSE NULL END,
           updated_at=now()
       WHERE company_id=$1 RETURNING *`,
      [req.params.id, status, months],
    );
    if (!rows.length) return badReq(res, "company", "not found", 404);
    await pool.query(
      `INSERT INTO subscription_events (company_id, user_id, action, details)
       VALUES ($1, $2, $3, $4)`,
      [req.params.id, req.userId, status === "active" ? "subscription_activated" : "subscription_canceled", JSON.stringify({ plan_id: plan.id, status, months })],
    );
    res.json(rows[0]);
  }),
);

platformRouter.get(
  "/plans",
  wrap(async (_req, res) => res.json(await pool.query(`SELECT * FROM plans ORDER BY created_at`).then((r) => r.rows))),
);

platformRouter.patch(
  "/plans/:id",
  wrap(async (req, res) => {
    const b = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (b.name !== undefined) patch.name = String(b.name).trim();
    if (b.features !== undefined && typeof b.features === "object" && !Array.isArray(b.features)) patch.features = b.features;
    if (b.limits !== undefined && typeof b.limits === "object" && !Array.isArray(b.limits)) patch.limits = b.limits;
    if (b.active !== undefined) patch.active = Boolean(b.active);
    if (b.price_cents !== undefined) patch.price_cents = b.price_cents === null ? null : Number(b.price_cents);
    if (b.currency !== undefined) patch.currency = b.currency === null ? null : String(b.currency);
    if (!Object.keys(patch).length) return badReq(res, "body", "no updatable fields provided");
    const { rows } = await pool.query(
      `UPDATE plans SET ${Object.keys(patch).map((k, i) => `${k}=$${i + 2}`).join(", ")}, updated_at=now() WHERE id=$1 RETURNING *`,
      [req.params.id, ...Object.values(patch)],
    );
    if (!rows.length) return badReq(res, "plan", "not found", 404);
    res.json(rows[0]);
  }),
);

// Platform-level audit: subscription lifecycle events across all companies.
platformRouter.get(
  "/audit",
  wrap(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT e.*, u.email AS user_email, c.name AS company_name
       FROM subscription_events e
       JOIN companies c ON c.id = e.company_id
       LEFT JOIN users u ON u.id = e.user_id
       ORDER BY e.created_at DESC LIMIT 200`,
    );
    res.json(rows);
  }),
);
