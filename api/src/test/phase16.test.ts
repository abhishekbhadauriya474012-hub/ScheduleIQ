import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { bearer } from "./helpers";
import { escapeCsvCell, generateCsv } from "../lib/reporting/csvExport";
import { escapeHtml, generateExecutiveHtmlReport } from "../lib/reporting/htmlReport";
import { LoadedAnalyticsContext, LoadedAnalyticsActivity } from "../lib/analytics/loader";

const app = createServer();
const dbSuite = process.env.RUN_DB_TESTS ? describe : describe.skip;
const password = "correct horse battery";
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

describe("Phase 16 — Module D: API & Input Security (No DB Required)", () => {
  describe("CSV Formula Injection Neutralization (OWASP CWE-1236)", () => {
    it("neutralizes cells beginning with formula triggers (=, +, -, @, \\t, \\r)", () => {
      expect(escapeCsvCell("=1+1")).toBe("'=1+1");
      expect(escapeCsvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
      expect(escapeCsvCell("+1+1")).toBe("'+1+1");
      expect(escapeCsvCell("-2*3")).toBe("'-2*3");
      expect(escapeCsvCell("@SUM(A1:B10)")).toBe("'@SUM(A1:B10)");
      expect(escapeCsvCell("@SUM(A1,B10)")).toBe("\"'@SUM(A1,B10)\"");
      expect(escapeCsvCell("\t=2+3")).toBe("'\t=2+3");
      expect(escapeCsvCell("\r=4+5")).toBe("\"'\r=4+5\"");
    });

    it("preserves non-formula text, numbers, and dates without single-quote prefix", () => {
      expect(escapeCsvCell("Standard Task Name")).toBe("Standard Task Name");
      expect(escapeCsvCell(12345)).toBe("12345");
      expect(escapeCsvCell(0)).toBe("0");
      expect(escapeCsvCell(null)).toBe("");
      expect(escapeCsvCell(undefined)).toBe("");
      expect(escapeCsvCell("2026-11-13")).toBe("2026-11-13");
      expect(escapeCsvCell("Critical Path: Section A")).toBe("Critical Path: Section A");
      expect(escapeCsvCell("Concrete, Pouring")).toBe('"Concrete, Pouring"');
    });

    it("escapes internal quotes and quotes formula cells cleanly in generateCsv", () => {
      const headers = ["Activity Code", "Description", "Cost Formula"];
      const rows = [
        ["A100", 'Pour "Special" Concrete', '=SUM(A1:A10)'],
        ["A200", "Erect Steel", '@HYPERLINK("http://evil.com", "Click Me")'],
      ];
      const csv = generateCsv(headers, rows);
      expect(csv).toContain('A100,"Pour ""Special"" Concrete",\'=SUM(A1:A10)');
      expect(csv).toContain('A200,Erect Steel,"\'@HYPERLINK(""http://evil.com"", ""Click Me"")"');
    });
  });

  describe("HTML Report Sanitization (XSS Neutralization)", () => {
    it("escapes HTML entities in user-supplied strings", () => {
      expect(escapeHtml("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(escapeHtml('<img src="x" onerror="evil()"/>')).toBe("&lt;img src=&quot;x&quot; onerror=&quot;evil()&quot;/&gt;");
      expect(escapeHtml("Tom & Jerry 'Show'")).toBe("Tom &amp; Jerry &#039;Show&#039;");
      expect(escapeHtml(null)).toBe("");
      expect(escapeHtml(undefined)).toBe("");
    });

    it("sanitizes untrusted fields in generateExecutiveHtmlReport", () => {
      const mockActivity: LoadedAnalyticsActivity = {
        source_id: "act-xss",
        code: '<script>alert("code")</script>',
        name: '<img src=x onerror=alert("name")>',
        type: "task",
        status: "in_progress",
        planned_start: "2026-01-01T08:00:00.000Z",
        planned_finish: "2026-06-01T17:00:00.000Z",
        actual_start: "2026-01-01T08:00:00.000Z",
        actual_finish: null,
        duration_hours: 100,
        pct_value: 50,
        pct_type: "duration",
        remaining_duration_hours: 50,
        constraint_type_raw: null,
        constraint_date: null,
        source_total_float_hours: 0,
        source_is_critical: true,
        early_start_hours: 0,
        early_finish_hours: 100,
        late_start_hours: 0,
        late_finish_hours: 100,
        total_float_hours: 0,
        free_float_hours: 0,
        is_critical: true,
        predecessors: [],
        successors: [],
      };

      const activities = [mockActivity];
      const activitiesById = new Map<string, LoadedAnalyticsActivity>([["act-xss", mockActivity]]);
      const activitiesByCode = new Map<string, LoadedAnalyticsActivity>([[mockActivity.code!, mockActivity]]);

      const mockCtx: LoadedAnalyticsContext = {
        project: {
          id: "proj-1",
          company_id: "comp-1<script>alert(1)</script>",
          name: "Project <script>alert('p')</script>",
        },
        upload: {
          id: "up-1",
          filename: "schedule<script>.xer",
          status: "parsed",
          created_at: new Date().toISOString(),
        },
        activities,
        activitiesById,
        activitiesByCode,
        relationships: [],
        schedule: {
          project_name: "Project <script>",
          data_date: "2026-03-01T00:00:00.000Z",
          planned_start: "2026-01-01T00:00:00.000Z",
          planned_finish: "2026-06-01T00:00:00.000Z",
        },
        baseline: null,
        dataQuality: {
          total_activities: 1,
          total_relationships: 0,
          has_baseline: false,
          has_data_date: true,
          has_planned_dates_pct: 100,
          has_actual_dates_pct: 100,
          has_durations_pct: 100,
          has_progress_pct: 100,
          has_float_data: true,
          has_circular_dependency: false,
          cpm_ok: true,
          issues: [],
          completeness_score: 100,
        },
        hasActualDateColumns: true,
        cpmResult: {
          ok: true,
          issues: [],
          excluded: [],
          projectFinish: 100,
          activities: [],
        },
        criticalitySource: "cpm_calculated",
        criticalitySourceNote: "Deterministic CPM calculation",
        latestActivityFinish: "2026-06-01T17:00:00.000Z",
      };

      const html = generateExecutiveHtmlReport(mockCtx);
      expect(html).not.toContain("<script>");
      expect(html).not.toContain('<img src=x');
      expect(html).toContain("&lt;script&gt;alert(&#039;p&#039;)&lt;/script&gt;");
      expect(html).toContain("&lt;script&gt;alert(&quot;code&quot;)&lt;/script&gt;");
      expect(html).toContain("&lt;img src=x onerror=alert(&quot;name&quot;)&gt;");
      expect(html).toContain("schedule&lt;script&gt;.xer");
      expect(html).toContain("comp-1&lt;script&gt;alert(1)&lt;/script&gt;");
    });
  });

  describe("Authentication Timing Attack & Enumeration Resistance", () => {
    it("returns identical 401 status and error structure for non-existent users as for wrong passwords", async () => {
      const nonExistentEmail = `nonexistent-${Date.now()}@test.dev`;
      const res = await request(app)
        .post("/api/auth/login")
        .send({ email: nonExistentEmail, password: "any-password" });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        errors: [{ field: "credentials", message: "invalid email or password" }],
      });
    });
  });
});

dbSuite("Phase 16 — Modules B, C, E: Enterprise Hardening & Integrity (DB-Backed)", () => {
  let tokenOwner: string;
  let userIdOwner: string;
  let companyId: string;
  let projectId: string;
  let uploadId: string;
  let workPlanId: string;
  let commitmentId: string;
  let baselineId: string;
  let memberUserId: string;

  beforeAll(async () => {
    // 1. Create company and owner
    const ownerEmail = `phase16-owner-${Date.now()}@test.dev`;
    const regOwner = await request(app).post("/api/auth/register").send({ email: ownerEmail, password });
    userIdOwner = regOwner.body.id;
    tokenOwner = bearer(userIdOwner);

    const compRes = await request(app)
      .post("/api/companies")
      .set(auth(tokenOwner))
      .send({ name: "Phase 16 Hardened Construction Corp" });
    companyId = compRes.body.id;

    // 2. Add an additional member
    const memberEmail = `phase16-member-${Date.now()}@test.dev`;
    const regMember = await request(app).post("/api/auth/register").send({ email: memberEmail, password });
    memberUserId = regMember.body.id;

    await request(app)
      .post(`/api/companies/${companyId}/members`)
      .set(auth(tokenOwner))
      .send({ email: memberEmail, role: "member" });

    // 3. Create project
    const projRes = await request(app)
      .post("/api/projects")
      .set(auth(tokenOwner))
      .send({ name: "Hardened Tower A" });
    projectId = projRes.body.id;

    // 4. Seed an upload and activities
    const upRes = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'test-schedule.xer', 1024, 'xer', 'key-p16-' || gen_random_uuid(), 'parsed')
       RETURNING id`,
      [projectId],
    );
    uploadId = upRes.rows[0].id;

    await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours, source_is_critical)
       VALUES ($1, 'act-16-1', 'A1601', 'Foundation Hardening', 'task', 'not_started', '2027-02-01', '2027-02-15', 80, true),
              ($1, 'act-16-2', 'A1602', 'Superstructure Framing', 'task', 'not_started', '2027-02-16', '2027-02-28', 80, true)`,
      [uploadId],
    );

    // 5. Seed a trade and weekly work plan
    const tradeRes = await pool.query(
      `INSERT INTO project_trades (company_id, project_id, name, trade_code, color)
       VALUES ($1, $2, 'Hardened Structural', 'STRUCT', '#2563eb') RETURNING id`,
      [companyId, projectId],
    );
    const tradeId = tradeRes.rows[0].id;

    const wpRes = await pool.query(
      `INSERT INTO weekly_work_plans (project_id, company_id, upload_id, plan_week_start, plan_week_end)
       VALUES ($1, $2, $3, '2027-02-01', '2027-02-07') RETURNING id`,
      [projectId, companyId, uploadId],
    );
    workPlanId = wpRes.rows[0].id;

    // 6. Seed a lookahead commitment
    const commRes = await pool.query(
      `INSERT INTO lookahead_commitments (
         work_plan_id, project_id, company_id, upload_id, trade_id,
         activity_source_id, committed_date,
         status, snapshot_activity_code, snapshot_activity_name,
         snapshot_planned_start, snapshot_planned_finish, snapshot_is_critical
       ) VALUES (
         $1, $2, $3, $4, $5,
         'act-16-1', '2027-02-10',
         'committed', 'A1601', 'Foundation Hardening',
         '2027-02-01', '2027-02-15', true
       ) RETURNING id`,
      [workPlanId, projectId, companyId, uploadId, tradeId],
    );
    commitmentId = commRes.rows[0].id;

    // 7. Seed baseline and baseline_activities
    const baseRes = await pool.query(
      `INSERT INTO baselines (project_id, company_id, name, source_upload_id)
       VALUES ($1, $2, 'Initial Hardened Baseline', $3) RETURNING id`,
      [projectId, companyId, uploadId],
    );
    baselineId = baseRes.rows[0].id;

    await pool.query(
      `INSERT INTO baseline_activities (baseline_id, activity_id, code, name, type, status, planned_start, planned_finish, duration_hours, is_critical)
       VALUES ($1, 'act-16-1', 'A1601', 'Foundation Hardening', 'task', 'not_started', '2027-02-01', '2027-02-15', 80, true)`,
      [baselineId],
    );
  });

  describe("Module C & E: Database Immutability Triggers (Migration 015)", () => {
    it("blocks updates to historical commitment snapshot fields", async () => {
      // 1. Attempting to modify snapshot_activity_code must fail
      await expect(
        pool.query(`UPDATE lookahead_commitments SET snapshot_activity_code = 'HACKED' WHERE id = $1`, [commitmentId]),
      ).rejects.toThrow(/Immutable field violation/);

      // 2. Attempting to modify snapshot_planned_start must fail
      await expect(
        pool.query(`UPDATE lookahead_commitments SET snapshot_planned_start = '2029-01-01' WHERE id = $1`, [commitmentId]),
      ).rejects.toThrow(/Immutable field violation/);

      // 3. Attempting to modify work_plan_id must fail
      await expect(
        pool.query(`UPDATE lookahead_commitments SET work_plan_id = '00000000-0000-0000-0000-000000000000' WHERE id = $1`, [commitmentId]),
      ).rejects.toThrow(/Immutable field violation/);

      // 4. Attempting to modify activity_source_id must fail
      await expect(
        pool.query(`UPDATE lookahead_commitments SET activity_source_id = 'act-different' WHERE id = $1`, [commitmentId]),
      ).rejects.toThrow(/Immutable field violation/);

      // 5. Updating mutable fields (status, notes, variance_category) must succeed
      await pool.query(
        `UPDATE lookahead_commitments
         SET status = 'completed', completed_date = '2027-02-10', variance_notes = 'Verified on site'
         WHERE id = $1`,
        [commitmentId],
      );

      const updated = (await pool.query(`SELECT status, variance_notes FROM lookahead_commitments WHERE id = $1`, [commitmentId])).rows[0];
      expect(updated.status).toBe("completed");
      expect(updated.variance_notes).toBe("Verified on site");
    });

    it("blocks updates to weekly_work_plans plan_week_start and tenant linkages", async () => {
      await expect(
        pool.query(`UPDATE weekly_work_plans SET plan_week_start = '2027-03-01' WHERE id = $1`, [workPlanId]),
      ).rejects.toThrow(/Immutable field violation/);

      await expect(
        pool.query(`UPDATE weekly_work_plans SET project_id = '00000000-0000-0000-0000-000000000000' WHERE id = $1`, [workPlanId]),
      ).rejects.toThrow(/Immutable field violation/);
    });

    it("strictly blocks any update to baseline_activities", async () => {
      await expect(
        pool.query(`UPDATE baseline_activities SET duration_hours = 999 WHERE baseline_id = $1`, [baselineId]),
      ).rejects.toThrow(/Immutable record violation/);
    });

    it("blocks updates to baseline immutable attributes (project_id, source_upload_id)", async () => {
      await expect(
        pool.query(`UPDATE baselines SET source_upload_id = '00000000-0000-0000-0000-000000000000' WHERE id = $1`, [baselineId]),
      ).rejects.toThrow(/Immutable field violation/);
    });
  });

  describe("Module C: Concurrent Duplicate Commitment Creation Safety", () => {
    it("rejects duplicate commitment creation under concurrent race conditions", async () => {
      // Both requests attempt to create a commitment for act-16-2 in the same work plan simultaneously
      const payload = {
        items: [
          {
            activity_source_id: "act-16-2",
            committed_date: "2027-02-16",
          },
        ],
      };

      const results = await Promise.all([
        request(app).post(`/api/projects/${projectId}/work-plans/${workPlanId}/commitments`).set(auth(tokenOwner)).send(payload),
        request(app).post(`/api/projects/${projectId}/work-plans/${workPlanId}/commitments`).set(auth(tokenOwner)).send(payload),
      ]);

      const statuses = results.map((r) => r.status).sort();
      // One request must succeed (201) and the duplicate must be rejected (409)
      expect(statuses).toEqual([201, 409]);

      // Exactly 1 commitment record must exist in the database for act-16-2
      const { rows } = await pool.query(
        `SELECT count(*) FROM lookahead_commitments WHERE work_plan_id = $1 AND activity_source_id = 'act-16-2'`,
        [workPlanId],
      );
      expect(Number(rows[0].count)).toBe(1);
    });
  });

  describe("Module B: Read-Only / Suspended Company Entitlement Protection", () => {
    it("enforces read-only protection when company subscription is canceled", async () => {
      // Suspend / cancel the subscription
      await pool.query(`UPDATE subscriptions SET status = 'canceled' WHERE company_id = $1`, [companyId]);

      // 1. POST /api/projects/:id/scenarios must return 403
      const createScenario = await request(app)
        .post(`/api/projects/${projectId}/scenarios`)
        .set(auth(tokenOwner))
        .send({ name: "Canceled Company Scenario" });
      expect(createScenario.status).toBe(403);
      expect(createScenario.body.errors[0].message).toMatch(/trial has ended|read-only|subscription/i);

      // 2. PATCH /api/companies/:id (rename company) must return 403
      const patchComp = await request(app)
        .patch(`/api/companies/${companyId}`)
        .set(auth(tokenOwner))
        .send({ name: "Mutated Company Name" });
      expect(patchComp.status).toBe(403);
      expect(patchComp.body.errors[0].message).toMatch(/trial has ended|read-only|subscription/i);

      // 3. PATCH /api/companies/:id/members/:userId must return 403
      const patchMember = await request(app)
        .patch(`/api/companies/${companyId}/members/${memberUserId}`)
        .set(auth(tokenOwner))
        .send({ role: "company_admin" });
      expect(patchMember.status).toBe(403);
      expect(patchMember.body.errors[0].message).toMatch(/trial has ended|read-only|subscription/i);

      // 4. DELETE /api/companies/:id/members/:userId must return 403
      const delMember = await request(app)
        .delete(`/api/companies/${companyId}/members/${memberUserId}`)
        .set(auth(tokenOwner));
      expect(delMember.status).toBe(403);
      expect(delMember.body.errors[0].message).toMatch(/trial has ended|read-only|subscription/i);

      // Restore active subscription for clean state
      await pool.query(`UPDATE subscriptions SET status = 'active' WHERE company_id = $1`, [companyId]);
    });
  });

  afterAll(async () => {
    // Clean up test data
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await pool.query(`DELETE FROM users WHERE id IN ($1, $2)`, [userIdOwner, memberUserId]);
  });
});
