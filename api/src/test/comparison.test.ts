import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { bearer } from "./helpers";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;
const password = "correct horse battery";

const auth = (t: string) => ({ authorization: `Bearer ${t}` });

suite("Schedule Comparison & Delay Analysis (Phase 12)", () => {
  let tokenA = "";
  let userIdA = "";
  let companyIdA = "";
  let projectIdA = "";

  let tokenB = "";
  let companyIdB = "";
  let projectIdB = "";

  let upload1Id = "";
  let upload2Id = "";
  let baseline1Id = "";
  const extraUploadIds: string[] = [];
  const extraBaselineIds: string[] = [];

  beforeAll(async () => {
    // Setup Company A user
    const emailA = `comp-a-${Date.now()}@test.dev`;
    const regA = await request(app).post("/api/auth/register").send({ email: emailA, password });
    userIdA = regA.body.id;
    tokenA = bearer(userIdA);
    const compA = await request(app).post("/api/companies").set(auth(tokenA)).send({ name: "Company A" });
    companyIdA = compA.body.id;
    const projA = await request(app).post("/api/projects").set(auth(tokenA)).send({ name: "Project Alpha" });
    projectIdA = projA.body.id;

    // Setup Company B user (for multi-tenant isolation tests)
    const emailB = `comp-b-${Date.now()}@test.dev`;
    const regB = await request(app).post("/api/auth/register").send({ email: emailB, password });
    tokenB = bearer(regB.body.id);
    const compB = await request(app).post("/api/companies").set(auth(tokenB)).send({ name: "Company B" });
    companyIdB = compB.body.id;
    const projB = await request(app).post("/api/projects").set(auth(tokenB)).send({ name: "Project Beta" });
    projectIdB = projB.body.id;

    // Create synthetic upload 1 (Baseline source) in Project Alpha
    const up1Res = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'schedule_v1.xml', 1024, 'xml', 'key1', 'parsed')
       RETURNING id`,
      [projectIdA],
    );
    upload1Id = up1Res.rows[0].id;

    await pool.query(
      `INSERT INTO schedules (upload_id, source, schema_version, parser_version, project_id, project_name, data_date, planned_start, planned_finish)
       VALUES ($1, 'xml', 1, '1.0.0', 'PROJ-1', 'Alpha Schedule', '2026-01-01T08:00:00Z', '2026-01-01T08:00:00Z', '2026-01-30T17:00:00Z')`,
      [upload1Id],
    );

    // Add activities for upload 1:
    // ACT-1: Foundation (critical)
    // ACT-2: Framing (non-critical, float 40)
    // ACT-3: Milestone Start (milestone, 0 duration)
    // ACT-4: Activity to be removed in v2
    await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours, pct_value)
       VALUES 
       ($1, 'A1', 'TASK-100', 'Foundation Work', 'task', 'not_started', '2026-01-01T08:00:00Z', '2026-01-10T17:00:00Z', 80, 0),
       ($1, 'A2', 'TASK-200', 'Framing Work', 'task', 'not_started', '2026-01-11T08:00:00Z', '2026-01-20T17:00:00Z', 80, 10),
       ($1, 'A3', 'MILE-100', 'Project Kickoff', 'start_milestone', 'completed', '2026-01-01T08:00:00Z', '2026-01-01T08:00:00Z', 0, 100),
       ($1, 'A4', 'TASK-400', 'Temporary Scaffolding', 'task', 'not_started', '2026-01-05T08:00:00Z', '2026-01-08T17:00:00Z', 32, 0)`,
      [upload1Id],
    );

    // Relationships for upload 1: A1 -> A2
    await pool.query(
      `INSERT INTO relationships (upload_id, source_id, predecessor_id, successor_id, type, lag_value, lag_unit)
       VALUES ($1, 'R1', 'A1', 'A2', 'FS', 0, 'hour')`,
      [upload1Id],
    );

    // Create synthetic upload 2 (Current update) in Project Alpha
    // Changes:
    // ACT-1: Delayed by 5 days, still critical
    // ACT-2: Delayed, now critical!
    // ACT-3: Milestone Kickoff on schedule
    // ACT-4: REMOVED (not present)
    // ACT-5: ADDED (new activity)
    const up2Res = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'schedule_v2.xml', 1024, 'xml', 'key2', 'parsed')
       RETURNING id`,
      [projectIdA],
    );
    upload2Id = up2Res.rows[0].id;

    await pool.query(
      `INSERT INTO schedules (upload_id, source, schema_version, parser_version, project_id, project_name, data_date, planned_start, planned_finish)
       VALUES ($1, 'xml', 1, '1.0.0', 'PROJ-1', 'Alpha Schedule', '2026-01-15T08:00:00Z', '2026-01-01T08:00:00Z', '2026-02-05T17:00:00Z')`,
      [upload2Id],
    );

    await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours, pct_value)
       VALUES 
       ($1, 'A1', 'TASK-100', 'Foundation Work', 'task', 'in_progress', '2026-01-06T08:00:00Z', '2026-01-15T17:00:00Z', 80, 50),
       ($1, 'A2', 'TASK-200', 'Framing Work', 'task', 'not_started', '2026-01-16T08:00:00Z', '2026-01-28T17:00:00Z', 100, 10),
       ($1, 'A3', 'MILE-100', 'Project Kickoff', 'start_milestone', 'completed', '2026-01-01T08:00:00Z', '2026-01-01T08:00:00Z', 0, 100),
       ($1, 'A5', 'TASK-500', 'Exterior Cladding', 'task', 'not_started', '2026-01-29T08:00:00Z', '2026-02-05T17:00:00Z', 60, 0)`,
      [upload2Id],
    );

    await pool.query(
      `INSERT INTO relationships (upload_id, source_id, predecessor_id, successor_id, type, lag_value, lag_unit)
       VALUES 
       ($1, 'R1', 'A1', 'A2', 'FS', 0, 'hour'),
       ($1, 'R2', 'A2', 'A5', 'FS', 0, 'hour')`,
      [upload2Id],
    );
  });

  afterAll(async () => {
    if (extraBaselineIds.length) {
      await pool.query(`DELETE FROM baseline_activities WHERE baseline_id = ANY($1)`, [extraBaselineIds]);
      await pool.query(`DELETE FROM baselines WHERE id = ANY($1)`, [extraBaselineIds]);
    }
    if (extraUploadIds.length) {
      await pool.query(`DELETE FROM relationships WHERE upload_id = ANY($1)`, [extraUploadIds]);
      await pool.query(`DELETE FROM activities WHERE upload_id = ANY($1)`, [extraUploadIds]);
      await pool.query(`DELETE FROM schedules WHERE upload_id = ANY($1)`, [extraUploadIds]);
      await pool.query(`DELETE FROM uploads WHERE id = ANY($1)`, [extraUploadIds]);
    }
    if (projectIdA || projectIdB) {
      await pool.query(`DELETE FROM baseline_activities WHERE baseline_id IN (SELECT id FROM baselines WHERE project_id IN ($1, $2))`, [projectIdA || null, projectIdB || null]);
      await pool.query(`DELETE FROM baselines WHERE project_id IN ($1, $2)`, [projectIdA || null, projectIdB || null]);
    }
    if (upload1Id || upload2Id) {
      await pool.query(`DELETE FROM relationships WHERE upload_id IN ($1, $2)`, [upload1Id || null, upload2Id || null]);
      await pool.query(`DELETE FROM activities WHERE upload_id IN ($1, $2)`, [upload1Id || null, upload2Id || null]);
      await pool.query(`DELETE FROM schedules WHERE upload_id IN ($1, $2)`, [upload1Id || null, upload2Id || null]);
      await pool.query(`DELETE FROM uploads WHERE id IN ($1, $2)`, [upload1Id || null, upload2Id || null]);
    }
    if (projectIdA || projectIdB) {
      await pool.query(`DELETE FROM projects WHERE id IN ($1, $2)`, [projectIdA || null, projectIdB || null]);
    }
    if (companyIdA || companyIdB) {
      await pool.query(`DELETE FROM companies WHERE id IN ($1, $2)`, [companyIdA || null, companyIdB || null]);
    }
    if (userIdA) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [userIdA]);
    }
  });

  // 1. Create Baseline
  it("POST /api/projects/:id/baselines creates an immutable baseline snapshot with CPM metrics", async () => {
    const res = await request(app)
      .post(`/api/projects/${projectIdA}/baselines`)
      .set(auth(tokenA))
      .send({
        source_upload_id: upload1Id,
        name: "Initial Baseline v1",
        description: "Approved baseline for construction",
      });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty("id");
    expect(res.body.name).toBe("Initial Baseline v1");
    expect(res.body.description).toBe("Approved baseline for construction");
    expect(res.body.status).toBe("active");
    expect(res.body.total_activities).toBe(4);
    baseline1Id = res.body.id;

    // Verify baseline activities snapshot in database
    const { rows: actSnapshots } = await pool.query(
      `SELECT * FROM baseline_activities WHERE baseline_id=$1 ORDER BY activity_id`,
      [baseline1Id],
    );
    expect(actSnapshots.length).toBe(4);
    const a1 = actSnapshots.find((a) => a.code === "TASK-100");
    expect(a1).toBeDefined();
    expect(a1.duration_hours).toBe(80);
    expect(a1.is_critical).toBe(true);
  });

  // 2. Baseline Immutability
  it("Baseline activities remain immutable even if the original upload activities are changed", async () => {
    // Tamper with the original upload activities
    await pool.query(
      `UPDATE activities SET name='Tampered Name', duration_hours=999 WHERE upload_id=$1 AND code='TASK-100'`,
      [upload1Id],
    );

    // Verify baseline snapshot was NOT affected
    const { rows: snap } = await pool.query(
      `SELECT name, duration_hours FROM baseline_activities WHERE baseline_id=$1 AND code='TASK-100'`,
      [baseline1Id],
    );
    expect(snap[0].name).toBe("Foundation Work");
    expect(snap[0].duration_hours).toBe(80);

    // Restore original upload activity
    await pool.query(
      `UPDATE activities SET name='Foundation Work', duration_hours=80 WHERE upload_id=$1 AND code='TASK-100'`,
      [upload1Id],
    );
  });

  // 3. List Baselines
  it("GET /api/projects/:id/baselines returns all active baselines for the project", async () => {
    const res = await request(app)
      .get(`/api/projects/${projectIdA}/baselines`)
      .set(auth(tokenA));

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(1);
    expect(res.body[0].id).toBe(baseline1Id);
    expect(res.body[0].name).toBe("Initial Baseline v1");
    expect(res.body[0].source_filename).toBe("schedule_v1.xml");
  });

  // 4. Get Single Baseline
  it("GET /api/baselines/:id returns baseline details", async () => {
    const res = await request(app)
      .get(`/api/baselines/${baseline1Id}`)
      .set(auth(tokenA));

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(baseline1Id);
    expect(res.body.total_activities).toBe(4);
  });

  // 5. Compare Baseline with Upload (Deterministic comparison engine verification)
  it("GET /api/projects/:id/compare accurately compares baseline vs current upload", async () => {
    const res = await request(app)
      .get(`/api/projects/${projectIdA}/compare?baseline_id=${baseline1Id}&current_upload_id=${upload2Id}`)
      .set(auth(tokenA));

    expect(res.status).toBe(200);
    const data = res.body;

    // Verify ProjectDelaySummary
    expect(data.summary).toBeDefined();
    expect(data.summary.baseline_id).toBe(baseline1Id);
    expect(data.summary.baseline_name).toBe("Initial Baseline v1");
    expect(data.summary.current_upload_id).toBe(upload2Id);
    expect(data.summary.total_baseline_activities).toBe(4);
    expect(data.summary.total_current_activities).toBe(4);
    expect(data.summary.delayed_activities_count).toBeGreaterThanOrEqual(1);
    expect(data.summary.added_activities_count).toBe(1);
    expect(data.summary.removed_activities_count).toBe(1);

    // Verify Activities comparison
    const acts = data.activities;
    expect(acts.length).toBe(5); // 3 matched + 1 removed + 1 added

    // TASK-100: Foundation Work (Delayed by 5 days)
    const task100 = acts.find((a: any) => a.code === "TASK-100");
    expect(task100).toBeDefined();
    expect(task100.status).toBe("delayed");
    expect(task100.start_variance_days).toBe(5);
    expect(task100.finish_variance_days).toBe(5);
    expect(task100.baseline_start).toBeTruthy();
    expect(task100.current_start).toBeTruthy();
    expect(task100.progress_change_pct).toBe(50); // from 0 to 50

    // TASK-400: Removed activity
    const task400 = acts.find((a: any) => a.code === "TASK-400");
    expect(task400).toBeDefined();
    expect(task400.status).toBe("removed");
    expect(task400.current_start).toBeNull();
    expect(task400.start_variance_days).toBeNull(); // Missing date is null, never 0

    // TASK-500: Added activity
    const task500 = acts.find((a: any) => a.code === "TASK-500");
    expect(task500).toBeDefined();
    expect(task500.status).toBe("added");
    expect(task500.baseline_start).toBeNull();
    expect(task500.finish_variance_days).toBeNull(); // Missing date is null, never 0

    // Verify Milestones
    expect(Array.isArray(data.milestones)).toBe(true);
    const kickoff = data.milestones.find((m: any) => m.code === "MILE-100");
    expect(kickoff).toBeDefined();
    expect(kickoff.slippage_calendar_days).toBe(0);
    expect(kickoff.status).toBe("on_schedule");

    // Verify Critical Path tracking
    expect(data.critical_path).toBeDefined();
    expect(Array.isArray(data.critical_path.baseline_critical_activities)).toBe(true);
    expect(Array.isArray(data.critical_path.current_critical_activities)).toBe(true);
  });

  // 6. Multi-Tenant Isolation
  it("Rejects access to baselines and comparisons across different tenants (404)", async () => {
    // User B tries to view Company A's baseline
    const r1 = await request(app)
      .get(`/api/baselines/${baseline1Id}`)
      .set(auth(tokenB));
    expect(r1.status).toBe(404);

    // User B tries to compare Company A's baseline within Project Beta
    const r2 = await request(app)
      .get(`/api/projects/${projectIdB}/compare?baseline_id=${baseline1Id}&current_upload_id=${upload2Id}`)
      .set(auth(tokenB));
    expect(r2.status).toBe(404);

    // User A tries to compare with an invalid baseline ID
    const r3 = await request(app)
      .get(`/api/projects/${projectIdA}/compare?baseline_id=00000000-0000-0000-0000-000000000000&current_upload_id=${upload2Id}`)
      .set(auth(tokenA));
    expect(r3.status).toBe(404);
  });

  // 7. Baseline Archiving
  it("PATCH /api/projects/:id/baselines/:baselineId/archive archives baseline and hides it from default list", async () => {
    const archRes = await request(app)
      .patch(`/api/projects/${projectIdA}/baselines/${baseline1Id}/archive`)
      .set(auth(tokenA));

    expect(archRes.status).toBe(200);
    expect(archRes.body.status).toBe("archived");
    expect(archRes.body.archived_at).toBeTruthy();

    // GET without include_archived returns empty
    const list1 = await request(app)
      .get(`/api/projects/${projectIdA}/baselines`)
      .set(auth(tokenA));
    expect(list1.body.length).toBe(0);

    // GET with include_archived=true returns the archived baseline
    const list2 = await request(app)
      .get(`/api/projects/${projectIdA}/baselines?include_archived=true`)
      .set(auth(tokenA));
    expect(list2.body.length).toBe(1);
    expect(list2.body[0].status).toBe("archived");
  });

  // 8. Project Completion Fallback (Max Activity Finish when Header Finish is Missing)
  it("Falls back to latest activity finish when project header dates are missing and CPM encounters a cycle", async () => {
    // Create baseline upload with circular dependency (C1 <-> C2) and no project planned_finish
    const upBaseRes = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'cycle_base.xer', 2048, 'xer', 'cbase', 'parsed') RETURNING id`,
      [projectIdA],
    );
    const upBaseId = upBaseRes.rows[0].id;
    extraUploadIds.push(upBaseId);

    // Schedule has NO planned_finish
    await pool.query(
      `INSERT INTO schedules (upload_id, source, schema_version, parser_version, project_id, project_name, data_date, planned_start, planned_finish)
       VALUES ($1, 'xer', 1, '1.0.0', 'CYC-1', 'Cycle Project', '2027-01-01T08:00:00Z', '2027-01-01T08:00:00Z', NULL)`,
      [upBaseId],
    );

    await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours)
       VALUES
       ($1, 'CA1', 'CYC-100', 'Process Unit A', 'task', 'not_started', '2027-01-01T08:00:00Z', '2027-02-15T17:00:00Z', 160),
       ($1, 'CA2', 'CYC-200', 'Process Unit B (Latest Finish)', 'task', 'not_started', '2027-02-16T08:00:00Z', '2027-04-30T17:00:00Z', 240)`,
      [upBaseId],
    );

    // Cycle: CA1 -> CA2 and CA2 -> CA1
    await pool.query(
      `INSERT INTO relationships (upload_id, source_id, predecessor_id, successor_id, type)
       VALUES ($1, 'CR1', 'CA1', 'CA2', 'FS'), ($1, 'CR2', 'CA2', 'CA1', 'FS')`,
      [upBaseId],
    );

    // Create baseline
    const baseRes = await request(app)
      .post(`/api/projects/${projectIdA}/baselines`)
      .set(auth(tokenA))
      .send({
        source_upload_id: upBaseId,
        name: "Cycle Baseline",
      });
    expect(baseRes.status).toBe(201);
    const baseId = baseRes.body.id;
    extraBaselineIds.push(baseId);

    // Verify baseline recorded latest_activity_finish and criticality_source 'none'
    expect(baseRes.body.latest_activity_finish).toBe("2027-04-30T17:00:00Z");
    expect(baseRes.body.criticality_source).toBe("none");
    expect(baseRes.body.critical_activities).toBe(0);

    // Create updated schedule with CA2 finish delayed by 10 calendar days to 2027-05-10
    const upCurrRes = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'cycle_curr.xer', 2048, 'xer', 'ccurr', 'parsed') RETURNING id`,
      [projectIdA],
    );
    const upCurrId = upCurrRes.rows[0].id;
    extraUploadIds.push(upCurrId);

    await pool.query(
      `INSERT INTO schedules (upload_id, source, schema_version, parser_version, project_id, project_name, data_date, planned_start, planned_finish)
       VALUES ($1, 'xer', 1, '1.0.0', 'CYC-1', 'Cycle Project', '2027-01-15T08:00:00Z', '2027-01-01T08:00:00Z', NULL)`,
      [upCurrId],
    );

    await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours)
       VALUES
       ($1, 'CA1', 'CYC-100', 'Process Unit A', 'task', 'not_started', '2027-01-01T08:00:00Z', '2027-02-15T17:00:00Z', 160),
       ($1, 'CA2', 'CYC-200', 'Process Unit B (Latest Finish)', 'task', 'not_started', '2027-02-16T08:00:00Z', '2027-05-10T17:00:00Z', 240)`,
      [upCurrId],
    );

    await pool.query(
      `INSERT INTO relationships (upload_id, source_id, predecessor_id, successor_id, type)
       VALUES ($1, 'CR1', 'CA1', 'CA2', 'FS'), ($1, 'CR2', 'CA2', 'CA1', 'FS')`,
      [upCurrId],
    );

    // Compare
    const compRes = await request(app)
      .get(`/api/projects/${projectIdA}/compare?baseline_id=${baseId}&current_upload_id=${upCurrId}`)
      .set(auth(tokenA));

    expect(compRes.status).toBe(200);
    const summary = compRes.body.summary;
    const cp = compRes.body.critical_path;

    // Verified: header dates remain null and are NOT fabricated or mislabeled
    expect(summary.baseline_completion_date).toBeNull();
    expect(summary.current_projected_completion_date).toBeNull();
    expect(summary.overall_completion_variance_days).toBeNull();

    // Verified: explicit latest activity finish fallback is computed
    expect(summary.project_completion_source).toBe("latest_activity_finish");
    expect(summary.baseline_latest_activity_finish).toBe("2027-04-30T17:00:00Z");
    expect(summary.current_latest_activity_finish).toBe("2027-05-10T17:00:00Z");
    expect(summary.latest_activity_finish_variance_days).toBe(10);
    expect(summary.latest_activity_finish_variance_hours).toBe(240);

    // Verified: criticality source is 'none' when CPM cycles and no source fields are present
    expect(summary.criticality_source).toBe("none");
    expect(summary.criticality_source_note).toContain("circular dependencies");
    expect(cp.criticality_source).toBe("none");
    expect(cp.baseline_critical_activities).toHaveLength(0);
    expect(cp.current_critical_activities).toHaveLength(0);
  });

  // 9. Critical Path Fallback (Primavera-Provided Fields on CPM Cycle)
  it("Preserves Primavera-provided criticality and float when CPM has cycle and distinguishes source", async () => {
    // Create baseline with cycle AND Primavera source fields
    const upProvBaseRes = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'prov_base.xer', 2048, 'xer', 'pbase', 'parsed') RETURNING id`,
      [projectIdA],
    );
    const upProvBaseId = upProvBaseRes.rows[0].id;
    extraUploadIds.push(upProvBaseId);

    await pool.query(
      `INSERT INTO schedules (upload_id, source, schema_version, parser_version, project_id, project_name, data_date, planned_start, planned_finish)
       VALUES ($1, 'xer', 1, '1.0.0', 'PROV-1', 'Prov Project', '2026-01-01T08:00:00Z', '2026-01-01T08:00:00Z', '2026-06-30T17:00:00Z')`,
      [upProvBaseId],
    );

    // Activity PA1 is flagged critical in export (float 0). PA2 is not critical (float 80).
    await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours, source_total_float_hours, source_is_critical)
       VALUES
       ($1, 'PA1', 'PROV-100', 'Turbine Core', 'task', 'not_started', '2026-01-01T08:00:00Z', '2026-03-31T17:00:00Z', 120, 0, true),
       ($1, 'PA2', 'PROV-200', 'Turbine Auxiliary', 'task', 'not_started', '2026-02-01T08:00:00Z', '2026-04-30T17:00:00Z', 100, 80, false)`,
      [upProvBaseId],
    );

    // Dependency cycle PA1 <-> PA2
    await pool.query(
      `INSERT INTO relationships (upload_id, source_id, predecessor_id, successor_id, type)
       VALUES ($1, 'PR1', 'PA1', 'PA2', 'FS'), ($1, 'PR2', 'PA2', 'PA1', 'FS')`,
      [upProvBaseId],
    );

    const baseRes = await request(app)
      .post(`/api/projects/${projectIdA}/baselines`)
      .set(auth(tokenA))
      .send({
        source_upload_id: upProvBaseId,
        name: "Primavera Provided Baseline",
      });
    expect(baseRes.status).toBe(201);
    const baseId = baseRes.body.id;
    extraBaselineIds.push(baseId);

    expect(baseRes.body.criticality_source).toBe("primavera_provided");
    expect(baseRes.body.critical_activities).toBe(1); // PA1 was preserved as critical

    // Create current upload where PA2 becomes critical in Primavera source (float -20, critical true)
    const upProvCurrRes = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'prov_curr.xer', 2048, 'xer', 'pcurr', 'parsed') RETURNING id`,
      [projectIdA],
    );
    const upProvCurrId = upProvCurrRes.rows[0].id;
    extraUploadIds.push(upProvCurrId);

    await pool.query(
      `INSERT INTO schedules (upload_id, source, schema_version, parser_version, project_id, project_name, data_date, planned_start, planned_finish)
       VALUES ($1, 'xer', 1, '1.0.0', 'PROV-1', 'Prov Project', '2026-01-15T08:00:00Z', '2026-01-01T08:00:00Z', '2026-07-15T17:00:00Z')`,
      [upProvCurrId],
    );

    await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours, source_total_float_hours, source_is_critical)
       VALUES
       ($1, 'PA1', 'PROV-100', 'Turbine Core', 'task', 'not_started', '2026-01-01T08:00:00Z', '2026-03-31T17:00:00Z', 120, 0, true),
       ($1, 'PA2', 'PROV-200', 'Turbine Auxiliary', 'task', 'not_started', '2026-02-01T08:00:00Z', '2026-05-15T17:00:00Z', 100, -20, true)`,
      [upProvCurrId],
    );

    await pool.query(
      `INSERT INTO relationships (upload_id, source_id, predecessor_id, successor_id, type)
       VALUES ($1, 'PR1', 'PA1', 'PA2', 'FS'), ($1, 'PR2', 'PA2', 'PA1', 'FS')`,
      [upProvCurrId],
    );

    const compRes = await request(app)
      .get(`/api/projects/${projectIdA}/compare?baseline_id=${baseId}&current_upload_id=${upProvCurrId}`)
      .set(auth(tokenA));

    expect(compRes.status).toBe(200);
    const summary = compRes.body.summary;
    const cp = compRes.body.critical_path;
    const acts = compRes.body.activities;

    // Criticality source clearly distinguished
    expect(summary.criticality_source).toBe("primavera_provided");
    expect(summary.criticality_source_note).toContain("Primavera source export");
    expect(cp.criticality_source).toBe("primavera_provided");

    // Critical activities preserved accurately from export without CPM fabricating them
    expect(cp.baseline_critical_activities).toContain("PA1");
    expect(cp.baseline_critical_activities).not.toContain("PA2");
    expect(cp.current_critical_activities).toContain("PA1");
    expect(cp.current_critical_activities).toContain("PA2");

    // PA2 shifted from non-critical to critical
    const actPA2 = acts.find((a: any) => a.code === "PROV-200");
    expect(actPA2).toBeDefined();
    expect(actPA2.criticality_change).toBe("became_critical");
    expect(actPA2.baseline_is_critical).toBe(false);
    expect(actPA2.current_is_critical).toBe(true);
    expect(actPA2.baseline_total_float_hours).toBe(80);
    expect(actPA2.current_total_float_hours).toBe(-20);
    expect(actPA2.float_variance_hours).toBe(-100);

    // Verified: header dates present -> project_completion_source is 'project_header'
    expect(summary.project_completion_source).toBe("project_header");
    expect(summary.overall_completion_variance_days).toBe(15);
  });
});
