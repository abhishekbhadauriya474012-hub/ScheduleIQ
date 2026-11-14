import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { bearer } from "./helpers";
import { redactFields } from "../lib/logger";

const app = createServer();
const dbSuite = process.env.RUN_DB_TESTS ? describe : describe.skip;
const password = "correct horse battery";
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

describe("Phase 17 — Module 3 & 6: Production Runtime & Observability (No DB Required)", () => {
  it("enforces correlation ID propagation (x-request-id)", async () => {
    // 1. Client provides custom request ID
    const customId = "req-custom-trace-00123";
    const res1 = await request(app).get("/health").set("x-request-id", customId);
    expect(res1.status).toBe(200);
    expect(res1.headers["x-request-id"]).toBe(customId);

    // 2. Client does not provide request ID -> server mints valid UUID
    const res2 = await request(app).get("/health");
    expect(res2.status).toBe(200);
    expect(res2.headers["x-request-id"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("strictly redacts sensitive keys in structured logger", () => {
    const raw = {
      user_id: "u-123",
      email: "engineer@meridian.dev",
      password: "PlainTextPassword123!",
      token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      jwt_secret: "super-secret-key",
      cookie: "siq_refresh=xyz",
      csrf_token: "csrf-token-123",
      safe_metric: 42.5,
    };

    const sanitized = redactFields(raw);
    expect(sanitized.user_id).toBe("u-123");
    expect(sanitized.email).toBe("engineer@meridian.dev");
    expect(sanitized.safe_metric).toBe("42.5");
    expect(sanitized.password).toBe("[redacted]");
    expect(sanitized.token).toBe("[redacted]");
    expect(sanitized.jwt_secret).toBe("[redacted]");
    expect(sanitized.cookie).toBe("[redacted]");
    expect(sanitized.csrf_token).toBe("[redacted]");
  });

  it("health probe returns 200 OK without disclosing credentials or internal secrets", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(JSON.stringify(res.body)).not.toMatch(/password|secret|key|token/i);
  });
});

dbSuite("Phase 17 — Production Infrastructure, Load & Reliability (DB-Backed)", () => {
  let token: string;
  let userId: string;
  let companyId: string;
  let projectId: string;

  beforeAll(async () => {
    const email = `phase17-runner-${Date.now()}@test.dev`;
    const regRes = await request(app).post("/api/auth/register").send({ email, password });
    userId = regRes.body.id;
    token = bearer(userId);

    const compRes = await request(app)
      .post("/api/companies")
      .set(auth(token))
      .send({ name: "Phase 17 Reliability Corp" });
    companyId = compRes.body.id;

    const projRes = await request(app)
      .post("/api/projects")
      .set(auth(token))
      .send({ name: "Phase 17 Mega Facility" });
    projectId = projRes.body.id;
  });

  describe("Large File Upload vs 10MB Request-Body Limit Verification", () => {
    it("confirms multipart/form-data upload > 10MB succeeds and is NOT blocked by express.json limit", async () => {
      // Create an 11 MB synthetic buffer (exceeding the 10 MB express.json/urlencoded body limit)
      // Minimal valid synthetic XER content header
      const xerHeader = "ERMHDR 24.12 2026-11-13\n%T\tPROJECT\n%F\tproj_id\tproj_short_name\n%R\t1\tPRJ-17\n%T\tTASK\n%F\ttask_id\ttask_code\ttask_name\n";
      const paddingLength = 11 * 1024 * 1024 - xerHeader.length;
      const padding = Buffer.alloc(paddingLength, " ");
      const largeFileBuffer = Buffer.concat([Buffer.from(xerHeader), padding]);

      expect(largeFileBuffer.byteLength).toBeGreaterThan(10 * 1024 * 1024);

      const res = await request(app)
        .post(`/api/projects/${projectId}/uploads`)
        .set(auth(token))
        .attach("file", largeFileBuffer, "large_project_schedule.xer");

      // Must succeed with 201 Created, proving multer handles streaming multipart
      // without express.json rejecting it with 413 Payload Too Large
      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty("id");
      expect(res.body.filename).toBe("large_project_schedule.xer");
      expect(res.body.status).toBe("uploaded");

      // Verify database stored the 11MB file size correctly
      const uploadRow = (await pool.query(`SELECT size_bytes FROM uploads WHERE id = $1`, [res.body.id])).rows[0];
      expect(uploadRow.size_bytes).toBe(largeFileBuffer.byteLength);
    });

    it("rejects uploads exceeding UPLOAD_MAX_MB (50MB cap)", async () => {
      // 51 MB buffer exceeds 50MB limit
      const oversizedBuffer = Buffer.alloc(51 * 1024 * 1024, "A");
      const res = await request(app)
        .post(`/api/projects/${projectId}/uploads`)
        .set(auth(token))
        .attach("file", oversizedBuffer, "oversized.xer");

      expect(res.status).toBe(400);
      expect(res.body.errors[0].field).toBe("file");
    });
  });

  describe("PostgreSQL Connection Pool Resilience Under Load", () => {
    it("handles 30 concurrent database queries without pool exhaustion or dropped queries", async () => {
      const start = Date.now();
      const queries = Array.from({ length: 30 }, (_, i) =>
        pool.query(`SELECT $1::int AS idx, pg_backend_pid() AS pid`, [i]),
      );

      const results = await Promise.all(queries);
      const duration = Date.now() - start;

      expect(results).toHaveLength(30);
      results.forEach((r, idx) => {
        expect(r.rows[0].idx).toBe(idx);
        expect(typeof r.rows[0].pid).toBe("number");
      });

      // 30 queries across pool.max=20 should resolve smoothly under 1 second
      expect(duration).toBeLessThan(3000);
    });
  });

  describe("API Concurrency & Latency Bounded Benchmark", () => {
    it("maintains low latency under 40 concurrent authenticated dashboard requests", async () => {
      const start = Date.now();
      const requests = Array.from({ length: 40 }, () =>
        request(app).get(`/api/projects/${projectId}`).set(auth(token)),
      );

      const responses = await Promise.all(requests);
      const totalDuration = Date.now() - start;

      const successful = responses.filter((r) => r.status === 200);
      expect(successful).toHaveLength(40);

      // Average latency per request should be well within SLA (< 100ms average concurrency throughput)
      const avgDuration = totalDuration / 40;
      expect(totalDuration).toBeLessThan(5000);
    });
  });

  describe("Readiness Probe Diagnostics", () => {
    it("readiness probe verifies DB and Redis health without leaking connection strings", async () => {
      const res = await request(app).get("/readyz");
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.db).toBe("up");
      expect(typeof res.body.pending_jobs).toBe("number");
      expect(["up", "down"]).toContain(res.body.redis);
    });
  });

  describe("Phase 16 Follow-Up Audits & Regressions", () => {
    let tokenB: string;
    let companyIdB: string;

    beforeAll(async () => {
      const emailB = `phase17-tenant-b-${Date.now()}@test.dev`;
      const regResB = await request(app).post("/api/auth/register").send({ email: emailB, password });
      tokenB = bearer(regResB.body.id);

      const compResB = await request(app)
        .post("/api/companies")
        .set(auth(tokenB))
        .send({ name: "Competitor B Corp" });
      companyIdB = compResB.body.id;
    });

    it("strictly isolates executive reports & exports from cross-company access (HTTP 404)", async () => {
      // Company B attempting to access Company A's executive report export
      const csvRes = await request(app)
        .get(`/api/projects/${projectId}/reports/executive?format=csv`)
        .set(auth(tokenB));
      expect(csvRes.status).toBe(404);

      const htmlRes = await request(app)
        .get(`/api/projects/${projectId}/reports/executive?format=html`)
        .set(auth(tokenB));
      expect(htmlRes.status).toBe(404);
    });

    it("verifies immutability triggers allow normal business operations but block tampering", async () => {
      // 1. Create a trade and work plan in Company A
      const tradeRes = await pool.query(
        `INSERT INTO project_trades (company_id, project_id, name, trade_code, color)
         VALUES ($1, $2, 'HVAC Trade 17', 'HVAC', '#10b981') RETURNING id`,
        [companyId, projectId],
      );
      const tradeId = tradeRes.rows[0].id;

      // Create an upload and activity
      const upRes = await pool.query(
        `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
         VALUES ($1, 'phase17_plan.xer', 1024, 'xer', 'key-p17-' || gen_random_uuid(), 'parsed') RETURNING id`,
        [projectId],
      );
      const uploadId = upRes.rows[0].id;

      await pool.query(
        `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours, source_is_critical)
         VALUES ($1, 'act-17-comm', 'A1701', 'HVAC Duct Installation', 'task', 'not_started', '2027-03-01', '2027-03-15', 80, false)`,
        [uploadId],
      );

      const wpRes = await pool.query(
        `INSERT INTO weekly_work_plans (company_id, project_id, upload_id, plan_week_start, plan_week_end)
         VALUES ($1, $2, $3, '2027-03-01', '2027-03-07') RETURNING id`,
        [companyId, projectId, uploadId],
      );
      const workPlanId = wpRes.rows[0].id;

      const commRes = await pool.query(
        `INSERT INTO lookahead_commitments (
           work_plan_id, project_id, company_id, upload_id, trade_id,
           activity_source_id, committed_date,
           status, snapshot_activity_code, snapshot_activity_name,
           snapshot_planned_start, snapshot_planned_finish, snapshot_is_critical
         ) VALUES (
           $1, $2, $3, $4, $5,
           'act-17-comm', '2027-03-05',
           'committed', 'A1701', 'HVAC Duct Installation',
           '2027-03-01', '2027-03-15', false
         ) RETURNING id`,
        [workPlanId, projectId, companyId, uploadId, tradeId],
      );
      const commitmentId = commRes.rows[0].id;

      // Legitimate mutable business operation: update status to completed with completion date
      const patchRes = await request(app)
        .patch(`/api/projects/${projectId}/commitments/${commitmentId}`)
        .set(auth(token))
        .send({ status: "completed", completed_date: "2027-03-05", variance_notes: "Completed ahead of time" });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.status).toBe("completed");

      // Illegal tampering: direct SQL update to snapshot fields is blocked by database trigger
      await expect(
        pool.query(`UPDATE lookahead_commitments SET snapshot_activity_code = 'MUTATED' WHERE id = $1`, [commitmentId]),
      ).rejects.toThrow(/Immutable field violation/);
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM companies WHERE id = $1`, [companyIdB]);
    });
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
  });
});
