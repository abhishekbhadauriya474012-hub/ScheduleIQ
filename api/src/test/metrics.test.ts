// Phase 5 — metrics endpoint integration (DB-gated).
import { bearer, loginBearer } from "./helpers";
import "dotenv/config";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { computeUploadCpm, CPM_ENGINE_VERSION } from "../lib/metrics";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

const password = "correct horse battery";
// Phase 6: registration no longer implies a workspace — create one (trial).
async function user(): Promise<string> {
  const email = `t-${Date.now()}-${Math.random().toString(16).slice(2)}@test.dev`;
  await request(app).post("/api/auth/register").send({ email, password });
  const token = await loginBearer(app, email);
  await request(app).post("/api/companies").set({ authorization: `Bearer ${token}` }).send({ name: "Test Co" });
  return token;
}
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

const tmp = mkdtempSync(path.join(os.tmpdir(), "scheduleiq-metrics-"));
const xmlPath = path.join(tmp, "main.xml");
writeFileSync(xmlPath, readFileSync(path.join(import.meta.dirname, "fixtures", "valid/main.xml")));

let token = "", projectId = "";

beforeAll(async () => {
  await pool.query(`DELETE FROM jobs`);
  await pool.query(`UPDATE formula_versions SET status='archived' WHERE metric_id IN (SELECT id FROM metric_definitions WHERE company_id IN (SELECT id FROM companies WHERE created_by IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')))`);
  await pool.query(`DELETE FROM formula_audit WHERE user_id IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')`);
  await pool.query(`DELETE FROM companies WHERE created_by IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')`);
  await pool.query(`DELETE FROM users WHERE email LIKE 't-%@test.dev'`);
  token = await user();
  projectId = (await request(app).post("/api/projects").set(auth(token)).send({ name: "Metrics" })).body.id;
});

afterAll(async () => {
  await pool.query(`UPDATE formula_versions SET status='archived' WHERE metric_id IN (SELECT id FROM metric_definitions WHERE company_id IN (SELECT id FROM companies WHERE created_by IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')))`);
  await pool.query(`DELETE FROM formula_audit WHERE user_id IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')`);
  await pool.query(`DELETE FROM companies WHERE created_by IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')`);
  await pool.query(`DELETE FROM users WHERE email LIKE 't-%@test.dev'`);
  await pool.end();
});

async function uploadAndRun(file: string): Promise<string> {
  const up = await request(app).post(`/api/projects/${projectId}/uploads`).set(auth(token)).attach("file", file);
  expect(up.status).toBe(201);
  const { runOnce } = await import("../worker");
  await runOnce();
  const id = up.body.id;
  for (let i = 0; i < 50; i++) {
    const r = await request(app).get(`/api/uploads/${id}`).set(auth(token));
    if (r.body.status === "parsed") return id;
    if (r.body.status === "parse_failed") throw new Error(`unexpected parse_failed: ${JSON.stringify(r.body)}`);
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`upload ${id} never settled`);
}

suite("metrics endpoint (CPM)", () => {
  it("parsed upload returns structured CPM analysis; business metrics stay null", async () => {
    const id = await uploadAndRun(xmlPath);
    const r = await request(app).get(`/api/uploads/${id}/metrics`).set(auth(token));
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("parsed");
    expect(r.body.engine_version).toBe(CPM_ENGINE_VERSION);
    expect(r.body.cpm.ok).toBe(true);
    expect(r.body.cpm.activities).toHaveLength(34);
    expect(r.body.metrics).toBeNull();
    expect(r.body.limitations).toEqual(expect.arrayContaining([expect.stringMatching(/formula table has not been received/)]));
    // every activity carries the full float block
    const first = r.body.cpm.activities[0];
    for (const key of ["id", "duration_hours", "early_start", "early_finish", "late_start", "late_finish", "total_float", "free_float", "is_critical"]) {
      expect(first).toHaveProperty(key);
    }
    // API output is exactly what the engine computes from the persisted rows
    const direct = await computeUploadCpm(id);
    expect(r.body.cpm.project_finish_hours).toBe(direct.projectFinish);
    expect(r.body.cpm.activities.map((a: any) => [a.id, a.total_float, a.is_critical]))
      .toEqual(direct.activities!.map((a) => [a.id, a.totalFloat, a.isCritical]));
    // at least one critical activity exists in a coherent fixture network
    expect(r.body.cpm.activities.some((a: any) => a.is_critical)).toBe(true);
  });

  it("deterministic API output for identical persisted data", async () => {
    const id = await uploadAndRun(xmlPath);
    const r1 = await request(app).get(`/api/uploads/${id}/metrics`).set(auth(token));
    const r2 = await request(app).get(`/api/uploads/${id}/metrics`).set(auth(token));
    expect(JSON.stringify(r1.body)).toBe(JSON.stringify(r2.body));
  });

  it("Phase 5 deferrals are surfaced as structured issues derived from THIS upload's data", async () => {
    const id = await uploadAndRun(xmlPath);
    const direct = await computeUploadCpm(id);
    const codes = direct.issues.map((i) => i.code);
    expect(codes).toContain("progress_not_applied"); // 34 remaining durations captured, not applied
    expect(codes).toContain("data_date_not_applied"); // project data date recorded, no cutoff applied
    // XML captures no calendar definitions and no constraints → no false deferral claims
    expect(codes).not.toContain("calendars_not_applied");
    expect(codes).not.toContain("constraints_not_applied");
  });

  it("401 without auth, 404 for other users (no existence leak)", async () => {
    const id = await uploadAndRun(xmlPath);
    expect((await request(app).get(`/api/uploads/${id}/metrics`)).status).toBe(401);
    const otherToken = await user();
    expect((await request(app).get(`/api/uploads/${id}/metrics`).set(auth(otherToken))).status).toBe(404);
  });

  it("pending/uploaded uploads still return 409 (lifecycle contract unchanged)", async () => {
    const up = await request(app).post(`/api/projects/${projectId}/uploads`).set(auth(token)).attach("file", xmlPath);
    const r = await request(app).get(`/api/uploads/${up.body.id}/metrics`).set(auth(token));
    expect(r.status).toBe(409);
    expect(r.body.status).toBe("uploaded");
  });
});

suite("configured formula metrics integration in uploads API", () => {
  let admin2Token = "";
  let testCompanyId = "";
  let uploadId = "";

  beforeAll(async () => {
    uploadId = await uploadAndRun(xmlPath);
    const compRes = await pool.query(`SELECT company_id FROM projects WHERE id = $1`, [projectId]);
    testCompanyId = compRes.rows[0].company_id;

    // Second admin for separation of duties approval
    const admin2Email = `t-admin2-${Date.now()}@test.dev`;
    await request(app).post("/api/auth/register").send({ email: admin2Email, password });
    admin2Token = await loginBearer(app, admin2Email, password);
    await request(app)
      .post(`/api/companies/${testCompanyId}/members`)
      .set(auth(token))
      .send({ email: admin2Email, role: "company_admin" });
  });

  it("published formula appears in metrics API response with version metadata", async () => {
    // 1. Create metric
    const mRes = await request(app)
      .post("/api/admin/metrics")
      .set(auth(token))
      .send({ key: `act_double_${Date.now()}`, display_name: "Double Activities", unit: "count", decimal_precision: 0 });
    expect(mRes.status).toBe(201);
    const mId = mRes.body.id;

    // 2. Draft formula
    const fRes = await request(app)
      .post(`/api/admin/metrics/${mId}/formulas`)
      .set(auth(token))
      .send({ expression: "ActivityCount * 2" });
    expect(fRes.status).toBe(201);
    const vId = fRes.body.id;

    // 3. Validate
    await request(app).post(`/api/admin/metrics/${mId}/validate`).set(auth(token)).send({ version_id: vId });

    // 4. Approve by second admin
    const appRes = await request(app).post(`/api/admin/metrics/${mId}/approve`).set(auth(admin2Token)).send({ version_id: vId });
    expect(appRes.status).toBe(200);

    // 5. Publish
    const pubRes = await request(app).post(`/api/admin/metrics/${mId}/publish`).set(auth(token)).send({ version_id: vId });
    expect(pubRes.status).toBe(200);

    // 6. Verify GET /api/uploads/:id/metrics contains the computed result
    const r = await request(app).get(`/api/uploads/${uploadId}/metrics`).set(auth(token));
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.metrics)).toBe(true);
    const computed = r.body.metrics.find((m: any) => m.metric_id === mId);
    expect(computed).toBeDefined();
    expect(computed).toMatchObject({
      key: mRes.body.key,
      status: "ok",
      value: 68, // 34 activities * 2
      unit: "count",
      decimal_precision: 0,
      formula_version: 1,
      formula_version_id: vId,
      metric_id: mId,
    });
  });

  it("draft formula is not executed and disabled metric is skipped", async () => {
    // Metric 1: remains draft only
    const draftMetric = await request(app)
      .post("/api/admin/metrics")
      .set(auth(token))
      .send({ key: `draft_only_${Date.now()}`, display_name: "Draft Only" });
    await request(app)
      .post(`/api/admin/metrics/${draftMetric.body.id}/formulas`)
      .set(auth(token))
      .send({ expression: "ActivityCount + 10" });

    // Metric 2: published but disabled
    const disMetric = await request(app)
      .post("/api/admin/metrics")
      .set(auth(token))
      .send({ key: `disabled_m_${Date.now()}`, display_name: "Disabled Metric" });
    const disForm = await request(app)
      .post(`/api/admin/metrics/${disMetric.body.id}/formulas`)
      .set(auth(token))
      .send({ expression: "ActivityCount + 5" });
    await request(app).post(`/api/admin/metrics/${disMetric.body.id}/validate`).set(auth(token)).send({ version_id: disForm.body.id });
    await request(app).post(`/api/admin/metrics/${disMetric.body.id}/approve`).set(auth(admin2Token)).send({ version_id: disForm.body.id });
    await request(app).post(`/api/admin/metrics/${disMetric.body.id}/publish`).set(auth(token)).send({ version_id: disForm.body.id });
    // Disable it
    await request(app).patch(`/api/admin/metrics/${disMetric.body.id}`).set(auth(token)).send({ enabled: false });

    const r = await request(app).get(`/api/uploads/${uploadId}/metrics`).set(auth(token));
    expect(r.status).toBe(200);
    const keys = (r.body.metrics ?? []).map((m: any) => m.key);
    expect(keys).not.toContain(draftMetric.body.key);
    expect(keys).not.toContain(disMetric.body.key);
  });

  it("division-by-zero affects only that metric with structured unavailable status", async () => {
    const badMetric = await request(app)
      .post("/api/admin/metrics")
      .set(auth(token))
      .send({ key: `div_zero_${Date.now()}`, display_name: "Division By Zero" });
    const fRes = await request(app)
      .post(`/api/admin/metrics/${badMetric.body.id}/formulas`)
      .set(auth(token))
      .send({ expression: "ActivityCount / 0" });
    await request(app).post(`/api/admin/metrics/${badMetric.body.id}/validate`).set(auth(token)).send({ version_id: fRes.body.id });
    await request(app).post(`/api/admin/metrics/${badMetric.body.id}/approve`).set(auth(admin2Token)).send({ version_id: fRes.body.id });
    await request(app).post(`/api/admin/metrics/${badMetric.body.id}/publish`).set(auth(token)).send({ version_id: fRes.body.id });

    const r = await request(app).get(`/api/uploads/${uploadId}/metrics`).set(auth(token));
    expect(r.status).toBe(200);
    const failed = r.body.metrics.find((m: any) => m.metric_id === badMetric.body.id);
    expect(failed).toMatchObject({
      key: badMetric.body.key,
      status: "unavailable",
      metric_id: badMetric.body.id,
    });
    expect(failed.reason).toContain("division by zero");

    // Other valid published metrics are unaffected
    const ok = r.body.metrics.filter((m: any) => m.status === "ok");
    expect(ok.length).toBeGreaterThanOrEqual(1);
  });

  it("cross-tenant formula isolation: other tenants do not execute Company A formulas", async () => {
    // Create Tenant B
    const tenantBToken = await user();
    const pB = (await request(app).post("/api/projects").set(auth(tenantBToken)).send({ name: "Tenant B Project" })).body;
    const upB = await request(app).post(`/api/projects/${pB.id}/uploads`).set(auth(tenantBToken)).attach("file", xmlPath);
    const { runOnce } = await import("../worker");
    await runOnce();

    // Tenant B has no published formulas -> returns metrics: null
    const rB = await request(app).get(`/api/uploads/${upB.body.id}/metrics`).set(auth(tenantBToken));
    expect(rB.status).toBe(200);
    expect(rB.body.metrics).toBeNull();
  });

  it("serves schedule viewer data with backend CPM, float, predecessors and successors", async () => {
    const r = await request(app).get(`/api/uploads/${uploadId}/schedule`).set(auth(token));
    expect(r.status).toBe(200);
    expect(r.body.upload_id).toBe(uploadId);
    expect(r.body.status).toBe("parsed");
    expect(r.body.cpm).toBeDefined();
    expect(r.body.cpm.ok).toBe(true);
    expect(r.body.cpm.total_activities_count).toBeGreaterThan(0);
    expect(typeof r.body.cpm.critical_activities_count).toBe("number");
    expect(Array.isArray(r.body.activities)).toBe(true);
    expect(r.body.activities.length).toBe(r.body.cpm.total_activities_count);

    // Verify activity structure and backend CPM calculations
    const act = r.body.activities[0];
    expect(act).toHaveProperty("id");
    expect(act).toHaveProperty("name");
    expect(act).toHaveProperty("is_critical");
    expect(act).toHaveProperty("total_float_hours");
    expect(act).toHaveProperty("free_float_hours");
    expect(act).toHaveProperty("early_start_hours");
    expect(act).toHaveProperty("early_finish_hours");
    expect(Array.isArray(act.predecessors)).toBe(true);
    expect(Array.isArray(act.successors)).toBe(true);

    // Verify relationship and wbs arrays
    expect(Array.isArray(r.body.relationships)).toBe(true);
    expect(Array.isArray(r.body.wbs_nodes)).toBe(true);

    // Verify cross-tenant isolation (tenantB cannot read upload's schedule)
    const tenantBToken = await user();
    const forbidden = await request(app).get(`/api/uploads/${uploadId}/schedule`).set(auth(tenantBToken));
    expect(forbidden.status).toBe(404);
  });
});
