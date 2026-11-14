import { describe, expect, it } from "vitest";
import { computeSCurve } from "../lib/analytics/scurveEngine";
import { LoadedAnalyticsContext, LoadedAnalyticsActivity } from "../lib/analytics/loader";

describe("Module 14.2 — Multi-Period S-Curves Engine", () => {
  function createMockContext(overrides?: Partial<LoadedAnalyticsContext>): LoadedAnalyticsContext {
    const act1: LoadedAnalyticsActivity = {
      source_id: "act1",
      code: "A100",
      name: "Engineering",
      type: "task",
      status: "completed",
      planned_start: "2026-01-01T08:00:00.000Z",
      planned_finish: "2026-03-31T17:00:00.000Z",
      actual_start: "2026-01-01T08:00:00.000Z",
      actual_finish: "2026-03-31T17:00:00.000Z",
      duration_hours: 480,
      pct_value: 100,
      pct_type: "duration",
      remaining_duration_hours: 0,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 0,
      source_is_critical: true,
      early_start_hours: 0,
      early_finish_hours: 480,
      late_start_hours: 0,
      late_finish_hours: 480,
      total_float_hours: 0,
      free_float_hours: 0,
      is_critical: true,
      predecessors: [],
      successors: [{ activity_id: "act2", type: "FS", lag_value: 0 }],
    };

    const act2: LoadedAnalyticsActivity = {
      source_id: "act2",
      code: "A200",
      name: "Construction",
      type: "task",
      status: "in_progress",
      planned_start: "2026-04-01T08:00:00.000Z",
      planned_finish: "2026-09-30T17:00:00.000Z",
      actual_start: "2026-04-01T08:00:00.000Z",
      actual_finish: null,
      duration_hours: 960,
      pct_value: 50,
      pct_type: "duration",
      remaining_duration_hours: 480,
      constraint_type_raw: null,
      constraint_date: null,
      source_total_float_hours: 0,
      source_is_critical: true,
      early_start_hours: 480,
      early_finish_hours: 1440,
      late_start_hours: 480,
      late_finish_hours: 1440,
      total_float_hours: 0,
      free_float_hours: 0,
      is_critical: true,
      predecessors: [{ activity_id: "act1", type: "FS", lag_value: 0 }],
      successors: [],
    };

    const activities = [act1, act2];
    const activitiesById = new Map<string, LoadedAnalyticsActivity>();
    const activitiesByCode = new Map<string, LoadedAnalyticsActivity>();
    for (const a of activities) {
      activitiesById.set(a.source_id, a);
      if (a.code) activitiesByCode.set(a.code, a);
    }

    return {
      project: { id: "proj-1", company_id: "comp-1", name: "Alpha Plant" },
      upload: {
        id: "upl-1",
        filename: "Alpha.xer",
        status: "parsed",
        created_at: "2026-06-30T12:00:00.000Z",
      },
      schedule: {
        project_name: "Alpha Plant",
        data_date: "2026-06-30T00:00:00.000Z",
        planned_start: "2026-01-01T08:00:00.000Z",
        planned_finish: "2026-09-30T17:00:00.000Z",
      },
      dataQuality: {
        total_activities: 2,
        total_relationships: 1,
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
        {
          source_id: "r1",
          predecessor_id: "act1",
          successor_id: "act2",
          type: "FS",
          lag_value: 0,
          lag_unit: "hour",
        },
      ],
      cpmResult: {
        ok: true,
        issues: [],
        excluded: [],
        projectFinish: 1440,
        activities: [],
      },
      criticalitySource: "cpm_calculated",
      criticalitySourceNote: "Deterministic CPM float calculation.",
      latestActivityFinish: "2026-09-30T17:00:00.000Z",
      baseline: null,
      ...overrides,
    };
  }

  it("calculates monotonic planned early progress bounded between 0% and 100%", () => {
    const ctx = createMockContext();
    const result = computeSCurve(ctx, { granularity: "week" });

    expect(result.points.length).toBeGreaterThan(10);
    expect(result.points[0].planned_early_pct).toBe(0);
    expect(result.points[result.points.length - 1].planned_early_pct).toBe(100);

    for (let i = 1; i < result.points.length; i++) {
      const prev = result.points[i - 1].planned_early_pct;
      const curr = result.points[i].planned_early_pct;
      expect(curr).toBeGreaterThanOrEqual(prev);
      expect(curr).toBeGreaterThanOrEqual(0);
      expect(curr).toBeLessThanOrEqual(100);
    }
  });

  it("anchors actual progress up to data_date and nullifies after", () => {
    const ctx = createMockContext();
    const result = computeSCurve(ctx, { granularity: "week" });

    const dataDateMs = new Date("2026-06-30T00:00:00.000Z").getTime();

    for (const pt of result.points) {
      if (pt.timestamp_ms <= dataDateMs) {
        expect(pt.actual_pct).not.toBeNull();
        expect(pt.actual_pct).toBeGreaterThanOrEqual(0);
        expect(pt.actual_pct).toBeLessThanOrEqual(100);
      } else {
        expect(pt.actual_pct).toBeNull();
      }
    }
  });

  it("projects forecast curve starting from data_date", () => {
    const ctx = createMockContext();
    const result = computeSCurve(ctx, { granularity: "week" });

    const dataDateMs = new Date("2026-06-30T00:00:00.000Z").getTime();

    for (const pt of result.points) {
      if (pt.timestamp_ms < dataDateMs) {
        expect(pt.forecast_pct).toBeNull();
      } else {
        expect(pt.forecast_pct).not.toBeNull();
        expect(pt.forecast_pct).toBeGreaterThanOrEqual(result.current_actual_progress_pct);
        expect(pt.forecast_pct).toBeLessThanOrEqual(100);
      }
    }

    const lastPoint = result.points[result.points.length - 1];
    expect(lastPoint.forecast_pct).toBe(100);
  });

  it("supports monthly granularity generating fewer points than weekly", () => {
    const ctx = createMockContext();
    const weekly = computeSCurve(ctx, { granularity: "week" });
    const monthly = computeSCurve(ctx, { granularity: "month" });

    expect(monthly.points.length).toBeLessThan(weekly.points.length);
    expect(monthly.granularity).toBe("month");
    expect(weekly.granularity).toBe("week");
  });

  it("handles CPM cycles gracefully without late dates", () => {
    const ctx = createMockContext({
      cpmResult: {
        ok: false,
        issues: [{ code: "CYCLE", message: "Cycle detected", entity: null }],
        excluded: [],
        projectFinish: null,
        activities: null,
      },
    });

    const result = computeSCurve(ctx, { granularity: "week" });
    expect(result.provenance.has_late_dates).toBe(false);
    for (const pt of result.points) {
      expect(pt.planned_late_pct).toBeNull();
      expect(pt.planned_early_pct).toBeGreaterThanOrEqual(0);
    }
  });

  it("includes baseline curve when baseline is present", () => {
    const baseActMap = new Map();
    baseActMap.set("act1", {
      code: "A100",
      name: "Engineering",
      planned_start: "2026-01-01T08:00:00.000Z",
      planned_finish: "2026-03-15T17:00:00.000Z",
      duration_hours: 400,
    });
    baseActMap.set("act2", {
      code: "A200",
      name: "Construction",
      planned_start: "2026-03-16T08:00:00.000Z",
      planned_finish: "2026-08-30T17:00:00.000Z",
      duration_hours: 800,
    });

    const ctx = createMockContext({
      baseline: {
        id: "base-1",
        name: "Initial Baseline",
        created_at: "2026-01-01T00:00:00.000Z",
        data_date: null,
        planned_finish: "2026-08-30T17:00:00.000Z",
        latest_activity_finish: "2026-08-30T17:00:00.000Z",
        cpm_project_finish_hours: 1200,
        activities: baseActMap,
      },
    });

    const result = computeSCurve(ctx, { granularity: "week" });
    expect(result.provenance.has_baseline).toBe(true);

    for (const pt of result.points) {
      expect(pt.baseline_pct).not.toBeNull();
      expect(pt.baseline_pct).toBeGreaterThanOrEqual(0);
      expect(pt.baseline_pct).toBeLessThanOrEqual(100);
    }

    const last = result.points[result.points.length - 1];
    expect(last.baseline_pct).toBe(100);
  });
});
