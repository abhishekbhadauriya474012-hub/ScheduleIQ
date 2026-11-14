import { describe, expect, it } from "vitest";
import {
  escapeCsvCell,
  generateCsv,
  generateHealthAuditCsv,
  generateBaselineComparisonCsv,
  generateCriticalPathCsv,
} from "../lib/reporting/csvExport";
import { generateExecutiveHtmlReport } from "../lib/reporting/htmlReport";
import { LoadedAnalyticsContext, LoadedAnalyticsActivity } from "../lib/analytics/loader";

describe("Module 14.4 — Executive Reporting & RFC 4180 CSV Exports", () => {
  it("escapes CSV cells strictly adhering to RFC 4180", () => {
    expect(escapeCsvCell("Simple")).toBe("Simple");
    expect(escapeCsvCell(123)).toBe("123");
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
    // Contains comma
    expect(escapeCsvCell("Concrete, Pouring")).toBe('"Concrete, Pouring"');
    // Contains double quotes
    expect(escapeCsvCell('He said "Wait"')).toBe('"He said ""Wait"""');
    // Contains newline
    expect(escapeCsvCell("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');
  });

  function createMockContext(): LoadedAnalyticsContext {
    const act1: LoadedAnalyticsActivity = {
      source_id: "act1",
      code: "A100",
      name: "Engineering, Design & Drafting",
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
      name: 'Site Construction "Phase 1"',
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
      successors: [],
    };

    const baseMap = new Map();
    baseMap.set("act1", {
      code: "A100",
      name: "Engineering, Design & Drafting",
      planned_start: "2026-01-01T08:00:00.000Z",
      planned_finish: "2026-03-31T17:00:00.000Z",
      duration_hours: 400,
    });
    baseMap.set("act2", {
      code: "A200",
      name: 'Site Construction "Phase 1"',
      planned_start: "2026-04-01T08:00:00.000Z",
      planned_finish: "2026-08-15T17:00:00.000Z", // 16 days earlier in baseline
      duration_hours: 700,
    });

    const activities = [act1, act2];
    const activitiesById = new Map<string, LoadedAnalyticsActivity>();
    const activitiesByCode = new Map<string, LoadedAnalyticsActivity>();
    for (const a of activities) {
      activitiesById.set(a.source_id, a);
      if (a.code) activitiesByCode.set(a.code, a);
    }

    return {
      project: { id: "p1", company_id: "c1", name: "Alpha Plant & Refinery" },
      upload: { id: "u1", filename: "Alpha_Schedule.xer", status: "parsed", created_at: "2026-04-01T00:00:00.000Z" },
      schedule: {
        project_name: "Alpha Plant & Refinery",
        data_date: "2026-04-01T00:00:00.000Z",
        planned_start: "2026-01-01T08:00:00.000Z",
        planned_finish: "2026-08-31T17:00:00.000Z",
      },
      dataQuality: {
        total_activities: 2,
        total_relationships: 1,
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
        projectFinish: 1200,
        activities: [],
      },
      criticalitySource: "cpm_calculated",
      criticalitySourceNote: "Deterministic CPM float calculation.",
      latestActivityFinish: "2026-08-31T17:00:00.000Z",
      baseline: {
        id: "b1",
        name: "Approved Baseline 1",
        created_at: "2026-01-01T00:00:00.000Z",
        data_date: null,
        planned_finish: "2026-08-15T17:00:00.000Z",
        latest_activity_finish: "2026-08-15T17:00:00.000Z",
        cpm_project_finish_hours: 1100,
        activities: baseMap,
      },
    };
  }

  it("generates valid Schedule Health CSV with 10 indicators", () => {
    const ctx = createMockContext();
    const csv = generateHealthAuditCsv(ctx);
    const lines = csv.split("\r\n");

    expect(lines[0]).toBe(
      "Indicator ID,Indicator Name,Severity,Passed,Score,Defect Count,Evaluated Count,Defect Percentage,Explanation",
    );
    // 1 header + 10 indicators = 11 lines
    expect(lines.length).toBe(11);
    expect(csv).toContain("missing_logic");
    expect(csv).toContain("negative_float");
  });

  it("generates Baseline Comparison CSV with escaped fields", () => {
    const ctx = createMockContext();
    const csv = generateBaselineComparisonCsv(ctx);
    const lines = csv.split("\r\n");

    expect(lines[0]).toContain("Activity Code");
    expect(lines[0]).toContain("Finish Variance (Days)");
    // Act 2 had double quotes in name: 'Site Construction "Phase 1"'
    expect(csv).toContain('"Site Construction ""Phase 1"""');
    // Act 1 had comma in name: 'Engineering, Design & Drafting'
    expect(csv).toContain('"Engineering, Design & Drafting"');
  });

  it("generates Critical Path CSV with float and logic columns", () => {
    const ctx = createMockContext();
    const csv = generateCriticalPathCsv(ctx);
    const lines = csv.split("\r\n");

    expect(lines[0]).toContain("Is Critical");
    expect(lines[0]).toContain("Total Float (Hours)");
    expect(lines.length).toBe(3); // 1 header + 2 activities
    expect(csv).toContain("A100");
    expect(csv).toContain("A200");
  });

  it("generates printable executive summary HTML with @media print styling", () => {
    const ctx = createMockContext();
    const html = generateExecutiveHtmlReport(ctx);

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("ScheduleIQ Executive Report");
    expect(html).toContain("Alpha Plant &amp; Refinery");
    expect(html).toContain("@media print");
    expect(html).toContain("Schedule Health Indicators");
    expect(html).toContain("Critical Path &amp; Bottlenecks");
  });
});
