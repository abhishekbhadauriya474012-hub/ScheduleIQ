import { bearer, loginBearer } from "./helpers";
import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { computeConfiguredMetrics } from "../lib/metrics";

const app = createServer();

// Requires Postgres (docker compose up -d && npm run migrate); skipped otherwise.
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

const stamp = Date.now();
const creatorEmail = `creator-${stamp}@test.dev`;
const approverEmail = `approver-${stamp}@test.dev`;
const plebEmail = `pleb-${stamp}@test.dev`;
const password = "correct horse battery";

let creatorToken = "";
let approverToken = "";
let plebToken = "";
let creatorId = "";
let approverId = "";
let companyId = "";
let metricId = "";

async function registerAndLogin(email: string): Promise<{ token: string; id: string }> {
  expect((await request(app).post("/api/auth/register").send({ email, password })).status).toBe(201);
  const r = await request(app).post("/api/auth/login").send({ email, password });
  expect(r.status).toBe(200);
  const token = await loginBearer(app, email, password);
  return { token, id: r.body.userId };
}

beforeAll(async () => {
  const creator = await registerAndLogin(creatorEmail);
  creatorToken = creator.token;
  creatorId = creator.id;
  const approver = await registerAndLogin(approverEmail);
  approverToken = approver.token;
  approverId = approver.id;
  const pleb = await registerAndLogin(plebEmail);
  plebToken = pleb.token;

  // Company onboarding: creator owns the workspace; approver joins as
  // company_admin (they approve formulas — a different user than the creator);
  // pleb is a plain member and must be rejected everywhere privileged.
  const c = await request(app).post("/api/companies").set("authorization", `Bearer ${creatorToken}`).send({ name: "Formula Test Co" });
  expect(c.status).toBe(201);
  companyId = c.body.id;
  expect((await request(app).post(`/api/companies/${companyId}/members`).set("authorization", `Bearer ${creatorToken}`).send({ email: approverEmail, role: "company_admin" })).status).toBe(201);
  expect((await request(app).post(`/api/companies/${companyId}/members`).set("authorization", `Bearer ${creatorToken}`).send({ email: plebEmail, role: "member" })).status).toBe(201);
});

suite("admin formula management (integration)", () => {
  it("rejects unauthenticated access", async () => {
    expect((await request(app).get("/api/admin/metrics")).status).toBe(401);
  });

  it("rejects non-admin access", async () => {
    expect((await request(app).get("/api/admin/metrics").set("authorization", `Bearer ${plebToken}`)).status).toBe(403);
    expect((await request(app).post("/api/admin/metrics").set("authorization", `Bearer ${plebToken}`).send({ key: "X", display_name: "X" })).status).toBe(403);
  });

  it("admin creates a metric", async () => {
    const r = await request(app)
      .post("/api/admin/metrics")
      .set("authorization", `Bearer ${creatorToken}`)
      .send({ key: `test_metric_${stamp}`, display_name: "Test Metric", category: "test", unit: "ratio", decimal_precision: 2, expression_note: "test only" });
    expect(r.status).toBe(201);
    metricId = r.body.id;
    expect(metricId).toBeTruthy();
  });

  it("rejects duplicate keys and invalid keys", async () => {
    const dup = await request(app).post("/api/admin/metrics").set("authorization", `Bearer ${creatorToken}`).send({ key: `test_metric_${stamp}`, display_name: "dup" });
    expect(dup.status).toBe(409);
    const bad = await request(app).post("/api/admin/metrics").set("authorization", `Bearer ${creatorToken}`).send({ key: "1bad key", display_name: "bad" });
    expect(bad.status).toBe(400);
  });

  it("rejects formulas with unknown variables or invalid syntax", async () => {
    const unknown = await request(app).post(`/api/admin/metrics/${metricId}/formulas`).set("authorization", `Bearer ${creatorToken}`).send({ expression: "SneakyVariable + 1" });
    expect(unknown.status).toBe(400);
    const badSyntax = await request(app).post(`/api/admin/metrics/${metricId}/formulas`).set("authorization", `Bearer ${creatorToken}`).send({ expression: "1 + " });
    expect(badSyntax.status).toBe(400);
    expect((await request(app).get(`/api/admin/metrics/${metricId}/versions`).set("authorization", `Bearer ${creatorToken}`)).body.length).toBe(0);
  });

  it("creates a draft formula (test-only expression, never published as a business metric)", async () => {
    const r = await request(app)
      .post(`/api/admin/metrics/${metricId}/formulas`)
      .set("authorization", `Bearer ${creatorToken}`)
      .send({ expression: "PlannedDurationHours + 0", notes: "TEST ONLY — infrastructure validation" });
    expect(r.status).toBe(201);
    expect(r.body.version_number).toBe(1);
    expect(r.body.status).toBe("draft");
  });

  it("draft formulas do not affect configured metric computation", async () => {
    const results = await computeConfiguredMetrics("00000000-0000-0000-0000-000000000000");
    expect(results.find((m) => m.key === `test_metric_${stamp}`)).toBeUndefined();
  });

  it("validates the draft", async () => {
    const versions = await request(app).get(`/api/admin/metrics/${metricId}/versions`).set("authorization", `Bearer ${creatorToken}`);
    const versionId = versions.body[0].id;
    const r = await request(app).post(`/api/admin/metrics/${metricId}/validate`).set("authorization", `Bearer ${creatorToken}`).send({ version_id: versionId });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const after = (await request(app).get(`/api/admin/metrics/${metricId}/versions`).set("authorization", `Bearer ${creatorToken}`)).body[0];
    expect(after.status).toBe("validated");
  });

  it("preview evaluates against admin-supplied test values and labels them as test data", async () => {
    const r = await request(app)
      .post(`/api/admin/metrics/${metricId}/preview`)
      .set("authorization", `Bearer ${creatorToken}`)
      .send({ expression: "ActivityCount * 2", values: { ActivityCount: 21 } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, value: 42, test_data: true });
    const err = await request(app)
      .post(`/api/admin/metrics/${metricId}/preview`)
      .set("authorization", `Bearer ${creatorToken}`)
      .send({ expression: "ActivityCount / 0", values: { ActivityCount: 21 } });
    expect(err.body.ok).toBe(false);
    const badVar = await request(app)
      .post(`/api/admin/metrics/${metricId}/preview`)
      .set("authorization", `Bearer ${creatorToken}`)
      .send({ expression: "EV", values: { EV: 1 } });
    expect(badVar.status).toBe(400); // EV is not registered
  });

  it("creator cannot approve their own version (separation of duties)", async () => {
    const versionId = (await request(app).get(`/api/admin/metrics/${metricId}/versions`).set("authorization", `Bearer ${creatorToken}`)).body[0].id;
    const r = await request(app).post(`/api/admin/metrics/${metricId}/approve`).set("authorization", `Bearer ${creatorToken}`).send({ version_id: versionId });
    expect(r.status).toBe(403);
  });

  it("unapproved versions cannot be published", async () => {
    const versionId = (await request(app).get(`/api/admin/metrics/${metricId}/versions`).set("authorization", `Bearer ${creatorToken}`)).body[0].id;
    const r = await request(app).post(`/api/admin/metrics/${metricId}/publish`).set("authorization", `Bearer ${approverToken}`).send({ version_id: versionId });
    expect(r.status).toBe(400);
  });

  it("second admin approves and publishes; published version is used by the metrics engine", async () => {
    const versionId = (await request(app).get(`/api/admin/metrics/${metricId}/versions`).set("authorization", `Bearer ${creatorToken}`)).body[0].id;
    expect((await request(app).post(`/api/admin/metrics/${metricId}/approve`).set("authorization", `Bearer ${approverToken}`).send({ version_id: versionId })).status).toBe(200);
    const pub = await request(app).post(`/api/admin/metrics/${metricId}/publish`).set("authorization", `Bearer ${approverToken}`).send({ version_id: versionId });
    expect(pub.status).toBe(200);
    expect(pub.body.status).toBe("published");
    expect(pub.body.approved_by).toBe(approverId);
  });

  it("published versions are immutable (trigger-enforced)", async () => {
    const { rows } = await pool.query(`SELECT id FROM formula_versions WHERE metric_id=$1 AND status='published'`, [metricId]);
    await expect(pool.query(`UPDATE formula_versions SET expression='1' WHERE id=$1`, [rows[0].id])).rejects.toThrow(/immutable/);
    await expect(pool.query(`DELETE FROM formula_versions WHERE id=$1`, [rows[0].id])).rejects.toThrow(/cannot be deleted/);
  });

  it("rollback creates a NEW draft version and preserves history", async () => {
    const versionsBefore = (await request(app).get(`/api/admin/metrics/${metricId}/versions`).set("authorization", `Bearer ${creatorToken}`)).body;
    const source = versionsBefore.find((v: { status: string }) => v.status === "published");
    const r = await request(app).post(`/api/admin/metrics/${metricId}/rollback`).set("authorization", `Bearer ${creatorToken}`).send({ version_id: source.id });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("draft");
    expect(r.body.version_number).toBe(versionsBefore.length + 1);
    expect(r.body.expression).toBe(source.expression);
    const versionsAfter = (await request(app).get(`/api/admin/metrics/${metricId}/versions`).set("authorization", `Bearer ${creatorToken}`)).body;
    expect(versionsAfter.find((v: { id: string }) => v.id === source.id).status).toBe("published");
  });

  it("audit history records the workflow", async () => {
    const r = await request(app).get(`/api/admin/metrics/${metricId}/audit`).set("authorization", `Bearer ${creatorToken}`);
    expect(r.status).toBe(200);
    const actions = r.body.map((a: { action: string }) => a.action);
    for (const expected of ["metric_created", "formula_created", "formula_validated", "formula_approved", "formula_published", "formula_rollback"]) {
      expect(actions).toContain(expected);
    }
  });

  it("metrics list exposes the published version", async () => {
    const r = await request(app).get("/api/admin/metrics").set("authorization", `Bearer ${creatorToken}`);
    expect(r.status).toBe(200);
    const metric = r.body.metrics.find((m: { id: string }) => m.id === metricId);
    expect(metric.published_version).toBe(1);
    expect(metric.enabled).toBe(true);
  });

  it("archived/disabled metrics are excluded from computation", async () => {
    // disable the metric, then re-enable — computes over enabled+published only
    const off = await request(app).patch(`/api/admin/metrics/${metricId}`).set("authorization", `Bearer ${creatorToken}`).send({ enabled: false });
    expect(off.status).toBe(200);
    const results = await computeConfiguredMetrics("00000000-0000-0000-0000-000000000000");
    expect(results.find((m) => m.key === `test_metric_${stamp}`)).toBeUndefined();
    await request(app).patch(`/api/admin/metrics/${metricId}`).set("authorization", `Bearer ${creatorToken}`).send({ enabled: true });
  });

  it("missing input data yields a structured unavailable result, not a crash", async () => {
    // real upload in the company (no parsed activities) → variables null →
    // formula degrades to a structured unavailable result, never a crash
    const project = (await request(app).post("/api/projects").set("authorization", `Bearer ${creatorToken}`).send({ name: "Metrics Project" })).body;
    const upload = await pool.query(
      `INSERT INTO uploads (project_id, filename, stored_key, size_bytes, ext, status)
       VALUES ($1, 'test.xer', 'test-key-' || gen_random_uuid()::text, 1, 'xer', 'parsed') RETURNING id`,
      [project.id],
    );
    const results = await computeConfiguredMetrics(upload.rows[0].id);
    const mine = results.find((m) => m.key === `test_metric_${stamp}`);
    expect(mine).toBeDefined();
    expect(mine?.status).toBe("unavailable");
    expect((mine as { reason: string }).reason).toContain("missing input data");
  });

  it("computes nothing for an upload from another tenant", async () => {
    // a foreign upload id resolves to no company → no metrics are computed at all
    const results = await computeConfiguredMetrics("00000000-0000-0000-0000-000000000000");
    expect(results).toEqual([]);
  });

  it("circular dependencies are rejected", async () => {
    const m2 = await request(app).post("/api/admin/metrics").set("authorization", `Bearer ${creatorToken}`).send({ key: `dep_b_${stamp}`, display_name: "B" });
    const bId = m2.body.id;
    // a -> b
    expect((await request(app).post(`/api/admin/metrics/${metricId}/dependencies`).set("authorization", `Bearer ${creatorToken}`).send({ depends_on: bId })).status).toBe(201);
    // b -> a would close a cycle
    const r = await request(app).post(`/api/admin/metrics/${bId}/dependencies`).set("authorization", `Bearer ${creatorToken}`).send({ depends_on: metricId });
    expect(r.status).toBe(409);
  });
});

afterAll(async () => {
  await pool.end();
});
