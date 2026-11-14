import React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ScheduleActivity, ScheduleRelationship } from "../api";
import { ActivitiesTable } from "./ActivitiesTable";
import { GanttChart } from "./GanttChart";
import { ActivityDetailDrawer } from "./ActivityDetailDrawer";

const sampleActivities: ScheduleActivity[] = [
  {
    id: "act-1",
    code: "A100",
    name: "Foundation Pours",
    wbs_id: "wbs-1",
    calendar_id: null,
    type: "task",
    status: "completed",
    planned_start: "2026-02-01T08:00:00",
    planned_finish: "2026-02-05T17:00:00",
    actual_start: "2026-02-01T08:00:00",
    actual_finish: "2026-02-05T17:00:00",
    duration_hours: 40,
    pct_value: 100,
    pct_type: "physical",
    remaining_duration_hours: 0,
    constraint_type_raw: null,
    constraint_date: null,
    early_start_hours: 0,
    early_finish_hours: 40,
    late_start_hours: 0,
    late_finish_hours: 40,
    total_float_hours: 0,
    free_float_hours: 0,
    is_critical: true,
    predecessors: [],
    successors: [
      {
        relationship_id: "rel-1",
        activity_id: "act-2",
        code: "A200",
        name: "Steel Framing",
        type: "FS",
        lag_value: 0,
        lag_unit: "hour",
      },
    ],
  },
  {
    id: "act-2",
    code: "A200",
    name: "Steel Framing",
    wbs_id: "wbs-1",
    calendar_id: null,
    type: "task",
    status: "in_progress",
    planned_start: "2026-02-06T08:00:00",
    planned_finish: "2026-02-20T17:00:00",
    actual_start: "2026-02-06T08:00:00",
    actual_finish: null,
    duration_hours: 80,
    pct_value: 35,
    pct_type: "physical",
    remaining_duration_hours: 52,
    constraint_type_raw: null,
    constraint_date: null,
    early_start_hours: 40,
    early_finish_hours: 120,
    late_start_hours: 40,
    late_finish_hours: 120,
    total_float_hours: 0,
    free_float_hours: 0,
    is_critical: true,
    predecessors: [
      {
        relationship_id: "rel-1",
        activity_id: "act-1",
        code: "A100",
        name: "Foundation Pours",
        type: "FS",
        lag_value: 0,
        lag_unit: "hour",
      },
    ],
    successors: [],
  },
  {
    id: "act-3",
    code: "A300",
    name: "Landscape Buffer",
    wbs_id: "wbs-2",
    calendar_id: null,
    type: "task",
    status: "not_started",
    planned_start: "2026-02-10T08:00:00",
    planned_finish: "2026-02-12T17:00:00",
    actual_start: null,
    actual_finish: null,
    duration_hours: 16,
    pct_value: 0,
    pct_type: "duration",
    remaining_duration_hours: 16,
    constraint_type_raw: null,
    constraint_date: null,
    early_start_hours: 40,
    early_finish_hours: 56,
    late_start_hours: 104,
    late_finish_hours: 120,
    total_float_hours: 64,
    free_float_hours: 64,
    is_critical: false,
    predecessors: [],
    successors: [],
  },
];

const sampleRelationships: ScheduleRelationship[] = [
  {
    id: "rel-1",
    predecessor_id: "act-1",
    successor_id: "act-2",
    type: "FS",
    lag_value: 0,
    lag_unit: "hour",
  },
];

describe("ActivitiesTable", () => {
  it("renders activities with code, name, dates, durations, and float", () => {
    const html = renderToStaticMarkup(
      <ActivitiesTable
        activities={sampleActivities}
        selectedActivityId="act-1"
        onSelectActivity={() => {}}
      />,
    );

    // Activity codes and names
    expect(html).toContain("A100");
    expect(html).toContain("Foundation Pours");
    expect(html).toContain("A200");
    expect(html).toContain("Steel Framing");
    expect(html).toContain("A300");
    expect(html).toContain("Landscape Buffer");

    // Critical indicators
    expect(html).toContain("CRITICAL");
    expect(html).toContain("row-selected");

    // Total Float & Duration
    expect(html).toContain("5d (40h)");
    expect(html).toContain("10d (80h)");
    expect(html).toContain("2d (16h)");
    expect(html).toContain("64h");

    // Predecessors and successors counts
    expect(html).toContain("1 succ");
    expect(html).toContain("1 pred");
  });
});

describe("GanttChart", () => {
  it("renders timeline canvas, activity bars, and critical highlights", () => {
    const html = renderToStaticMarkup(
      <GanttChart
        activities={sampleActivities}
        relationships={sampleRelationships}
        scheduleStart="2026-02-01T08:00:00"
        scheduleFinish="2026-02-28T17:00:00"
        dataDate="2026-02-15T08:00:00"
        selectedActivityId="act-1"
        onSelectActivity={() => {}}
      />,
    );

    // Gantt container & controls
    expect(html).toContain('data-testid="gantt-chart"');
    expect(html).toContain("Zoom:");
    expect(html).toContain("Show Dependencies");
    expect(html).toContain("Critical Only");

    // Activity bars & styling
    expect(html).toContain("bar-critical");
    expect(html).toContain("bar-normal");
    expect(html).toContain("bar-selected");

    // Data-date line
    expect(html).toContain("Data Date: 2026-02-15");
    expect(html).toContain("data-date-line");

    // Dependency lines
    expect(html).toContain("gantt-dep-line");
    expect(html).toContain("dep-line-critical");
  });
});

describe("ActivityDetailDrawer", () => {
  it("displays complete activity attributes, zero float callout, and backend CPM values", () => {
    const html = renderToStaticMarkup(
      <ActivityDetailDrawer
        activity={sampleActivities[0]}
        onClose={() => {}}
        onSelectActivity={() => {}}
      />,
    );

    // Header & code
    expect(html).toContain("Foundation Pours");
    expect(html).toContain("A100");
    expect(html).toContain("CRITICAL PATH");
    expect(html).toContain("ZERO FLOAT");

    // Critical path warning callout
    expect(html).toContain("Critical Path Activity");
    expect(html).toContain("Any delay on this activity directly increases total project duration");

    // Backend CPM
    expect(html).toContain("Backend CPM Calculations");
    expect(html).toContain("0h → 40h");
    expect(html).toContain("Total Float");
    expect(html).toContain("Free Float");

    // Successor link
    expect(html).toContain("Successors (1)");
    expect(html).toContain("Steel Framing");
    expect(html).toContain("FS");
  });
});
