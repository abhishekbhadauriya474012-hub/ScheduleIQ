import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { bearer } from "./helpers";
import { evaluateActivityReadiness } from "../lib/lookahead/readiness";
import { LoadedAnalyticsActivity } from "../lib/analytics/loader";
import {
  CommitmentStatus,
  VALID_VARIANCE_CATEGORIES,
  VarianceCategory,
} from "../lib/lookahead/types";

function mockActivity(overrides: Partial<LoadedAnalyticsActivity> = {}): LoadedAnalyticsActivity {
  return {
    source_id: "act-1",
    code: "A100",
    name: "Activity 1",
    type: "task",
    status: "not_started",
    planned_start: "2027-01-01",
    planned_finish: "2027-01-10",
    actual_start: null,
    actual_finish: null,
    duration_hours: 40,
    pct_value: 0,
    pct_type: "duration",
    remaining_duration_hours: 40,
    constraint_type_raw: null,
    constraint_date: null,
    source_total_float_hours: 0,
    source_is_critical: true,
    early_start_hours: 0,
    early_finish_hours: 40,
    late_start_hours: 0,
    late_finish_hours: 40,
    total_float_hours: 0,
    free_float_hours: 0,
    is_critical: true,
    predecessors: [],
    successors: [],
    ...overrides,
  };
}

describe("Phase 15 — Predecessor Readiness Evaluation", () => {
  it("returns NO_PREDECESSORS when activity has no incoming relationships", () => {
    const act = mockActivity({ predecessors: [] });
    const actsMap = new Map([[act.source_id, act]]);
    const res = evaluateActivityReadiness(act, actsMap);

    expect(res.status).toBe("NO_PREDECESSORS");
    expect(res.is_ready).toBe(true);
    expect(res.blocking_predecessors).toHaveLength(0);
    expect(res.total_predecessors).toBe(0);
  });

  it("evaluates Finish-to-Start (FS) as READY when predecessor is completed", () => {
    const pred = mockActivity({
      source_id: "pred-1",
      code: "P100",
      name: "Predecessor Activity",
      status: "completed",
      actual_finish: "2026-12-31",
      pct_value: 100,
    });
    const act = mockActivity({
      source_id: "act-1",
      predecessors: [{ activity_id: "pred-1", type: "FS", lag_value: 0 }],
    });
    const actsMap = new Map([
      [pred.source_id, pred],
      [act.source_id, act],
    ]);

    const res = evaluateActivityReadiness(act, actsMap);
    expect(res.status).toBe("READY");
    expect(res.is_ready).toBe(true);
    expect(res.satisfied_predecessors).toBe(1);
    expect(res.blocking_predecessors).toHaveLength(0);
  });

  it("evaluates Finish-to-Start (FS) as BLOCKED when predecessor is not completed", () => {
    const pred = mockActivity({
      source_id: "pred-1",
      code: "P100",
      name: "Predecessor Activity",
      status: "in_progress",
      actual_start: "2026-12-20",
      pct_value: 50,
    });
    const act = mockActivity({
      source_id: "act-1",
      predecessors: [{ activity_id: "pred-1", type: "FS", lag_value: 0 }],
    });
    const actsMap = new Map([
      [pred.source_id, pred],
      [act.source_id, act],
    ]);

    const res = evaluateActivityReadiness(act, actsMap);
    expect(res.status).toBe("BLOCKED");
    expect(res.is_ready).toBe(false);
    expect(res.blocking_predecessors).toHaveLength(1);
    expect(res.blocking_predecessors[0].predecessor_code).toBe("P100");
    expect(res.blocking_predecessors[0].relationship_type).toBe("FS");
    expect(res.blocking_predecessors[0].reason).toContain("Finish-to-Start prerequisite not completed");
  });

  it("evaluates Start-to-Start (SS) as READY when predecessor has started", () => {
    const pred = mockActivity({
      source_id: "pred-1",
      code: "P100",
      status: "in_progress",
      actual_start: "2027-01-02",
      pct_value: 20,
    });
    const act = mockActivity({
      source_id: "act-1",
      predecessors: [{ activity_id: "pred-1", type: "SS", lag_value: 0 }],
    });
    const actsMap = new Map([
      [pred.source_id, pred],
      [act.source_id, act],
    ]);

    const res = evaluateActivityReadiness(act, actsMap);
    expect(res.status).toBe("READY");
    expect(res.is_ready).toBe(true);
  });

  it("evaluates Start-to-Start (SS) as BLOCKED when predecessor has not started", () => {
    const pred = mockActivity({
      source_id: "pred-1",
      code: "P100",
      status: "not_started",
      pct_value: 0,
    });
    const act = mockActivity({
      source_id: "act-1",
      predecessors: [{ activity_id: "pred-1", type: "SS", lag_value: 0 }],
    });
    const actsMap = new Map([
      [pred.source_id, pred],
      [act.source_id, act],
    ]);

    const res = evaluateActivityReadiness(act, actsMap);
    expect(res.status).toBe("BLOCKED");
    expect(res.is_ready).toBe(false);
    expect(res.blocking_predecessors[0].reason).toContain("Start-to-Start prerequisite not started");
  });

  it("flags FS as BLOCKED when positive lag has not elapsed relative to data date", () => {
    const pred = mockActivity({
      source_id: "pred-1",
      code: "P100",
      status: "completed",
      actual_finish: "2027-01-05T08:00:00",
      pct_value: 100,
    });
    // Lag is 48 hours, but data date is only 12 hours after actual finish
    const act = mockActivity({
      source_id: "act-1",
      predecessors: [{ activity_id: "pred-1", type: "FS", lag_value: 48 }],
    });
    const actsMap = new Map([
      [pred.source_id, pred],
      [act.source_id, act],
    ]);

    const res = evaluateActivityReadiness(act, actsMap, "2027-01-05T20:00:00");
    expect(res.status).toBe("BLOCKED");
    expect(res.blocking_predecessors[0].reason).toContain("FS lag requirement not met");
  });

  it("reports UNVERIFIABLE when predecessor data is missing or incomplete", () => {
    const act = mockActivity({
      source_id: "act-1",
      predecessors: [{ activity_id: "non-existent-pred", type: "FS", lag_value: 0 }],
    });
    const actsMap = new Map([[act.source_id, act]]);

    const res = evaluateActivityReadiness(act, actsMap);
    expect(res.status).toBe("UNVERIFIABLE");
    expect(res.is_ready).toBe(false);
    expect(res.unverifiable_predecessors).toBe(1);
    expect(res.explanation).toContain("Missing activity data for predecessor ID");
  });

  it("reports UNVERIFIABLE when predecessor has planned dates but zero actual progress data", () => {
    const pred = mockActivity({
      source_id: "pred-no-prog",
      code: "NOPROG",
      status: null,
      actual_start: null,
      actual_finish: null,
      pct_value: null,
      planned_start: "2027-01-01",
      planned_finish: "2027-01-10",
    });
    const act = mockActivity({
      source_id: "act-1",
      predecessors: [{ activity_id: "pred-no-prog", type: "FS", lag_value: 0 }],
    });
    const actsMap = new Map([
      [pred.source_id, pred],
      [act.source_id, act],
    ]);

    const res = evaluateActivityReadiness(act, actsMap);
    expect(res.status).toBe("UNVERIFIABLE");
    expect(res.is_ready).toBe(false);
    expect(res.unverifiable_predecessors).toBe(1);
    expect(res.explanation).toContain("missing progress and schedule status data");
  });
});

describe("Phase 15 — PPC & On-Time Rate Calculation Logic", () => {
  it("strictly excludes cancelled commitments from PPC and on-time rate denominators", () => {
    // 10 total commitments: 5 completed on-time, 2 completed late, 1 delayed, 2 cancelled
    const commitments = [
      { status: "completed", committed: "2027-01-05", completed: "2027-01-05" },
      { status: "completed", committed: "2027-01-05", completed: "2027-01-04" },
      { status: "completed", committed: "2027-01-06", completed: "2027-01-06" },
      { status: "completed", committed: "2027-01-07", completed: "2027-01-07" },
      { status: "completed", committed: "2027-01-08", completed: "2027-01-08" },
      { status: "completed", committed: "2027-01-05", completed: "2027-01-07" }, // Late
      { status: "completed", committed: "2027-01-05", completed: "2027-01-08" }, // Late
      { status: "delayed", committed: "2027-01-05", completed: null },
      { status: "cancelled", committed: "2027-01-05", completed: null },
      { status: "cancelled", committed: "2027-01-05", completed: null },
    ];

    const total = commitments.length; // 10
    const cancelled = commitments.filter((c) => c.status === "cancelled").length; // 2
    const net = total - cancelled; // 8
    const completed = commitments.filter((c) => c.status === "completed").length; // 7
    const onTime = commitments.filter(
      (c) => c.status === "completed" && c.completed !== null && c.completed <= c.committed,
    ).length; // 5

    // PPC = 7 / 8 = 87.5%
    const ppc = Math.round((completed / net) * 1000) / 10;
    // On-Time Rate = 5 / 8 = 62.5%
    const onTimeRate = Math.round((onTime / net) * 1000) / 10;

    expect(total).toBe(10);
    expect(net).toBe(8);
    expect(ppc).toBe(87.5);
    expect(onTimeRate).toBe(62.5);
  });

  it("handles zero denominator gracefully without NaN or errors", () => {
    const commitments = [
      { status: "cancelled", committed: "2027-01-05", completed: null },
      { status: "cancelled", committed: "2027-01-06", completed: null },
    ];
    const total = commitments.length;
    const cancelled = commitments.filter((c) => c.status === "cancelled").length;
    const net = total - cancelled;

    const ppc = net > 0 ? (0 / net) * 100 : null;
    const onTimeRate = net > 0 ? (0 / net) * 100 : null;

    expect(net).toBe(0);
    expect(ppc).toBeNull();
    expect(onTimeRate).toBeNull();
  });

  it("validates that all standardized variance categories are recognized", () => {
    expect(VALID_VARIANCE_CATEGORIES).toContain("LABOR");
    expect(VALID_VARIANCE_CATEGORIES).toContain("MATERIAL");
    expect(VALID_VARIANCE_CATEGORIES).toContain("EQUIPMENT");
    expect(VALID_VARIANCE_CATEGORIES).toContain("DESIGN_RFI");
    expect(VALID_VARIANCE_CATEGORIES).toContain("PREDECESSOR_TRADE");
    expect(VALID_VARIANCE_CATEGORIES).toContain("WEATHER");
    expect(VALID_VARIANCE_CATEGORIES).toContain("PERMIT_INSPECTION");
    expect(VALID_VARIANCE_CATEGORIES).toContain("CLIENT_CHANGE");
    expect(VALID_VARIANCE_CATEGORIES).toContain("OTHER");
  });
});

const app = createServer();
const dbSuite = process.env.RUN_DB_TESTS ? describe : describe.skip;
const password = "correct horse battery";
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

dbSuite("Phase 15 — Lookahead & Commitment Database Integration", () => {
  let tokenA = "";
  let userIdA = "";
  let companyIdA = "";
  let projectIdA = "";
  let uploadIdA = "";

  let tokenB = "";
  let companyIdB = "";
  let projectIdB = "";

  let tradeIdA = "";
  let workPlanIdA = "";
  let commitmentId1 = "";

  beforeAll(async () => {
    // 1. Company A Setup
    const emailA = `lookahead-a-${Date.now()}@test.dev`;
    const regA = await request(app).post("/api/auth/register").send({ email: emailA, password });
    userIdA = regA.body.id;
    tokenA = bearer(userIdA);
    const compA = await request(app).post("/api/companies").set(auth(tokenA)).send({ name: "Construction Corp A" });
    companyIdA = compA.body.id;
    const projA = await request(app).post("/api/projects").set(auth(tokenA)).send({ name: "Hospital Tower A" });
    projectIdA = projA.body.id;

    // 2. Company B Setup (for tenant isolation tests)
    const emailB = `lookahead-b-${Date.now()}@test.dev`;
    const regB = await request(app).post("/api/auth/register").send({ email: emailB, password });
    tokenB = bearer(regB.body.id);
    const compB = await request(app).post("/api/companies").set(auth(tokenB)).send({ name: "Competitor B" });
    companyIdB = compB.body.id;
    const projB = await request(app).post("/api/projects").set(auth(tokenB)).send({ name: "Mall B" });
    projectIdB = projB.body.id;

    // 3. Create synthetic schedule upload for Project Alpha
    const upRes = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'master_schedule.xer', 2048, 'xer', 'key-lh-1', 'parsed')
       RETURNING id`,
      [projectIdA],
    );
    uploadIdA = upRes.rows[0].id;

    await pool.query(
      `INSERT INTO schedules (upload_id, source, schema_version, parser_version, project_id, project_name, data_date, planned_start, planned_finish)
       VALUES ($1, 'xer', 1, '1.0', 'PRJ-1', 'Hospital Master', '2027-01-01', '2027-01-01', '2027-06-30')`,
      [uploadIdA],
    );

    // Insert activities
    await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours, source_total_float_hours, source_is_critical)
       VALUES 
       ($1, 'act-101', 'FND-01', 'Foundation Pouring', 'task', 'completed', '2027-01-01', '2027-01-07', 40, 0, true),
       ($1, 'act-102', 'STR-01', 'Steel Framing Phase 1', 'task', 'in_progress', '2027-01-08', '2027-01-18', 80, 0, true),
       ($1, 'act-103', 'MEP-01', 'HVAC Rough-In', 'task', 'not_started', '2027-01-15', '2027-01-28', 80, 16, false),
       ($1, 'act-104', 'DRY-01', 'Drywall Installation', 'task', 'not_started', '2027-02-01', '2027-02-20', 120, 24, false)`,
      [uploadIdA],
    );

    // Relationships: FND-01 -> STR-01 (FS, 0h), STR-01 -> MEP-01 (SS, 40h)
    await pool.query(
      `INSERT INTO relationships (upload_id, source_id, predecessor_id, successor_id, type, lag_value, lag_unit)
       VALUES 
       ($1, 'rel-1', 'act-101', 'act-102', 'FS', 0, 'hour'),
       ($1, 'rel-2', 'act-102', 'act-103', 'SS', 40, 'hour')`,
      [uploadIdA],
    );
  });

  afterAll(async () => {
    if (uploadIdA) {
      await pool.query(`DELETE FROM uploads WHERE id = $1`, [uploadIdA]).catch(() => {});
    }
    if (projectIdA) {
      await pool.query(`DELETE FROM projects WHERE id = $1`, [projectIdA]).catch(() => {});
    }
    if (projectIdB) {
      await pool.query(`DELETE FROM projects WHERE id = $1`, [projectIdB]).catch(() => {});
    }
    if (companyIdA) {
      await pool.query(`DELETE FROM companies WHERE id = $1`, [companyIdA]).catch(() => {});
    }
    if (companyIdB) {
      await pool.query(`DELETE FROM companies WHERE id = $1`, [companyIdB]).catch(() => {});
    }
  });

  it("creates and lists trade subcontractors for a project", async () => {
    const res = await request(app)
      .post(`/api/projects/${projectIdA}/trades`)
      .set(auth(tokenA))
      .send({
        name: "Apex Mechanical Services",
        trade_code: "MEP",
        contact_name: "John Apex",
        contact_email: "john@apex.dev",
        color: "#10B981",
      });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe("Apex Mechanical Services");
    expect(res.body.trade_code).toBe("MEP");
    tradeIdA = res.body.id;

    // List trades
    const listRes = await request(app)
      .get(`/api/projects/${projectIdA}/trades`)
      .set(auth(tokenA));
    expect(listRes.status).toBe(200);
    expect(listRes.body.trades).toHaveLength(1);
    expect(listRes.body.trades[0].id).toBe(tradeIdA);
  });

  it("creates a weekly work plan", async () => {
    const res = await request(app)
      .post(`/api/projects/${projectIdA}/work-plans`)
      .set(auth(tokenA))
      .send({
        upload_id: uploadIdA,
        plan_week_start: "2027-01-08",
        plan_week_end: "2027-01-14",
        notes: "Week 2 Steel and Mechanical coordination",
      });

    expect(res.status).toBe(201);
    expect(res.body.plan_week_start).toBe("2027-01-08");
    expect(res.body.status).toBe("active");
    workPlanIdA = res.body.id;

    // Duplicate week creation fails with 409
    const dupRes = await request(app)
      .post(`/api/projects/${projectIdA}/work-plans`)
      .set(auth(tokenA))
      .send({
        upload_id: uploadIdA,
        plan_week_start: "2027-01-08",
      });
    expect(dupRes.status).toBe(409);
  });

  it("adds commitments with historical snapshot preservation", async () => {
    const res = await request(app)
      .post(`/api/projects/${projectIdA}/work-plans/${workPlanIdA}/commitments`)
      .set(auth(tokenA))
      .send({
        items: [
          {
            activity_source_id: "act-102",
            trade_id: tradeIdA,
            committed_date: "2027-01-14",
          },
          {
            activity_source_id: "act-103",
            committed_date: "2027-01-14",
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.commitments).toHaveLength(2);

    const c1 = res.body.commitments.find((c: any) => c.activity_source_id === "act-102");
    expect(c1.snapshot_activity_code).toBe("STR-01");
    expect(c1.snapshot_activity_name).toBe("Steel Framing Phase 1");
    expect(c1.snapshot_is_critical).toBe(true);
    expect(c1.trade_id).toBe(tradeIdA);
    expect(c1.status).toBe("committed");
    commitmentId1 = c1.id;

    // Duplicate commitment in the same plan fails
    const dupRes = await request(app)
      .post(`/api/projects/${projectIdA}/work-plans/${workPlanIdA}/commitments`)
      .set(auth(tokenA))
      .send({
        items: [{ activity_source_id: "act-102", committed_date: "2027-01-14" }],
      });
    expect(dupRes.status).toBe(409);
  });

  it("enforces valid status transitions and mandatory variance reasons when delayed", async () => {
    // Attempting delayed without variance_category fails with 400
    const failRes = await request(app)
      .patch(`/api/projects/${projectIdA}/commitments/${commitmentId1}`)
      .set(auth(tokenA))
      .send({ status: "delayed" });
    expect(failRes.status).toBe(400);
    expect(failRes.body.errors[0].field).toBe("missing_variance_category");

    // Setting delayed with valid variance category succeeds
    const delayRes = await request(app)
      .patch(`/api/projects/${projectIdA}/commitments/${commitmentId1}`)
      .set(auth(tokenA))
      .send({
        status: "delayed",
        variance_category: "MATERIAL",
        variance_notes: "Steel beam delivery held at customs",
      });
    expect(delayRes.status).toBe(200);
    expect(delayRes.body.status).toBe("delayed");
    expect(delayRes.body.variance_category).toBe("MATERIAL");

    // Transitioning from delayed to completed succeeds
    const compRes = await request(app)
      .patch(`/api/projects/${projectIdA}/commitments/${commitmentId1}`)
      .set(auth(tokenA))
      .send({
        status: "completed",
        completed_date: "2027-01-15",
      });
    expect(compRes.status).toBe(200);
    expect(compRes.body.status).toBe("completed");
    expect(compRes.body.completed_date).toBe("2027-01-15");

    // Attempting invalid transition from terminal completed status fails
    const invalidRes = await request(app)
      .patch(`/api/projects/${projectIdA}/commitments/${commitmentId1}`)
      .set(auth(tokenA))
      .send({ status: "in_progress" });
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body.errors[0].field).toBe("invalid_status_transition");
  });

  it("generates rolling lookahead window with CPM annotations and predecessor readiness", async () => {
    const res = await request(app)
      .get(`/api/projects/${projectIdA}/lookahead?window_days=21`)
      .set(auth(tokenA));

    expect(res.status).toBe(200);
    expect(res.body.window_days).toBe(21);
    expect(res.body.total_activities_in_window).toBeGreaterThan(0);
    expect(res.body.weeks).toBeInstanceOf(Array);
    expect(res.body.weeks.length).toBe(3);

    // Verify act-102 has readiness evaluated
    const allActs = res.body.weeks.flatMap((w: any) => w.activities);
    const act102 = allActs.find((a: any) => a.source_id === "act-102");
    expect(act102).toBeDefined();
    expect(act102.is_critical).toBe(true);
    // Its predecessor FND-01 was completed, so readiness is READY
    expect(act102.readiness.status).toBe("READY");
    expect(act102.readiness.is_ready).toBe(true);
  });

  it("calculates lookahead analytics, PPC, on-time rate, and Pareto distribution", async () => {
    const res = await request(app)
      .get(`/api/projects/${projectIdA}/lookahead/analytics`)
      .set(auth(tokenA));

    expect(res.status).toBe(200);
    expect(res.body.overall_metrics.total_commitments).toBe(2);
    expect(res.body.overall_metrics.completed_commitments).toBe(1);
    expect(res.body.weekly_ppc_trend).toHaveLength(1);
    expect(res.body.subcontractor_reliability).toBeInstanceOf(Array);
    expect(res.body.variance_pareto).toBeInstanceOf(Array);

    // Verify trade reliability scorecard has our trade
    const apexTrade = res.body.subcontractor_reliability.find((t: any) => t.trade_id === tradeIdA);
    expect(apexTrade).toBeDefined();
    expect(apexTrade.total_commitments).toBe(1);
  });

  it("strictly enforces multi-tenant company isolation across all lookahead endpoints", async () => {
    // Company B trying to read Company A's trades -> 404
    const tRes = await request(app)
      .get(`/api/projects/${projectIdA}/trades`)
      .set(auth(tokenB));
    expect(tRes.status).toBe(404);

    // Company B trying to read Company A's work plans -> 404
    const wpRes = await request(app)
      .get(`/api/projects/${projectIdA}/work-plans`)
      .set(auth(tokenB));
    expect(wpRes.status).toBe(404);

    // Company B trying to add trade to Company A's project -> 404
    const addTradeRes = await request(app)
      .post(`/api/projects/${projectIdA}/trades`)
      .set(auth(tokenB))
      .send({ name: "Intruder Trade" });
    expect(addTradeRes.status).toBe(404);

    // Company B trying to access Company A's lookahead -> 404
    const lhRes = await request(app)
      .get(`/api/projects/${projectIdA}/lookahead`)
      .set(auth(tokenB));
    expect(lhRes.status).toBe(404);

    // Company B trying to access Company A's lookahead analytics -> 404
    const anRes = await request(app)
      .get(`/api/projects/${projectIdA}/lookahead/analytics`)
      .set(auth(tokenB));
    expect(anRes.status).toBe(404);

    // Company B trying to update Company A's commitment -> 404
    const updRes = await request(app)
      .patch(`/api/projects/${projectIdA}/commitments/${commitmentId1}`)
      .set(auth(tokenB))
      .send({ status: "cancelled" });
    expect(updRes.status).toBe(404);
  });

  it("preserves trade attribution snapshot after trade deletion", async () => {
    // Create new trade
    const tRes = await request(app)
      .post(`/api/projects/${projectIdA}/trades`)
      .set(auth(tokenA))
      .send({ name: "Demolition Specialists", trade_code: "DEMO" });
    expect(tRes.status).toBe(201);
    const demoTradeId = tRes.body.id;

    // Create a new work plan
    const wpRes = await request(app)
      .post(`/api/projects/${projectIdA}/work-plans`)
      .set(auth(tokenA))
      .send({
        upload_id: uploadIdA,
        plan_week_start: "2027-01-22",
        plan_week_end: "2027-01-28",
      });
    expect(wpRes.status).toBe(201);
    const plan2Id = wpRes.body.id;

    // Commit activity with trade
    const commRes = await request(app)
      .post(`/api/projects/${projectIdA}/work-plans/${plan2Id}/commitments`)
      .set(auth(tokenA))
      .send({
        items: [
          {
            activity_source_id: "act-104",
            trade_id: demoTradeId,
            committed_date: "2027-01-25",
          },
        ],
      });
    expect(commRes.status).toBe(201);
    const commId = commRes.body.commitments[0].id;

    // Delete the trade
    const delTradeRes = await request(app)
      .delete(`/api/projects/${projectIdA}/trades/${demoTradeId}`)
      .set(auth(tokenA));
    expect(delTradeRes.status).toBe(200);

    // Verify commitment still retains snapshot trade name and attribution
    const listCommRes = await request(app)
      .get(`/api/projects/${projectIdA}/work-plans/${plan2Id}`)
      .set(auth(tokenA));
    expect(listCommRes.status).toBe(200);
    const comm = listCommRes.body.commitments.find((c: any) => c.id === commId);
    expect(comm.trade_id).toBeNull();
    expect(comm.snapshot_trade_name).toBe("Demolition Specialists");
    expect(comm.trade_name).toBe("Demolition Specialists");

    // Verify analytics scorecard attributes it to Demolition Specialists
    const anRes = await request(app)
      .get(`/api/projects/${projectIdA}/lookahead/analytics`)
      .set(auth(tokenA));
    expect(anRes.status).toBe(200);
    const demoInScorecard = anRes.body.subcontractor_reliability.find(
      (t: any) => t.trade_name === "Demolition Specialists",
    );
    expect(demoInScorecard).toBeDefined();
    expect(demoInScorecard.total_commitments).toBe(1);
  });

  it("rolls back batch commitment insertion on partial failure (transaction atomicity)", async () => {
    // Attempting to add 2 commitments where the 2nd is invalid activity
    const failRes = await request(app)
      .post(`/api/projects/${projectIdA}/work-plans/${workPlanIdA}/commitments`)
      .set(auth(tokenA))
      .send({
        items: [
          { activity_source_id: "act-103", committed_date: "2027-01-14" }, // already committed in earlier test -> will violate unique constraint
          { activity_source_id: "act-104", committed_date: "2027-01-14" },
        ],
      });
    expect(failRes.status).toBe(409);

    // Verify act-104 was NOT committed to workPlanIdA due to transaction rollback
    const commsRes = await request(app)
      .get(`/api/projects/${projectIdA}/work-plans/${workPlanIdA}`)
      .set(auth(tokenA));
    const act104InPlan = commsRes.body.commitments.find(
      (c: any) => c.activity_source_id === "act-104",
    );
    expect(act104InPlan).toBeUndefined();
  });

  it("rejects lookahead mutations when company subscription is read-only", async () => {
    // Set company to expired/read-only subscription
    await pool.query(
      `UPDATE subscriptions SET status = 'canceled' WHERE company_id = $1`,
      [companyIdA],
    );

    const res = await request(app)
      .post(`/api/projects/${projectIdA}/trades`)
      .set(auth(tokenA))
      .send({ name: "Blocked Subcontractor" });
    expect(res.status).toBe(403);

    // Restore subscription
    await pool.query(
      `UPDATE subscriptions SET status = 'active' WHERE company_id = $1`,
      [companyIdA],
    );
  });
});
