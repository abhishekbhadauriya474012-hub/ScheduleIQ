import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { auth, loginBearer, TEST_PASSWORD } from "./helpers";

const app = createServer();

// Requires Postgres (docker compose up -d && npm run migrate); skipped otherwise.
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

// ---- fixtures: two companies, three users ----
const stamp = Date.now();
const ownerAEmail = `owner-a-${stamp}@test.dev`;
const ownerBEmail = `owner-b-${stamp}@test.dev`;
const memberAEmail = `member-a-${stamp}@test.dev`;
const superAdminEmail = `super-${stamp}@test.dev`;

let ownerA = "", ownerB = "", memberA = "";
let companyA = "", companyB = "";
let projectA = "", uploadA = "";

async function register(email: string): Promise<string> {
  await request(app).post("/api/auth/register").send({ email, password: TEST_PASSWORD });
  return loginBearer(app, email);
}

beforeAll(async () => {
  ownerA = await register(ownerAEmail);
  ownerB = await register(ownerBEmail);
  memberA = await register(memberAEmail);
  companyA = (await request(app).post("/api/companies").set(auth(ownerA)).send({ name: "Company A" })).body.id;
  companyB = (await request(app).post("/api/companies").set(auth(ownerB)).send({ name: "Company B" })).body.id;
  // memberA joins company A as a plain member
  expect((await request(app).post(`/api/companies/${companyA}/members`).set(auth(ownerA)).send({ email: memberAEmail, role: "member" })).status).toBe(201);
  projectA = (await request(app).post("/api/projects").set(auth(ownerA)).send({ name: "A's project" })).body.id;
  // upload fixture row in A's project (not parsed — metrics endpoint answers 409, but only for A)
  uploadA = (await pool.query(
    `INSERT INTO uploads (project_id, filename, stored_key, size_bytes, ext) VALUES ($1, 'a.xer', 'a-key', 10, 'xer') RETURNING id`,
    [projectA],
  )).rows[0].id;
});

suite("multi-tenant isolation (security)", () => {
  it("company B cannot see or mutate company A's projects (404, no existence leak)", async () => {
    expect((await request(app).get(`/api/projects/${projectA}`).set(auth(ownerB))).status).toBe(404);
    expect((await request(app).delete(`/api/projects/${projectA}`).set(auth(ownerB))).status).toBe(404);
    const listB = await request(app).get("/api/projects").set(auth(ownerB));
    expect(listB.body.some((p: { id: string }) => p.id === projectA)).toBe(false);
  });

  it("company B cannot read company A's uploads or schedules/CPM results", async () => {
    expect((await request(app).get(`/api/uploads/${uploadA}`).set(auth(ownerB))).status).toBe(404);
    expect((await request(app).get(`/api/uploads/${uploadA}/metrics`).set(auth(ownerB))).status).toBe(404);
    expect((await request(app).get(`/api/projects/${projectA}/uploads`).set(auth(ownerB))).status).toBe(404);
    expect((await request(app).post(`/api/projects/${projectA}/uploads`).set(auth(ownerB)).attach("file", Buffer.from("ERMHDR\tx"), { filename: "x.xer" })).status).toBe(404);
  });

  it("the X-Company-Id header cannot be forged to another company", async () => {
    // ownerA IS a member of A only: asking for B's context must be refused
    const r = await request(app).get("/api/projects").set(auth(ownerA)).set("x-company-id", companyB);
    expect(r.status).toBe(403);
  });

  it("company B cannot touch company A's metric definitions, formulas or audit logs", async () => {
    const metricA = (await request(app).post("/api/admin/metrics").set(auth(ownerA)).send({ key: `iso_metric_${stamp}`, display_name: "A metric" })).body;
    expect((await request(app).post(`/api/admin/metrics/${metricA.id}/formulas`).set(auth(ownerB)).send({ expression: "ActivityCount" })).status).toBe(404);
    expect((await request(app).get(`/api/admin/metrics/${metricA.id}`).set(auth(ownerB))).status).toBe(404);
    expect((await request(app).get(`/api/admin/metrics/${metricA.id}/audit`).set(auth(ownerB))).status).toBe(404);
    // B's metric list never contains A's metric
    const listB = await request(app).get("/api/admin/metrics").set(auth(ownerB));
    expect(listB.body.metrics.some((m: { id: string }) => m.id === metricA.id)).toBe(false);
  });

  it("plain members cannot perform company-admin operations", async () => {
    expect((await request(app).get(`/api/companies/${companyA}/members`).set(auth(memberA))).status).toBe(403);
    expect((await request(app).post(`/api/companies/${companyA}/members`).set(auth(memberA)).send({ email: "x@y.dev", role: "member" })).status).toBe(403);
    expect((await request(app).get("/api/admin/metrics").set(auth(memberA))).status).toBe(403);
  });

  it("users cannot grant themselves privileged roles", async () => {
    // member tries to promote themselves via the members endpoint
    const me = (await request(app).get("/api/whoami").set(auth(memberA))).body.userId;
    expect((await request(app).patch(`/api/companies/${companyA}/members/${me}`).set(auth(memberA)).send({ role: "owner" })).status).toBe(403);
    // company_admin cannot grant owner
    const adminEmail = `ca-${stamp}@test.dev`;
    await register(adminEmail);
  const adminToken = await loginBearer(app, adminEmail);
    await request(app).post(`/api/companies/${companyA}/members`).set(auth(ownerA)).send({ email: adminEmail, role: "company_admin" });
    expect((await request(app).patch(`/api/companies/${companyA}/members/${me}`).set(auth(adminToken)).send({ role: "owner" })).status).toBe(403);
    // company_admin cannot remove the owner
    const ownerAId = (await request(app).get("/api/whoami").set(auth(ownerA))).body.userId;
    expect((await request(app).delete(`/api/companies/${companyA}/members/${ownerAId}`).set(auth(adminToken))).status).toBe(409);
  });

  it("company admins cannot access platform administration", async () => {
    expect((await request(app).get("/api/platform/companies").set(auth(ownerA))).status).toBe(403);
    expect((await request(app).post(`/api/platform/companies/${companyB}/suspend`).set(auth(ownerA))).status).toBe(403);
    expect((await request(app).get("/api/platform/audit").set(auth(ownerB))).status).toBe(403);
  });

  it("registration never grants platform roles", async () => {
    const role = (await pool.query(`SELECT role FROM users WHERE email=$1`, [ownerAEmail])).rows[0].role;
    expect(role).toBe("user");
  });

  it("platform super admin (bootstrap result) sees all companies and can suspend/reactivate", async () => {
    // simulate the documented bootstrap outcome (script requires DB access — same trust level here)
    await register(superAdminEmail);
    await pool.query(`UPDATE users SET role='platform_super_admin' WHERE email=$1`, [superAdminEmail]);
  const superAdmin = await loginBearer(app, superAdminEmail);
    const list = await request(app).get("/api/platform/companies").set(auth(superAdmin));
    expect(list.status).toBe(200);
    expect(list.body.some((c: { id: string }) => c.id === companyA)).toBe(true);
    expect((await request(app).post(`/api/platform/companies/${companyB}/suspend`).set(auth(superAdmin))).status).toBe(200);
    // suspended company: reads fine, writes blocked
    expect((await request(app).get("/api/projects").set(auth(ownerB))).status).toBe(200);
    expect((await request(app).post("/api/projects").set(auth(ownerB)).send({ name: "X" })).status).toBe(403);
    expect((await request(app).post(`/api/platform/companies/${companyB}/reactivate`).set(auth(superAdmin))).status).toBe(200);
    expect((await request(app).post("/api/projects").set(auth(ownerB)).send({ name: "B project" })).status).toBe(201);
  });

  it("expired trials become read-only and are enforced server-side", async () => {
    await pool.query(`UPDATE subscriptions SET trial_ends_at = now() - interval '1 day' WHERE company_id=$1`, [companyA]);
    const ent = await request(app).get(`/api/companies/${companyA}`).set(auth(ownerA));
    expect(ent.body.entitlements.subscription_status).toBe("expired");
    expect(ent.body.entitlements.writable).toBe(false);
    // reads still work (never delete data, read-only on expiry)
    expect((await request(app).get("/api/projects").set(auth(ownerA))).status).toBe(200);
    // writes blocked: projects, uploads, metrics
    expect((await request(app).post("/api/projects").set(auth(ownerA)).send({ name: "late" })).status).toBe(403);
    expect((await request(app).post(`/api/projects/${projectA}/uploads`).set(auth(ownerA)).attach("file", Buffer.from("x"), { filename: "x.xer" })).status).toBe(403);
    expect((await request(app).post("/api/admin/metrics").set(auth(ownerA)).send({ key: `late_${stamp}`, display_name: "late" })).status).toBe(403);
    // expiry is recorded exactly once (idempotent milestone)
    const events = await pool.query(`SELECT count(*)::int AS n FROM subscription_events WHERE company_id=$1 AND action='trial_expired'`, [companyA]);
    expect(events.rows[0].n).toBe(1);
  });

  it("an active subscription restores write access", async () => {
    const superAdminEmail2 = `super-${stamp}@test.dev`; // registered in the bootstrap test above
  const superAdmin = await loginBearer(app, superAdminEmail2);
    expect((await request(app).post(`/api/platform/companies/${companyA}/subscription`).set(auth(superAdmin)).send({ plan_id: "trial", status: "active", months: 12 })).status).toBe(200);
    expect((await request(app).post("/api/projects").set(auth(ownerA)).send({ name: "back in business" })).status).toBe(201);
    const ent = await request(app).get(`/api/companies/${companyA}`).set(auth(ownerA));
    expect(ent.body.entitlements.subscription_status).toBe("active");
    expect(ent.body.entitlements.writable).toBe(true);
  });

  it("plan limits are enforced server-side (projects)", async () => {
    // fresh company on a tight plan: 1 project max
    await pool.query(
      `INSERT INTO plans (id, name, limits) VALUES ('limit_test', 'Limit Test', '{"projects": 1, "users": 10, "monthly_uploads": 10, "storage_mb": 100}')
       ON CONFLICT (id) DO UPDATE SET limits = '{"projects": 1, "users": 10, "monthly_uploads": 10, "storage_mb": 100}'::jsonb`,
    );
    await pool.query(`UPDATE subscriptions SET plan_id='limit_test' WHERE company_id=$1`, [companyB]);
    await pool.query(`DELETE FROM projects WHERE company_id=$1`, [companyB]); // start from a clean count
    const p1 = await request(app).post("/api/projects").set(auth(ownerB)).send({ name: "first" });
    expect(p1.status).toBe(201);
    const p2 = await request(app).post("/api/projects").set(auth(ownerB)).send({ name: "second" });
    expect(p2.status).toBe(403);
    expect(p2.body.errors[0].message).toMatch(/plan limit reached/);
    await pool.query(`UPDATE subscriptions SET plan_id='trial' WHERE company_id=$1`, [companyB]);
  });

  it("trial reminders fire at 3 and 1 day (once each)", async () => {
    await pool.query(`UPDATE subscriptions SET status='trialing', trial_ends_at = now() + interval '3 days', current_period_end = NULL WHERE company_id=$1`, [companyB]);
    let ent = await request(app).get(`/api/companies/${companyB}`).set(auth(ownerB));
    expect(ent.body.entitlements.days_left).toBe(3);
    ent = await request(app).get(`/api/companies/${companyB}`).set(auth(ownerB));
    expect(ent.body.entitlements.days_left).toBe(3);
    await pool.query(`UPDATE subscriptions SET trial_ends_at = now() + interval '12 hours' WHERE company_id=$1`, [companyB]);
    ent = await request(app).get(`/api/companies/${companyB}`).set(auth(ownerB));
    expect(ent.body.entitlements.days_left).toBe(1);
    const events = await pool.query(
      `SELECT action FROM subscription_events WHERE company_id=$1 AND action IN ('trial_reminder_3d','trial_reminder_1d')`,
      [companyB],
    );
    expect(events.rows.map((r) => r.action).sort()).toEqual(["trial_reminder_1d", "trial_reminder_3d"]);
  });

  it("usage numbers are accurate and never double-counted", async () => {
    const ent = await request(app).get(`/api/companies/${companyB}`).set(auth(ownerB));
    const db = await pool.query(
      `SELECT (SELECT count(*)::int FROM projects WHERE company_id=$1) AS p,
              (SELECT count(*)::int FROM company_memberships WHERE company_id=$1) AS u`,
      [companyB],
    );
    expect(ent.body.entitlements.usage.projects).toBe(db.rows[0].p);
    expect(ent.body.entitlements.usage.users).toBe(db.rows[0].u);
  });
});

afterAll(async () => {
  const emails = [ownerAEmail, ownerBEmail, memberAEmail, superAdminEmail, `ca-${stamp}@test.dev`];
  await pool.query(`DELETE FROM companies WHERE created_by IN (SELECT id FROM users WHERE email = ANY($1))`, [emails]);
  // audit rows survive company deletion (ON DELETE SET NULL) — clear them before the users
  await pool.query(`DELETE FROM formula_audit WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1))`, [emails]);
  await pool.query(`DELETE FROM users WHERE email = ANY($1)`, [emails]);
  await pool.end();
});
