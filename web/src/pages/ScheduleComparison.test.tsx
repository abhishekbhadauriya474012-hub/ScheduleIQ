import React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ActivityComparisonResult,
  CriticalPathComparisonResult,
  MilestoneComparisonResult,
  ProjectDelaySummary,
} from "../api";
import { ComparisonKPIs } from "../components/ComparisonKPIs";
import { ActivityComparisonTable } from "../components/ActivityComparisonTable";
import { MilestoneSlippageTable } from "../components/MilestoneSlippageTable";
import { CriticalPathComparisonPanel } from "../components/CriticalPathComparisonPanel";
import { SaveBaselineModal } from "../components/SaveBaselineModal";

const sampleSummary: ProjectDelaySummary = {
  baseline_id: "base-1",
  baseline_name: "Initial Baseline v1",
  current_upload_id: "up-2",
  current_filename: "schedule_rev2.xer",
  baseline_data_date: "2026-01-01T08:00:00Z",
  current_data_date: "2026-02-01T08:00:00Z",
  baseline_completion_date: "2026-06-30T17:00:00Z",
  current_projected_completion_date: "2026-07-15T17:00:00Z",
  overall_completion_variance_days: 15,
  overall_completion_variance_hours: 120,
  baseline_latest_activity_finish: "2026-06-30T17:00:00Z",
  current_latest_activity_finish: "2026-07-15T17:00:00Z",
  latest_activity_finish_variance_days: 15,
  latest_activity_finish_variance_hours: 120,
  project_completion_source: "project_header",
  criticality_source: "cpm_calculated",
  criticality_source_note: "Deterministic CPM calculation",
  total_activities_compared: 45,
  total_baseline_activities: 48,
  total_current_activities: 50,
  delayed_activities_count: 12,
  early_activities_count: 4,
  unchanged_activities_count: 29,
  added_activities_count: 5,
  removed_activities_count: 3,
  newly_critical_count: 3,
  no_longer_critical_count: 1,
  milestones_delayed_count: 2,
  total_milestones_compared: 6,
  critical_path_changed: true,
};

const sampleActivities: ActivityComparisonResult[] = [
  {
    activity_id: "act-1",
    code: "TASK-100",
    name: "Foundation Excavation",
    type: "task",
    status: "delayed",
    baseline_start: "2026-01-05T08:00:00Z",
    current_start: "2026-01-12T08:00:00Z",
    start_variance_days: 7,
    start_variance_hours: 56,
    baseline_finish: "2026-01-20T17:00:00Z",
    current_finish: "2026-01-29T17:00:00Z",
    finish_variance_days: 9,
    finish_variance_hours: 72,
    baseline_duration_hours: 120,
    current_duration_hours: 136,
    duration_variance_hours: 16,
    baseline_total_float_hours: 0,
    current_total_float_hours: 0,
    float_variance_hours: 0,
    baseline_is_critical: true,
    current_is_critical: true,
    criticality_change: "maintained_critical",
    baseline_pct_value: 0,
    current_pct_value: 40,
    progress_change_pct: 40,
  },
  {
    activity_id: "act-2",
    code: "TASK-200",
    name: "Structural Framing",
    type: "task",
    status: "delayed",
    baseline_start: "2026-01-21T08:00:00Z",
    current_start: "2026-01-30T08:00:00Z",
    start_variance_days: 9,
    start_variance_hours: 72,
    baseline_finish: "2026-02-28T17:00:00Z",
    current_finish: "2026-03-12T17:00:00Z",
    finish_variance_days: 12,
    finish_variance_hours: 96,
    baseline_duration_hours: 200,
    current_duration_hours: 200,
    duration_variance_hours: 0,
    baseline_total_float_hours: 80,
    current_total_float_hours: 0,
    float_variance_hours: -80,
    baseline_is_critical: false,
    current_is_critical: true,
    criticality_change: "became_critical",
    baseline_pct_value: 0,
    current_pct_value: 0,
    progress_change_pct: 0,
  },
  {
    activity_id: "act-3",
    code: "TASK-300",
    name: "Temporary Fencing",
    type: "task",
    status: "removed",
    baseline_start: "2026-01-02T08:00:00Z",
    current_start: null,
    start_variance_days: null,
    start_variance_hours: null,
    baseline_finish: "2026-01-04T17:00:00Z",
    current_finish: null,
    finish_variance_days: null,
    finish_variance_hours: null,
    baseline_duration_hours: 24,
    current_duration_hours: null,
    duration_variance_hours: null,
    baseline_total_float_hours: 40,
    current_total_float_hours: null,
    float_variance_hours: null,
    baseline_is_critical: false,
    current_is_critical: null,
    criticality_change: "removed_non_critical",
    baseline_pct_value: 0,
    current_pct_value: null,
    progress_change_pct: null,
  },
  {
    activity_id: "act-4",
    code: "TASK-400",
    name: "Architectural Cladding",
    type: "task",
    status: "added",
    baseline_start: null,
    current_start: "2026-03-15T08:00:00Z",
    start_variance_days: null,
    start_variance_hours: null,
    baseline_finish: null,
    current_finish: "2026-04-10T17:00:00Z",
    finish_variance_days: null,
    finish_variance_hours: null,
    baseline_duration_hours: null,
    current_duration_hours: 160,
    duration_variance_hours: null,
    baseline_total_float_hours: null,
    current_total_float_hours: 120,
    float_variance_hours: null,
    baseline_is_critical: null,
    current_is_critical: false,
    criticality_change: "added_non_critical",
    baseline_pct_value: null,
    current_pct_value: 0,
    progress_change_pct: null,
  },
];

const sampleMilestones: MilestoneComparisonResult[] = [
  {
    activity_id: "m-1",
    code: "MILE-01",
    name: "Site Access & Mobilization",
    baseline_date: "2026-01-05T08:00:00Z",
    current_date: "2026-01-05T08:00:00Z",
    slippage_calendar_days: 0,
    status: "on_schedule",
    is_critical: false,
  },
  {
    activity_id: "m-2",
    code: "MILE-02",
    name: "Substructure Completion",
    baseline_date: "2026-02-15T17:00:00Z",
    current_date: "2026-02-25T17:00:00Z",
    slippage_calendar_days: 10,
    status: "delayed",
    is_critical: true,
  },
];

const sampleCriticalPath: CriticalPathComparisonResult = {
  baseline_critical_activities: ["act-1"],
  current_critical_activities: ["act-1", "act-2"],
  activities_entering_critical_path: [
    { activity_id: "act-2", code: "TASK-200", name: "Structural Framing" },
  ],
  activities_leaving_critical_path: [],
  critical_path_changed: true,
  baseline_project_finish_hours: 1200,
  current_project_finish_hours: 1320,
  project_finish_variance_hours: 120,
  baseline_project_finish_date: "2026-06-30T17:00:00Z",
  current_project_finish_date: "2026-07-15T17:00:00Z",
  project_finish_variance_days: 15,
  criticality_source: "cpm_calculated",
  criticality_source_note: "Deterministic CPM calculation",
};

describe("Phase 12: Schedule Comparison Frontend Components", () => {
  it("ComparisonKPIs renders executive delay metrics and counts accurately", () => {
    const html = renderToStaticMarkup(<ComparisonKPIs summary={sampleSummary} />);

    // Overall status & variances
    expect(html).toContain("SCHEDULE DELAYED");
    expect(html).toContain("+15 days");
    expect(html).toContain("+120 hrs");
    expect(html).toContain("Initial Baseline v1");
    expect(html).toContain("schedule_rev2.xer");

    // Activity breakdown counts
    expect(html).toContain("Delayed Activities");
    expect(html).toContain("12"); // delayed count
    expect(html).toContain("Early Activities");
    expect(html).toContain("4"); // early count
    expect(html).toContain("Unchanged");
    expect(html).toContain("29"); // unchanged count
    expect(html).toContain("Added Activities");
    expect(html).toContain("5"); // added count
    expect(html).toContain("Removed Activities");
    expect(html).toContain("3"); // removed count
    expect(html).toContain("Newly Critical");
    expect(html).toContain("3"); // newly critical count
    expect(html).toContain("Milestones Delayed");
    expect(html).toContain("2"); // milestones delayed count
  });

  it("ActivityComparisonTable renders table with status badges and variances", () => {
    const html = renderToStaticMarkup(<ActivityComparisonTable activities={sampleActivities} />);

    // Activity codes & names
    expect(html).toContain("TASK-100");
    expect(html).toContain("Foundation Excavation");
    expect(html).toContain("TASK-200");
    expect(html).toContain("Structural Framing");
    expect(html).toContain("TASK-300");
    expect(html).toContain("Temporary Fencing");
    expect(html).toContain("TASK-400");
    expect(html).toContain("Architectural Cladding");

    // Status badges
    expect(html).toContain("Delayed");
    expect(html).toContain("Removed");
    expect(html).toContain("Added");

    // Criticality badge
    expect(html).toContain("Became Critical");

    // Filter tab counts
    expect(html).toContain("All Activities");
    expect(html).toContain("Critical Changes");
  });

  it("MilestoneSlippageTable renders milestones with slippage days and badges", () => {
    const html = renderToStaticMarkup(<MilestoneSlippageTable milestones={sampleMilestones} />);

    expect(html).toContain("MILE-01");
    expect(html).toContain("Site Access &amp; Mobilization");
    expect(html).toContain("0.0 d");
    expect(html).toContain("On Schedule");

    expect(html).toContain("MILE-02");
    expect(html).toContain("Substructure Completion");
    expect(html).toContain("+10.0 d");
    expect(html).toContain("Delayed");
    expect(html).toContain("Critical");
  });

  it("CriticalPathComparisonPanel renders shift alert, impact, and entering activities", () => {
    const html = renderToStaticMarkup(
      <CriticalPathComparisonPanel criticalPath={sampleCriticalPath} />,
    );

    expect(html).toContain("Critical Path Has Shifted");
    expect(html).toContain("+15 days delay");
    expect(html).toContain("Activities Entering Critical Path (1)");
    expect(html).toContain("TASK-200");
    expect(html).toContain("Structural Framing");
    expect(html).toContain("Criticality Source: Deterministic CPM Engine");
  });

  it("ComparisonKPIs renders latest activity finish fallback when project header finish is missing", () => {
    const fallbackSummary: ProjectDelaySummary = {
      ...sampleSummary,
      baseline_completion_date: null,
      current_projected_completion_date: null,
      overall_completion_variance_days: null,
      overall_completion_variance_hours: null,
      baseline_latest_activity_finish: "2027-04-30T00:00:00Z",
      current_latest_activity_finish: "2027-05-10T00:00:00Z",
      latest_activity_finish_variance_days: 10,
      latest_activity_finish_variance_hours: 240,
      project_completion_source: "latest_activity_finish",
      criticality_source: "none",
      criticality_source_note: "Schedule contains circular dependencies and no source float flags were exported",
    };

    const html = renderToStaticMarkup(<ComparisonKPIs summary={fallbackSummary} />);

    expect(html).toContain("LATEST ACTIVITY DELAYED");
    expect(html).toContain("LATEST ACTIVITY FINISH (ESTIMATED)");
    expect(html).toContain("+10 days");
    expect(html).toContain("latest activity completion variance");
    expect(html).toContain("Baseline Max Activity Finish");
    expect(html).toContain("Current Max Activity Finish");
    expect(html).toContain("Derived from latest activity finish dates. Project header finish date was not declared in schedule.");
    expect(html).toContain("Unavailable (Cycle)");
  });

  it("CriticalPathComparisonPanel renders appropriate badges for Primavera-provided and Unavailable criticality", () => {
    const cpUnavailable: CriticalPathComparisonResult = {
      ...sampleCriticalPath,
      baseline_critical_activities: [],
      current_critical_activities: [],
      activities_entering_critical_path: [],
      critical_path_changed: false,
      criticality_source: "none",
      criticality_source_note: "Schedule contains circular dependencies and no source float flags were exported",
    };
    const htmlUnavailable = renderToStaticMarkup(
      <CriticalPathComparisonPanel criticalPath={cpUnavailable} />,
    );
    expect(htmlUnavailable).toContain("Criticality Source: Unavailable");
    expect(htmlUnavailable).toContain("Schedule contains circular dependencies and no source float flags were exported");

    const cpPrimavera: CriticalPathComparisonResult = {
      ...sampleCriticalPath,
      criticality_source: "primavera_provided",
      criticality_source_note: "Criticality preserved from Primavera source export (internal CPM pass bypassed due to circular dependencies)",
    };
    const htmlPrimavera = renderToStaticMarkup(
      <CriticalPathComparisonPanel criticalPath={cpPrimavera} />,
    );
    expect(htmlPrimavera).toContain("Criticality Source: Primavera Export (Internal CPM Bypassed)");
  });

  it("SaveBaselineModal renders form when open and null when closed", () => {
    const openHtml = renderToStaticMarkup(
      <SaveBaselineModal
        isOpen={true}
        onClose={() => {}}
        projectId="proj-1"
        uploads={[
          {
            id: "u-1",
            filename: "contract_baseline.xer",
            size_bytes: 1000,
            ext: "xer",
            status: "parsed",
            created_at: new Date().toISOString(),
          },
        ]}
      />,
    );
    expect(openHtml).toContain("Save Schedule as Baseline");
    expect(openHtml).toContain("contract_baseline.xer");
    expect(openHtml).toContain("Baseline Name:");

    const closedHtml = renderToStaticMarkup(
      <SaveBaselineModal
        isOpen={false}
        onClose={() => {}}
        projectId="proj-1"
        uploads={[]}
      />,
    );
    expect(closedHtml).toBe("");
  });
});
