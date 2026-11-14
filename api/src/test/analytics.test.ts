import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { bearer } from "./helpers";
import { computeScheduleCompleteness } from "../lib/analytics/completeness";
import { computeScheduleHealth } from "../lib/analytics/healthEngine";
import { computeCriticalRisk } from "../lib/analytics/riskEngine";
import { computeProgressAnalytics } from "../lib/analytics/progressEngine";
import { computeDelayAttribution } from "../lib/analytics/attributionEngine";
import { computeCompletionForecast } from "../lib/analytics/forecastEngine";
import { generateAIInsights } from "../lib/analytics/aiInsightsService";
import { LoadedAnalyticsContext, LoadedAnalyticsActivity } from "../lib/analytics/loader";

const app = createServer();
const dbSuite = process.env.RUN_DB_TESTS ? describe : describe.skip;
const password = "correct horse battery";
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

describe("Advanced Schedule Analytics (Phase 13 Unit Engines)", () => {
  // Helper to construct a synthetic LoadedAnalyticsContext
  function createMockContext(overrides?: Partial<LoadedAnalyticsContext>): LoadedAnalyticsContext {
    const act1: LoadedAnalyticsActivity = {
      source_id: "act1",
      code: "A100",
      name: "Design",
      type: "task",
      status: "completed",
      planned_start: "2026-01-01T08:00:00.000Z",
      planned_finish: "2026-03-01T17:00:00.000Z",
      actual_start: "2026-01-01T08:00:00.000Z",
      actual_finish: "2026-03-01T17:00:00.000Z",
      duration_hours: 320,
      pct_value: 100,
      pct_type: "duration",
      remaining_duration_hours: 0,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 0,
      source_is_critical: true,
      early_start_hours: 0,
      early_finish_hours: 320,
      late_start_hours: 0,
      late_finish_hours: 320,
      total_float_hours: 0,
      free_float_hours: 0,
      is_critical: true,
      predecessors: [],
      successors: [{ activity_id: "act2", type: "FS", lag_value: 0 }],
    };

    const act2: LoadedAnalyticsActivity = {
      source_id: "act2",
      code: "A200",
      name: "Procurement",
      type: "task",
      status: "in_progress",
      planned_start: "2026-03-02T08:00:00.000Z",
      planned_finish: "2026-05-15T17:00:00.000Z",
      actual_start: "2026-03-02T08:00:00.000Z",
      actual_finish: null,
      duration_hours: 400, // > 352h high duration indicator
      pct_value: 50,
      pct_type: "duration",
      remaining_duration_hours: 200,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 40,
      source_is_critical: false,
      early_start_hours: 320,
      early_finish_hours: 720,
      late_start_hours: 360,
      late_finish_hours: 760,
      total_float_hours: 40, // near-critical (<= 80h)
      free_float_hours: 0,
      is_critical: false,
      predecessors: [{ activity_id: "act1", type: "FS", lag_value: 0 }],
      successors: [{ activity_id: "act3", type: "FS", lag_value: 0 }],
    };

    const act3: LoadedAnalyticsActivity = {
      source_id: "act3",
      code: "A300",
      name: "Construction",
      type: "task",
      status: "not_started",
      planned_start: "2026-05-16T08:00:00.000Z",
      planned_finish: "2026-05-25T17:00:00.000Z", // planned finish before data_date 2026-06-01 -> overdue!
      actual_start: null,
      actual_finish: null,
      duration_hours: 64,
      pct_value: 0,
      pct_type: "duration",
      remaining_duration_hours: 64,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 0,
      source_is_critical: true,
      early_start_hours: 720,
      early_finish_hours: 784,
      late_start_hours: 720,
      late_finish_hours: 784,
      total_float_hours: 0,
      free_float_hours: 0,
      is_critical: true,
      predecessors: [{ activity_id: "act2", type: "FS", lag_value: 0 }],
      successors: [{ activity_id: "act4", type: "FS", lag_value: 0 }],
    };

    const act4: LoadedAnalyticsActivity = {
      source_id: "act4",
      code: "M100",
      name: "Substantial Completion",
      type: "finish_milestone",
      status: "not_started",
      planned_start: "2026-12-31T17:00:00.000Z",
      planned_finish: "2026-12-31T17:00:00.000Z",
      actual_start: null,
      actual_finish: null,
      duration_hours: 0,
      pct_value: 0,
      pct_type: "duration",
      remaining_duration_hours: 0,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 0,
      source_is_critical: true,
      early_start_hours: 784,
      early_finish_hours: 784,
      late_start_hours: 784,
      late_finish_hours: 784,
      total_float_hours: 0,
      free_float_hours: 0,
      is_critical: true,
      predecessors: [{ activity_id: "act3", type: "FS", lag_value: 0 }],
      successors: [],
    };

    const activities = [act1, act2, act3, act4];
    const activitiesById = new Map<string, LoadedAnalyticsActivity>();
    const activitiesByCode = new Map<string, LoadedAnalyticsActivity>();
    for (const a of activities) {
      activitiesById.set(a.source_id, a);
      if (a.code) activitiesByCode.set(a.code, a);
    }

    return {
      project: { id: "p1", name: "Test Project", company_id: "c1" },
      upload: { id: "u1", filename: "schedule.xer", status: "parsed", created_at: "2026-05-01T00:00:00.000Z" },
      schedule: {
        project_name: "Test Project",
        data_date: "2026-06-01T00:00:00.000Z",
        planned_start: "2026-01-01T00:00:00.000Z",
        planned_finish: "2026-12-31T17:00:00.000Z",
      },
      dataQuality: {
        total_activities: 4,
        total_relationships: 3,
        has_baseline: true,
        has_data_date: true,
        has_planned_dates_pct: 100,
        has_actual_dates_pct: 100,
        has_durations_pct: 100,
        has_progress_pct: 100,
        has_float_data: true,
        has_circular_dependency: false,
        cpm_ok: true,
        issues: [],
        completeness_score: 95,
      },
      activities,
      activitiesById,
      activitiesByCode,
      relationships: [
        { source_id: "r1", predecessor_id: "act1", successor_id: "act2", type: "FS", lag_value: 0, lag_unit: "hour" },
        { source_id: "r2", predecessor_id: "act2", successor_id: "act3", type: "FS", lag_value: 0, lag_unit: "hour" },
        { source_id: "r3", predecessor_id: "act3", successor_id: "act4", type: "FS", lag_value: 0, lag_unit: "hour" },
      ],
      cpmResult: {
        ok: true,
        issues: [],
        excluded: [],
        projectFinish: 784,
        activities: [],
      },
      criticalitySource: "cpm_calculated",
      criticalitySourceNote: "Deterministic CPM float calculation.",
      latestActivityFinish: "2026-12-31T17:00:00.000Z",
      baseline: {
        id: "b1",
        name: "Baseline Revision 0",
        created_at: "2026-01-01T00:00:00.000Z",
        data_date: "2026-01-01T00:00:00.000Z",
        planned_finish: "2026-12-21T17:00:00.000Z",
        latest_activity_finish: "2026-12-21T17:00:00.000Z",
        cpm_project_finish_hours: 704,
        activities: new Map([
          ["act1", { planned_start: "2026-01-01T08:00:00.000Z", planned_finish: "2026-03-01T17:00:00.000Z", duration_hours: 320, is_critical: true, total_float_hours: 0 }],
          ["act2", { planned_start: "2026-03-02T08:00:00.000Z", planned_finish: "2026-05-10T17:00:00.000Z", duration_hours: 360, is_critical: false, total_float_hours: 40 }], // delayed by 5 days
          ["act3", { planned_start: "2026-05-11T08:00:00.000Z", planned_finish: "2026-05-20T17:00:00.000Z", duration_hours: 64, is_critical: true, total_float_hours: 0 }], // consequential delay
          ["act4", { planned_start: "2026-12-21T17:00:00.000Z", planned_finish: "2026-12-21T17:00:00.000Z", duration_hours: 0, is_critical: true, total_float_hours: 0 }], // milestone slipped by 10 days
        ]),
      },
      hasActualDateColumns: true,
      actualDateColumns: { startAvailable: true, finishAvailable: true },
      ...overrides,
    };
  }

  it("13.1 Completeness: calculates score based on planned dates, actuals, and logic", () => {
    const completeness = computeScheduleCompleteness({
      activities: [
        { source_id: "a1", planned_start: "2026-01-01", planned_finish: "2026-02-01", actual_start: "2026-01-01", actual_finish: "2026-02-01", duration_hours: 160, pct_value: 100, status: "completed", type: "task" },
        { source_id: "a2", planned_start: "2026-02-02", planned_finish: "2026-03-01", actual_start: "2026-02-02", actual_finish: null, duration_hours: 160, pct_value: 50, status: "in_progress", type: "task" },
      ],
      relationships: [{ source_id: "r1", predecessor_id: "a1", successor_id: "a2", type: "FS" }],
      schedule: { planned_start: "2026-01-01", planned_finish: "2026-03-01", data_date: "2026-02-15" },
      hasBaseline: true,
      cpmResult: { ok: true, issues: [], excluded: [], projectFinish: 320, activities: [] },
    });

    expect(completeness.completeness_score).toBeGreaterThan(90);
    expect(completeness.has_data_date).toBe(true);
    expect(completeness.has_circular_dependency).toBe(false);
  });

  it("13.2 Health Engine: evaluates 10 DCMA indicators and computes composite score", () => {
    const ctx = createMockContext();
    const health = computeScheduleHealth(ctx);

    expect(health.indicators.length).toBe(10);
    expect(health.overall_score).toBeGreaterThanOrEqual(0);
    expect(health.overall_score).toBeLessThanOrEqual(100);
    expect(["A", "B", "C", "D", "F"]).toContain(health.grade);
    expect(health.passed_indicators + health.failed_indicators).toBeLessThanOrEqual(10);

    // High duration indicator (act2 is 400h > 352h)
    const highDur = health.indicators.find((i) => i.id === "high_duration");
    expect(highDur).toBeDefined();
    expect(highDur?.defect_count).toBe(1);
    expect(highDur?.violating_activity_ids).toContain("act2");
  });

  it("13.2 Health Engine: actual_dates_quality reports INFO / NOT VERIFIABLE when source export lacks actual-date columns", () => {
    const baseCtx = createMockContext();
    // Simulate export without actual date columns (startAvailable = false, finishAvailable = false)
    const noActualsActivities = baseCtx.activities.map((a) => ({
      ...a,
      actual_start: null,
      actual_finish: null,
    }));
    const ctx: LoadedAnalyticsContext = {
      ...baseCtx,
      hasActualDateColumns: false,
      actualDateColumns: { startAvailable: false, finishAvailable: false },
      activities: noActualsActivities,
      activitiesById: new Map(noActualsActivities.map((a) => [a.source_id, a])),
      activitiesByCode: new Map(noActualsActivities.map((a) => [a.code || a.source_id, a])),
    };

    const health = computeScheduleHealth(ctx);
    const actualQuality = health.indicators.find((i) => i.id === "actual_dates_quality");
    expect(actualQuality).toBeDefined();
    // Must be INFO / NOT VERIFIABLE
    expect(actualQuality?.severity).toBe("info");
    expect(actualQuality?.status).toBe("NOT VERIFIABLE");
    expect(actualQuality?.passed).toBe(false);
    expect(actualQuality?.score).toBeNull();
    expect(actualQuality?.defect_count).toBe(0);
    expect(actualQuality?.explanation).toContain("XER TASK table does not declare the required actual-date columns");

    // Must NOT increment passed_indicators and must NOT increment critical_deficiencies
    expect(health.passed_indicators).toBeLessThan(health.total_indicators);
    expect(health.info_indicators).toBe(1);

    // INFO indicator does not penalize health score (remaining indicators scored against their own weight sum)
    expect(health.overall_score).toBeGreaterThanOrEqual(70);
  });

  it("13.2 Health Engine: unstarted schedule reports INFO, passed=false, score=null, and does not artificially improve score", () => {
    const baseCtx = createMockContext();
    const unstartedActivities = baseCtx.activities.map((a) => ({
      ...a,
      status: "not_started" as const,
      actual_start: null,
      actual_finish: null,
      pct_value: 0,
    }));
    const ctx: LoadedAnalyticsContext = {
      ...baseCtx,
      hasActualDateColumns: true,
      actualDateColumns: { startAvailable: true, finishAvailable: true },
      activities: unstartedActivities,
      activitiesById: new Map(unstartedActivities.map((a) => [a.source_id, a])),
      activitiesByCode: new Map(unstartedActivities.map((a) => [a.code || a.source_id, a])),
    };

    const health = computeScheduleHealth(ctx);
    const actualQuality = health.indicators.find((i) => i.id === "actual_dates_quality");
    expect(actualQuality).toBeDefined();
    expect(actualQuality?.severity).toBe("info");
    expect(actualQuality?.status).toBe("NOT APPLICABLE");
    expect(actualQuality?.passed).toBe(false);
    expect(actualQuality?.score).toBeNull();
    expect(actualQuality?.defect_count).toBe(0);
    expect(health.info_indicators).toBe(1);
  });

  it("13.2 Health Engine: validates start column only when startAvailable=true and finishAvailable=false", () => {
    const baseCtx = createMockContext();
    // act1 is completed, act2 is in_progress. Both have actual_start, but actual_finish is null.
    const activitiesWithStartOnly = baseCtx.activities.map((a) => {
      if (a.source_id === "act1") {
        return { ...a, status: "completed" as const, actual_start: "2026-01-01T08:00:00.000Z", actual_finish: null };
      }
      if (a.source_id === "act2") {
        return { ...a, status: "in_progress" as const, actual_start: "2026-03-02T08:00:00.000Z", actual_finish: null };
      }
      return { ...a, actual_start: null, actual_finish: null, status: "not_started" as const };
    });

    const ctx: LoadedAnalyticsContext = {
      ...baseCtx,
      hasActualDateColumns: true,
      actualDateColumns: { startAvailable: true, finishAvailable: false },
      activities: activitiesWithStartOnly,
      activitiesById: new Map(activitiesWithStartOnly.map((a) => [a.source_id, a])),
      activitiesByCode: new Map(activitiesWithStartOnly.map((a) => [a.code || a.source_id, a])),
    };

    const health = computeScheduleHealth(ctx);
    const actualQuality = health.indicators.find((i) => i.id === "actual_dates_quality");
    expect(actualQuality).toBeDefined();
    // Since start dates are valid and finish column is unavailable, it does NOT flag missing actual_finish as defect!
    expect(actualQuality?.defect_count).toBe(0);
    expect(actualQuality?.passed).toBe(true);
    expect(actualQuality?.severity).toBe("pass");
    expect(actualQuality?.score).toBe(100);
  });

  it("13.2 Health Engine: validates finish column only when finishAvailable=true and startAvailable=false", () => {
    const baseCtx = createMockContext();
    // act1 is completed with actual_finish, but actual_start is null.
    const activitiesWithFinishOnly = baseCtx.activities.map((a) => {
      if (a.source_id === "act1") {
        return { ...a, status: "completed" as const, actual_start: null, actual_finish: "2026-03-01T17:00:00.000Z" };
      }
      return { ...a, actual_start: null, actual_finish: null, status: "not_started" as const };
    });

    const ctx: LoadedAnalyticsContext = {
      ...baseCtx,
      hasActualDateColumns: true,
      actualDateColumns: { startAvailable: false, finishAvailable: true },
      activities: activitiesWithFinishOnly,
      activitiesById: new Map(activitiesWithFinishOnly.map((a) => [a.source_id, a])),
      activitiesByCode: new Map(activitiesWithFinishOnly.map((a) => [a.code || a.source_id, a])),
    };

    const health = computeScheduleHealth(ctx);
    const actualQuality = health.indicators.find((i) => i.id === "actual_dates_quality");
    expect(actualQuality).toBeDefined();
    // Since finish date is valid and start column is unavailable, it does NOT flag missing actual_start as defect!
    expect(actualQuality?.defect_count).toBe(0);
    expect(actualQuality?.passed).toBe(true);
    expect(actualQuality?.severity).toBe("pass");
  });

  it("13.2 Health Engine: flags defect when columns are present but actual values are blank for completed tasks", () => {
    const baseCtx = createMockContext();
    // act1 is completed, but actual_finish is null (blank) while finish column is available
    const blankValueActivities = baseCtx.activities.map((a) => {
      if (a.source_id === "act1") {
        return { ...a, status: "completed" as const, actual_start: "2026-01-01T08:00:00.000Z", actual_finish: null };
      }
      return a;
    });

    const ctx: LoadedAnalyticsContext = {
      ...baseCtx,
      hasActualDateColumns: true,
      actualDateColumns: { startAvailable: true, finishAvailable: true },
      activities: blankValueActivities,
      activitiesById: new Map(blankValueActivities.map((a) => [a.source_id, a])),
      activitiesByCode: new Map(blankValueActivities.map((a) => [a.code || a.source_id, a])),
    };

    const health = computeScheduleHealth(ctx);
    const actualQuality = health.indicators.find((i) => i.id === "actual_dates_quality");
    expect(actualQuality).toBeDefined();
    expect(actualQuality?.passed).toBe(false);
    expect(actualQuality?.severity).toBe("warning");
    expect(actualQuality?.defect_count).toBeGreaterThan(0);
    expect(actualQuality?.violating_activity_ids).toContain("act1");
  });

  it("13.2 Health Engine: actual_dates_quality flags critical severity on future actual dates", () => {
    const baseCtx = createMockContext();
    // In baseCtx data_date is 2026-06-01. Set actual_start of an activity to 2026-07-01 (future)
    const futureActivities = baseCtx.activities.map((a) =>
      a.source_id === "act2"
        ? { ...a, actual_start: "2026-07-01T08:00:00.000Z" }
        : a
    );
    const ctx: LoadedAnalyticsContext = {
      ...baseCtx,
      hasActualDateColumns: true,
      actualDateColumns: { startAvailable: true, finishAvailable: true },
      activities: futureActivities,
      activitiesById: new Map(futureActivities.map((a) => [a.source_id, a])),
      activitiesByCode: new Map(futureActivities.map((a) => [a.code || a.source_id, a])),
    };

    const health = computeScheduleHealth(ctx);
    const actualQuality = health.indicators.find((i) => i.id === "actual_dates_quality");
    expect(actualQuality).toBeDefined();
    expect(actualQuality?.passed).toBe(false);
    expect(actualQuality?.severity).toBe("critical");
    expect(actualQuality?.violating_activity_ids).toContain("act2");
  });

  it("13.3 Critical & Near-Critical Risk: computes float buckets and ranks bottlenecks", () => {
    const ctx = createMockContext();
    const risk = computeCriticalRisk(ctx);

    expect(risk.total_activities).toBe(4);
    expect(risk.critical_activities_count).toBe(3); // act1, act3, act4
    expect(risk.near_critical_count).toBe(1); // act2 (40h float)
    expect(risk.float_buckets.length).toBe(5);

    // Verify top critical bottlenecks rank by downstream impacted count
    expect(risk.highest_impact_critical_activities.length).toBeGreaterThan(0);
    expect(risk.highest_impact_critical_activities[0].activity_id).toBe("act1");
    expect(risk.highest_impact_critical_activities[0].downstream_impact_count).toBe(3);
  });

  it("13.4 Progress Analytics: computes duration-weighted progress and overdue tasks", () => {
    const ctx = createMockContext();
    const progress = computeProgressAnalytics(ctx);

    expect(progress.completed_count).toBe(1);
    expect(progress.in_progress_count).toBe(1);
    expect(progress.not_started_count).toBe(2);
    expect(progress.unweighted_average_progress_pct).toBe(37.5); // (100 + 50 + 0 + 0) / 4
    expect(progress.duration_weighted_progress_pct).toBeDefined();

    // act2 (in_progress, finish 05-15) and act3 (not_started, finish 05-25) are both before data_date 06-01 -> 2 overdue!
    expect(progress.overdue_activities_count).toBe(2);
    expect(progress.overdue_activities.map((a) => a.code)).toContain("A300");

    // Earned value disclaimer
    expect(progress.earned_value_available).toBe(false);
    expect(progress.earned_value_disclaimer).toContain("Earned Value");
  });

  it("13.5 Delay Attribution: distinguishes primary root cause from consequential delay", () => {
    const ctx = createMockContext();
    const delays = computeDelayAttribution(ctx);

    expect(delays.has_baseline).toBe(true);
    expect(delays.total_delayed_activities).toBeGreaterThanOrEqual(1);

    // act2 was delayed and predecessor act1 was on schedule -> primary root cause!
    const primary = delays.primary_delay_drivers.find((d) => d.code === "A200");
    expect(primary).toBeDefined();
    expect(primary?.delay_type).toBe("primary_root_cause");

    // act4 is a milestone and should be in milestone_risks
    expect(delays.milestone_risks.length).toBe(1);
    expect(delays.milestone_risks[0].code).toBe("M100");
    expect(delays.milestone_risks[0].slippage_days).toBe(10);
  });

  it("13.5 Forecast: calculates completion provenance, velocity ratio, and run-rate date", () => {
    const ctx = createMockContext();
    const forecast = computeCompletionForecast(ctx);

    expect(forecast.baseline_completion_date).toBe("2026-12-21T17:00:00.000Z");
    expect(forecast.current_projected_completion_date).toBe("2026-12-31T17:00:00.000Z");
    expect(forecast.completion_variance_days).toBe(10);
    expect(forecast.project_completion_source).toBe("project_header");
    expect(forecast.confidence_rating).toBe("high");
  });

  it("13.5 Forecast: caps confidence at low when circular dependencies exist in network", () => {
    const baseCtx = createMockContext();
    // Simulate cyclic network where cpmResult.ok is false, and project header finish is null
    // (so completionSource falls back to latest_activity_finish)
    const cyclicCtx: LoadedAnalyticsContext = {
      ...baseCtx,
      schedule: baseCtx.schedule
        ? {
            ...baseCtx.schedule,
            planned_finish: null,
          }
        : null,
      baseline: baseCtx.baseline
        ? {
            ...baseCtx.baseline,
            planned_finish: null,
            latest_activity_finish: "2026-12-21T17:00:00.000Z",
          }
        : null,
      cpmResult: {
        ok: false,
        issues: [{ code: "circular_dependency", message: "Cycle detected", entity: null }],
        excluded: [],
        projectFinish: null,
        activities: [],
      },
      latestActivityFinish: "2026-12-31T17:00:00.000Z",
    };

    const forecast = computeCompletionForecast(cyclicCtx);
    expect(forecast.project_completion_source).toBe("latest_activity_finish");
    expect(forecast.confidence_rating).toBe("low");
    expect(forecast.confidence_explanation).toContain("circular dependencies");
  });

  it("13.5 Forecast: assigns medium confidence when acyclic network falls back to latest_activity_finish", () => {
    const baseCtx = createMockContext();
    // Acyclic network with latest_activity_finish fallback (header finish is null)
    const fallbackCtx: LoadedAnalyticsContext = {
      ...baseCtx,
      schedule: baseCtx.schedule
        ? {
            ...baseCtx.schedule,
            planned_finish: null,
          }
        : null,
      baseline: baseCtx.baseline
        ? {
            ...baseCtx.baseline,
            planned_finish: null,
            latest_activity_finish: "2026-12-21T17:00:00.000Z",
          }
        : null,
      cpmResult: {
        ok: true,
        issues: [],
        excluded: [],
        projectFinish: null,
        activities: [],
      },
      latestActivityFinish: "2026-12-31T17:00:00.000Z",
    };

    const forecast = computeCompletionForecast(fallbackCtx);
    expect(forecast.project_completion_source).toBe("latest_activity_finish");
    expect(forecast.confidence_rating).toBe("medium");
  });

  it("13.6 AI Insights: generates grounded narrative and recommendations with disclaimer", async () => {
    const ctx = createMockContext();
    const health = computeScheduleHealth(ctx);
    const risk = computeCriticalRisk(ctx);
    const progress = computeProgressAnalytics(ctx);
    const delays = computeDelayAttribution(ctx);
    const forecast = computeCompletionForecast(ctx);

    const dashboard = {
      project_id: ctx.project.id,
      project_name: ctx.project.name,
      upload_id: ctx.upload.id,
      filename: ctx.upload.filename,
      upload_date: ctx.upload.created_at,
      data_date: ctx.schedule?.data_date ?? null,
      baseline_id: ctx.baseline?.id ?? null,
      baseline_name: ctx.baseline?.name ?? null,
      data_quality: ctx.dataQuality,
      health,
      risk,
      progress,
      delays,
      forecast,
    };

    const insights = await generateAIInsights(dashboard);

    expect(insights.source).toBeDefined();
    expect(insights.executive_briefing.length).toBeGreaterThan(20);
    expect(insights.recommended_actions.length).toBeGreaterThan(0);
    expect(insights.disclaimer).toContain("Authoritative dates");
  });
});

dbSuite("Advanced Schedule Analytics API Routes (Integration)", () => {
  let tokenA = "";
  let userIdA = "";
  let companyIdA = "";
  let projectIdA = "";
  let uploadIdA = "";

  let tokenB = "";
  let companyIdB = "";
  let projectIdB = "";

  beforeAll(async () => {
    // Setup Company A
    const emailA = `analytics-a-${Date.now()}@test.dev`;
    const regA = await request(app).post("/api/auth/register").send({ email: emailA, password });
    userIdA = regA.body.id;
    tokenA = bearer(userIdA);
    const compA = await request(app).post("/api/companies").set(auth(tokenA)).send({ name: "Analytics Co A" });
    companyIdA = compA.body.id;
    const projA = await request(app).post("/api/projects").set(auth(tokenA)).send({ name: "Analytics Project Alpha" });
    projectIdA = projA.body.id;

    // Setup Company B (for multi-tenant isolation)
    const emailB = `analytics-b-${Date.now()}@test.dev`;
    const regB = await request(app).post("/api/auth/register").send({ email: emailB, password });
    tokenB = bearer(regB.body.id);
    const compB = await request(app).post("/api/companies").set(auth(tokenB)).send({ name: "Analytics Co B" });
    companyIdB = compB.body.id;
    const projB = await request(app).post("/api/projects").set(auth(tokenB)).send({ name: "Analytics Project Beta" });
    projectIdB = projB.body.id;

    // Insert synthetic parsed upload for Project Alpha
    const upRes = await pool.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'analytics_test.xer', 2048, 'xer', 'mock_key', 'parsed')
       RETURNING id`,
      [projectIdA],
    );
    uploadIdA = upRes.rows[0].id;

    await pool.query(
      `INSERT INTO schedules (upload_id, source, schema_version, parser_version, project_id, project_name, data_date, planned_start, planned_finish)
       VALUES ($1, 'xer', 1, '1.0', $2, 'Analytics Alpha', '2026-06-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z')`,
      [uploadIdA, projectIdA],
    );

    // Insert sample activities
    const act1Res = await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, planned_start, planned_finish, duration_hours, source_is_critical, source_total_float_hours, status, pct_value)
       VALUES ($1, 'ACT-01', 'ACT-01', 'Task 1', '2026-01-01T08:00:00.000Z', '2026-02-01T17:00:00.000Z', 160, true, 0, 'completed', 100)
       RETURNING source_id`,
      [uploadIdA],
    );
    const act2Res = await pool.query(
      `INSERT INTO activities (upload_id, source_id, code, name, planned_start, planned_finish, duration_hours, source_is_critical, source_total_float_hours, status, pct_value)
       VALUES ($1, 'ACT-02', 'ACT-02', 'Task 2', '2026-02-02T08:00:00.000Z', '2026-04-01T17:00:00.000Z', 320, false, 40, 'in_progress', 50)
       RETURNING source_id`,
      [uploadIdA],
    );

    // Insert relationship
    await pool.query(
      `INSERT INTO relationships (upload_id, source_id, predecessor_id, successor_id, type, lag_value)
       VALUES ($1, 'REL-01', $2, $3, 'FS', 0)`,
      [uploadIdA, act1Res.rows[0].source_id, act2Res.rows[0].source_id],
    );
  });

  afterAll(async () => {
    if (uploadIdA) {
      await pool.query(`DELETE FROM relationships WHERE upload_id=$1`, [uploadIdA]);
      await pool.query(`DELETE FROM activities WHERE upload_id=$1`, [uploadIdA]);
      await pool.query(`DELETE FROM schedules WHERE upload_id=$1`, [uploadIdA]);
      await pool.query(`DELETE FROM uploads WHERE id=$1`, [uploadIdA]);
    }
    if (projectIdA) await pool.query(`DELETE FROM projects WHERE id=$1`, [projectIdA]);
    if (projectIdB) await pool.query(`DELETE FROM projects WHERE id=$1`, [projectIdB]);
    if (companyIdA) await pool.query(`DELETE FROM companies WHERE id=$1`, [companyIdA]);
    if (companyIdB) await pool.query(`DELETE FROM companies WHERE id=$1`, [companyIdB]);
  });

  it("GET /api/projects/:id/dashboard returns consolidated executive payload", async () => {
    const res = await request(app)
      .get(`/api/projects/${projectIdA}/dashboard?include_ai=true`)
      .set(auth(tokenA))
      .set("X-Company-Id", companyIdA);

    expect(res.status).toBe(200);
    expect(res.body.project_id).toBe(projectIdA);
    expect(res.body.upload_id).toBe(uploadIdA);
    expect(res.body.health).toBeDefined();
    expect(res.body.health.overall_score).toBeGreaterThan(0);
    expect(res.body.risk).toBeDefined();
    expect(res.body.progress).toBeDefined();
    expect(res.body.delays).toBeDefined();
    expect(res.body.forecast).toBeDefined();
    expect(res.body.ai_insights).toBeDefined();
  });

  it("GET /api/projects/:id/analytics/health returns health indicator details", async () => {
    const res = await request(app)
      .get(`/api/projects/${projectIdA}/analytics/health`)
      .set(auth(tokenA))
      .set("X-Company-Id", companyIdA);

    expect(res.status).toBe(200);
    expect(res.body.health.indicators.length).toBe(10);
  });

  it("Tenant isolation: Company B cannot access Company A's analytics (returns 404)", async () => {
    const res = await request(app)
      .get(`/api/projects/${projectIdA}/dashboard`)
      .set(auth(tokenB))
      .set("X-Company-Id", companyIdB);

    expect(res.status).toBe(404);
  });
});
