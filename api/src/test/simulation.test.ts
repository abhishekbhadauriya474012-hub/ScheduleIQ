import { describe, expect, it } from "vitest";
import { runScheduleSimulation } from "../lib/simulation/simulationEngine";
import { LoadedAnalyticsContext, LoadedAnalyticsActivity } from "../lib/analytics/loader";

describe("Module 14.3 — What-If Schedule Simulation Engine", () => {
  function createMockContext(): LoadedAnalyticsContext {
    const act1: LoadedAnalyticsActivity = {
      source_id: "act1",
      code: "A100",
      name: "Engineering & Procurement",
      type: "task",
      status: "completed",
      planned_start: "2026-01-01T08:00:00.000Z",
      planned_finish: "2026-03-31T17:00:00.000Z",
      actual_start: "2026-01-01T08:00:00.000Z",
      actual_finish: "2026-03-31T17:00:00.000Z",
      duration_hours: 400,
      pct_value: 100,
      pct_type: "duration",
      remaining_duration_hours: 0,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 0,
      source_is_critical: true,
      early_start_hours: 0,
      early_finish_hours: 400,
      late_start_hours: 0,
      late_finish_hours: 400,
      total_float_hours: 0,
      free_float_hours: 0,
      is_critical: true,
      predecessors: [],
      successors: [{ activity_id: "act2", type: "FS", lag_value: 0 }],
    };

    const act2: LoadedAnalyticsActivity = {
      source_id: "act2",
      code: "A200",
      name: "Site Construction",
      type: "task",
      status: "in_progress",
      planned_start: "2026-04-01T08:00:00.000Z",
      planned_finish: "2026-08-31T17:00:00.000Z",
      actual_start: "2026-04-01T08:00:00.000Z",
      actual_finish: null,
      duration_hours: 800,
      pct_value: 50,
      pct_type: "duration",
      remaining_duration_hours: 400,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 0,
      source_is_critical: true,
      early_start_hours: 400,
      early_finish_hours: 1200,
      late_start_hours: 400,
      late_finish_hours: 1200,
      total_float_hours: 0,
      free_float_hours: 0,
      is_critical: true,
      predecessors: [{ activity_id: "act1", type: "FS", lag_value: 0 }],
      successors: [{ activity_id: "act3", type: "FS", lag_value: 0 }],
    };

    const act3: LoadedAnalyticsActivity = {
      source_id: "act3",
      code: "A300",
      name: "Commissioning & Handover",
      type: "task",
      status: "not_started",
      planned_start: "2026-09-01T08:00:00.000Z",
      planned_finish: "2026-10-31T17:00:00.000Z",
      actual_start: null,
      actual_finish: null,
      duration_hours: 320,
      pct_value: 0,
      pct_type: "duration",
      remaining_duration_hours: 320,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 0,
      source_is_critical: true,
      early_start_hours: 1200,
      early_finish_hours: 1520,
      late_start_hours: 1200,
      late_finish_hours: 1520,
      total_float_hours: 0,
      free_float_hours: 0,
      is_critical: true,
      predecessors: [{ activity_id: "act2", type: "FS", lag_value: 0 }],
      successors: [],
    };

    const activities = [act1, act2, act3];
    const activitiesById = new Map<string, LoadedAnalyticsActivity>();
    const activitiesByCode = new Map<string, LoadedAnalyticsActivity>();
    for (const a of activities) {
      activitiesById.set(a.source_id, a);
      if (a.code) activitiesByCode.set(a.code, a);
    }

    return {
      project: { id: "p1", company_id: "c1", name: "Plant Exp" },
      upload: { id: "u1", filename: "Plant.xer", status: "parsed", created_at: "2026-04-01T00:00:00.000Z" },
      schedule: {
        project_name: "Plant Exp",
        data_date: "2026-04-01T00:00:00.000Z",
        planned_start: "2026-01-01T08:00:00.000Z",
        planned_finish: "2026-10-31T17:00:00.000Z",
      },
      dataQuality: {
        total_activities: 3,
        total_relationships: 2,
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
      activities,
      activitiesById,
      activitiesByCode,
      relationships: [
        { source_id: "r1", predecessor_id: "act1", successor_id: "act2", type: "FS", lag_value: 0, lag_unit: "hour" },
        { source_id: "r2", predecessor_id: "act2", successor_id: "act3", type: "FS", lag_value: 0, lag_unit: "hour" },
      ],
      cpmResult: {
        ok: true,
        issues: [],
        excluded: [],
        projectFinish: 1520,
        activities: [],
      },
      criticalitySource: "cpm_calculated",
      criticalitySourceNote: "Deterministic CPM float calculation.",
      latestActivityFinish: "2026-10-31T17:00:00.000Z",
      baseline: null,
    };
  }

  it("calculates accelerated finish and variance when crashing a critical activity", () => {
    const ctx = createMockContext();
    // Crash act2 duration from 800 to 600 hours (-200h)
    const result = runScheduleSimulation(ctx, {
      activity_overrides: [{ activity_id: "act2", duration_hours: 600 }],
    });

    expect(result.ok).toBe(true);
    expect(result.base_project_finish_hours).toBe(1520);
    expect(result.simulated_project_finish_hours).toBe(1320);
    expect(result.variance_hours).toBe(-200);
    expect(result.variance_days).toBe(-25); // -200 / 8

    const act2Comp = result.activity_comparisons.find((c) => c.activity_id === "act2");
    expect(act2Comp?.duration_delta_hours).toBe(-200);
    expect(act2Comp?.finish_delta_hours).toBe(-200);

    const act3Comp = result.activity_comparisons.find((c) => c.activity_id === "act3");
    expect(act3Comp?.finish_delta_hours).toBe(-200); // downstream pull
  });

  it("calculates project slip when delaying an activity", () => {
    const ctx = createMockContext();
    // Delay act2 by +25% (+200h)
    const result = runScheduleSimulation(ctx, {
      activity_overrides: [{ activity_id: "act2", duration_delta_pct: 25 }],
    });

    expect(result.ok).toBe(true);
    expect(result.variance_hours).toBe(200);
    expect(result.variance_days).toBe(25);
    expect(result.impact_summary.max_delayed_activity?.code).toBe("A200");
  });

  it("supports fast-tracking via relationship conversion to SS with lag", () => {
    const ctx = createMockContext();
    // Convert act2 -> act3 from FS (0 lag) to SS (100 lag)
    const result = runScheduleSimulation(ctx, {
      relationship_overrides: [
        {
          action: "modify",
          predecessor_id: "act2",
          successor_id: "act3",
          type: "SS",
          lag_hours: 100,
        },
      ],
    });

    expect(result.ok).toBe(true);
    // Under SS lag 100, act3 can start at act2_ES (400) + 100 = 500, finishing at 500 + 320 = 820.
    // Project finish is max(act2 EF 1200, act3 EF 820) = 1200.
    // Base was 1520, so finish accelerates to 1200!
    expect(result.simulated_project_finish_hours).toBe(1200);
    expect(result.variance_hours).toBe(-320);
  });

  it("detects circular dependencies introduced by user overrides gracefully", () => {
    const ctx = createMockContext();
    // Introduce cycle: act3 -> act1
    const result = runScheduleSimulation(ctx, {
      relationship_overrides: [
        {
          action: "add",
          predecessor_id: "act3",
          successor_id: "act1",
          type: "FS",
        },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.feasibility_assessment.level).toBe("unrealistic");
    expect(result.feasibility_assessment.feasibility_score).toBe(0);
  });

  it("flags aggressive duration reductions with feasibility warnings", () => {
    const ctx = createMockContext();
    // Crash act2 by 50% (800h -> 400h)
    const result = runScheduleSimulation(ctx, {
      activity_overrides: [{ activity_id: "act2", duration_delta_pct: -50 }],
    });

    expect(result.ok).toBe(true);
    expect(result.feasibility_assessment.warnings.some((w) => w.includes("aggressive duration reductions"))).toBe(true);
    expect(result.feasibility_assessment.feasibility_score).toBeLessThan(80);
  });
});
