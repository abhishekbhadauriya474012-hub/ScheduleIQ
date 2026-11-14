import { describe, expect, it } from "vitest";
import { ScheduleActivity } from "../api";
import {
  formatDate,
  formatDateTime,
  formatDuration,
  formatFloat,
  getPixelsPerDay,
  getTimelineBounds,
  parseScheduleDate,
} from "./scheduleUtils";

describe("scheduleUtils", () => {
  it("parses schedule date strings into valid Date objects", () => {
    const d = parseScheduleDate("2026-01-05T08:00:00");
    expect(d).not.toBeNull();
    expect(d?.getFullYear()).toBe(2026);
    expect(d?.getMonth()).toBe(0); // Jan
    expect(d?.getDate()).toBe(5);

    expect(parseScheduleDate(null)).toBeNull();
    expect(parseScheduleDate(undefined)).toBeNull();
    expect(parseScheduleDate("invalid-date-string")).toBeNull();
  });

  it("formats dates and date-times cleanly", () => {
    expect(formatDate("2026-06-15T14:30:00.000Z")).toBe("2026-06-15");
    expect(formatDate(null)).toBe("-");
    expect(formatDate(undefined)).toBe("-");

    expect(formatDateTime("2026-06-15T14:30:00.000Z")).toBe("2026-06-15 14:30");
    expect(formatDateTime(null)).toBe("-");
  });

  it("formats durations accurately with day equivalents for 8-hour multiples", () => {
    expect(formatDuration(null)).toBe("-");
    expect(formatDuration(undefined)).toBe("-");
    expect(formatDuration(0)).toBe("0h (Milestone)");
    expect(formatDuration(16)).toBe("2d (16h)");
    expect(formatDuration(24)).toBe("3d (24h)");
    expect(formatDuration(10)).toBe("10h");
  });

  it("formats float hours cleanly", () => {
    expect(formatFloat(null)).toBe("-");
    expect(formatFloat(0)).toBe("0h");
    expect(formatFloat(64)).toBe("64h");
  });

  it("computes timeline bounds from activities and schedule metadata", () => {
    const sampleActivities: ScheduleActivity[] = [
      {
        id: "1",
        code: "A1",
        name: "Start Activity",
        wbs_id: null,
        calendar_id: null,
        type: "task",
        status: "completed",
        planned_start: "2026-01-05T08:00:00",
        planned_finish: "2026-01-07T17:00:00",
        actual_start: null,
        actual_finish: null,
        duration_hours: 24,
        pct_value: 100,
        pct_type: "physical",
        remaining_duration_hours: 0,
        constraint_type_raw: null,
        constraint_date: null,
        early_start_hours: 0,
        early_finish_hours: 24,
        late_start_hours: 0,
        late_finish_hours: 24,
        total_float_hours: 0,
        free_float_hours: 0,
        is_critical: true,
        predecessors: [],
        successors: [],
      },
      {
        id: "2",
        code: "A2",
        name: "Finish Activity",
        wbs_id: null,
        calendar_id: null,
        type: "task",
        status: "not_started",
        planned_start: "2026-01-08T08:00:00",
        planned_finish: "2026-01-20T17:00:00",
        actual_start: null,
        actual_finish: null,
        duration_hours: 96,
        pct_value: 0,
        pct_type: "physical",
        remaining_duration_hours: 96,
        constraint_type_raw: null,
        constraint_date: null,
        early_start_hours: 24,
        early_finish_hours: 120,
        late_start_hours: 24,
        late_finish_hours: 120,
        total_float_hours: 0,
        free_float_hours: 0,
        is_critical: true,
        predecessors: [],
        successors: [],
      },
    ];

    const bounds = getTimelineBounds(
      sampleActivities,
      "2026-01-05T08:00:00",
      "2026-01-20T17:00:00",
      "2026-01-10T08:00:00",
    );

    expect(bounds.startDate.getTime()).toBeLessThan(new Date("2026-01-05T08:00:00").getTime());
    expect(bounds.endDate.getTime()).toBeGreaterThan(new Date("2026-01-20T17:00:00").getTime());
    expect(bounds.totalMs).toBeGreaterThan(0);
  });

  it("returns appropriate pixel densities per zoom level", () => {
    expect(getPixelsPerDay("day")).toBe(48);
    expect(getPixelsPerDay("week")).toBe(18);
    expect(getPixelsPerDay("month")).toBe(6);
  });
});
