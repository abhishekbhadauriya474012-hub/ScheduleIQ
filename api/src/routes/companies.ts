// Company (tenant) routes — Phase 6. All company-scoped authorization is
// enforced here against company_memberships; the frontend never decides.
import { Router } from "express";
import { pool } from "../db/pool";
import { requireAuth, requireCompanyAdmin, requireCompanyOwner, type CompanyRole } from "../middleware/auth";
import { assertWithinLimit, assertCompanyWritable, EntitlementError, getEntitlements, lockCompany } from "../lib/entitlements";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((e) => {
      if (e instanceof EntitlementError) return res.status(e.status).json({ errors: [{ field: e.field, message: e.message }] });
      next(e);
    });
const badReq = (res: any, field: string, message: string, status = 400) =>
  res.status(status).json({ errors: [{ field, message }] });

const ROLES: ReadonlySet<string> = new Set(["owner", "company_admin", "project_manager", "member"]);

// Resolves :id to a membership of the caller; 404 without existence leak for
// non-members (a company you are not in simply "does not exist").
async function membershipAt(req: any) {
  const { rows } = await pool.query(
    `SELECT m.company_id, m.role, c.name FROM company_memberships m
     JOIN companies c ON c.id = m.company_id
     WHERE m.company_id=$1 AND m.user_id=$2`,
    [req.params.id, req.userId],
  );
  return rows[0] ?? null;
}

export const companiesRouter = Router();

companiesRouter.use(requireAuth);

// Onboarding step 2: create a workspace; creator becomes its Company Owner and
// the company starts a 14-day free trial on the default plan (no card needed).
companiesRouter.post(
  "/",
  wrap(async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 200) return badReq(res, "name", "company name required (max 200 chars)");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const plan = (await client.query(`SELECT id FROM plans WHERE is_default AND active ORDER BY created_at LIMIT 1`)).rows[0];
      if (!plan) throw new Error("no default plan configured");
      const { rows } = await client.query(
        `INSERT INTO companies (name, created_by) VALUES ($1, $2) RETURNING id, name, created_at`,
        [name, req.userId],
      );
      const company = rows[0];
      await client.query(`INSERT INTO company_memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')`, [company.id, req.userId]);
      await client.query(
        `INSERT INTO subscriptions (company_id, plan_id, status, trial_ends_at)
         VALUES ($1, $2, 'trialing', now() + interval '14 days')`,
        [company.id, plan.id],
      );
      await client.query(
        `INSERT INTO subscription_events (company_id, user_id, action, details) VALUES ($1, $2, 'trial_started', $3)`,
        [company.id, req.userId, JSON.stringify({ plan: plan.id, trial_days: 14 })],
      );
      await client.query("COMMIT");
      res.status(201).json({ ...company, role: "owner" });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);

// The caller's workspaces (for the workspace picker + onboarding check).
companiesRouter.get(
  "/",
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.status, m.role, m.created_at AS joined_at
       FROM company_memberships m JOIN companies c ON c.id = m.company_id
       WHERE m.user_id = $1 ORDER BY m.created_at`,
      [req.userId],
    );
    res.json(rows);
  }),
);

companiesRouter.get(
  "/:id",
  wrap(async (req, res) => {
    const membership = await membershipAt(req);
    if (!membership) return badReq(res, "company", "not found", 404);
    const ent = await getEntitlements(membership.company_id, req.userId);
    res.json({ company: { id: ent.company_id, name: ent.company_name, status: ent.company_status }, my_role: membership.role, entitlements: ent });
  }),
);

companiesRouter.patch(
  "/:id",
  wrap(async (req, res) => {
    const membership = await membershipAt(req);
    if (!membership) return badReq(res, "company", "not found", 404);
    if (!["owner", "company_admin"].includes(membership.role)) return badReq(res, "authorization", "company admin role required", 403);
    await assertCompanyWritable(req.params.id, req.userId);
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 200) return badReq(res, "name", "company name required (max 200 chars)");
    const { rows } = await pool.query(`UPDATE companies SET name=$2, updated_at=now() WHERE id=$1 RETURNING id, name`, [req.params.id, name]);
    res.json(rows[0]);
  }),
);

companiesRouter.get(
  "/:id/members",
  wrap(async (req, res) => {
    const membership = await membershipAt(req);
    if (!membership) return badReq(res, "company", "not found", 404);
    if (!["owner", "company_admin"].includes(membership.role)) return badReq(res, "authorization", "company admin role required", 403);
    const { rows } = await pool.query(
      `SELECT m.user_id, m.role, m.created_at AS joined_at, u.email
       FROM company_memberships m JOIN users u ON u.id = m.user_id
       WHERE m.company_id = $1 ORDER BY m.created_at`,
      [req.params.id],
    );
    res.json(rows);
  }),
);

// Provision a member by email. Email invitations are NOT implemented (no mail
// provider exists) — the target user must already be registered; the API says
// so plainly instead of pretending.
companiesRouter.post(
  "/:id/members",
  wrap(async (req, res) => {
    const membership = await membershipAt(req);
    if (!membership) return badReq(res, "company", "not found", 404);
    if (!["owner", "company_admin"].includes(membership.role)) return badReq(res, "authorization", "company admin role required", 403);
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const role = req.body?.role ?? "member";
    if (!ROLES.has(role)) return badReq(res, "role", `role must be one of: ${[...ROLES].join(", ")}`);
    if (role === "owner" && membership.role !== "owner") return badReq(res, "role", "only the company owner can grant the owner role", 403);

    await assertCompanyWritable(req.params.id, req.userId);
    const user = (await pool.query(`SELECT id FROM users WHERE email=$1`, [email])).rows[0];
    if (!user) return badReq(res, "email", "no registered user with that email — ask them to register first (email invitations are not implemented yet)", 404);

    // seat limit + insert under the company lock: concurrent adds cannot
    // both claim the last free seat
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await lockCompany(client, req.params.id);
      const ent = await getEntitlements(req.params.id, req.userId);
      assertWithinLimit(ent, "users", ent.usage.users + 1);
      await client.query(
        `INSERT INTO company_memberships (company_id, user_id, role) VALUES ($1, $2, $3)`,
        [req.params.id, user.id, role],
      );
      await client.query("COMMIT");
    } catch (e: any) {
      await client.query("ROLLBACK");
      if (e.code === "23505") return badReq(res, "email", "user is already a member of this company", 409);
      throw e;
    } finally {
      client.release();
    }
    res.status(201).json({ user_id: user.id, email, role });
  }),
);

companiesRouter.patch(
  "/:id/members/:userId",
  wrap(async (req, res) => {
    const membership = await membershipAt(req);
    if (!membership) return badReq(res, "company", "not found", 404);
    if (!["owner", "company_admin"].includes(membership.role)) return badReq(res, "authorization", "company admin role required", 403);
    await assertCompanyWritable(req.params.id, req.userId);
    const role = req.body?.role;
    if (!ROLES.has(role)) return badReq(res, "role", `role must be one of: ${[...ROLES].join(", ")}`);
    if (role === "owner" && membership.role !== "owner") return badReq(res, "role", "only the company owner can grant the owner role", 403);
    const target = (await pool.query(`SELECT role FROM company_memberships WHERE company_id=$1 AND user_id=$2`, [req.params.id, req.params.userId])).rows[0];
    if (!target) return badReq(res, "member", "not found", 404);
    // The single owner cannot be demoted — a company must always have one.
    if (target.role === "owner" && role !== "owner") {
      const owners = await pool.query(`SELECT count(*) FROM company_memberships WHERE company_id=$1 AND role='owner'`, [req.params.id]);
      if (Number(owners.rows[0].count) <= 1) return badReq(res, "role", "cannot demote the only owner", 409);
    }
    await pool.query(`UPDATE company_memberships SET role=$3 WHERE company_id=$1 AND user_id=$2`, [req.params.id, req.params.userId, role]);
    res.json({ user_id: req.params.userId, role });
  }),
);

companiesRouter.delete(
  "/:id/members/:userId",
  wrap(async (req, res) => {
    const membership = await membershipAt(req);
    if (!membership) return badReq(res, "company", "not found", 404);
    if (!["owner", "company_admin"].includes(membership.role)) return badReq(res, "authorization", "company admin role required", 403);
    await assertCompanyWritable(req.params.id, req.userId);
    const target = (await pool.query(`SELECT role FROM company_memberships WHERE company_id=$1 AND user_id=$2`, [req.params.id, req.params.userId])).rows[0];
    if (!target) return badReq(res, "member", "not found", 404);
    if (target.role === "owner") return badReq(res, "member", "the company owner cannot be removed", 409);
    const { rowCount } = await pool.query(`DELETE FROM company_memberships WHERE company_id=$1 AND user_id=$2`, [req.params.id, req.params.userId]);
    if (!rowCount) return badReq(res, "member", "not found", 404);
    res.status(204).end();
  }),
);

export type { CompanyRole };
