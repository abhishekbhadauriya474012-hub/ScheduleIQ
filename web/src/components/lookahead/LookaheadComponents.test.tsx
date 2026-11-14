import React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SubcontractorScorecard } from "./SubcontractorScorecard";
import { LookaheadAnalyticsResult, LookaheadWindowResult } from "../../api";
import { LookaheadBoard } from "./LookaheadBoard";
import { WeeklyWorkPlanView } from "./WeeklyWorkPlanView";

describe("Phase 15 Frontend — SubcontractorScorecard", () => {
  const mockAnalytics: LookaheadAnalyticsResult = {
    project_id: "p-1",
    total_plans: 3,
    active_plan_id: "plan-1",
    overall_metrics: {
      total_commitments: 20,
      completed_commitments: 16,
      on_time_completed: 14,
      delayed_commitments: 3,
      cancelled_commitments: 1,
      overall_ppc: 84.2,
      overall_on_time_rate: 73.7,
    },
    weekly_ppc_trend: [
      {
        plan_id: "plan-1",
        plan_week_start: "2027-01-01",
        plan_week_end: "2027-01-07",
        status: "closed",
        total_commitments: 10,
        net_commitments: 10,
        completed: 8,
        on_time_completed: 7,
        ppc: 80.0,
        on_time_rate: 70.0,
      },
    ],
    subcontractor_reliability: [
      {
        trade_id: "t-1",
        trade_name: "Apex Electrical",
        trade_code: "ELEC",
        color: "#3B82F6",
        total_commitments: 10,
        active_commitments: 10,
        completed_commitments: 9,
        on_time_completed: 8,
        delayed_commitments: 1,
        cancelled_commitments: 0,
        ppc: 90.0,
        on_time_rate: 80.0,
        dominant_variance_category: "MATERIAL",
      },
    ],
    variance_pareto: [
      {
        category: "MATERIAL",
        count: 2,
        percentage: 66.7,
        cumulative_percentage: 66.7,
      },
      {
        category: "WEATHER",
        count: 1,
        percentage: 33.3,
        cumulative_percentage: 100.0,
      },
    ],
  };

  it("renders PPC and On-Time delivery KPI tiles accurately", () => {
    const html = renderToStaticMarkup(<SubcontractorScorecard analytics={mockAnalytics} />);
    expect(html).toContain("84.2%");
    expect(html).toContain("73.7%");
    expect(html).toContain("Overall Planned % Complete (PPC)");
    expect(html).toContain("On-Time Delivery Rate");
  });

  it("renders Subcontractor Reliability Scorecard table with trade performance", () => {
    const html = renderToStaticMarkup(<SubcontractorScorecard analytics={mockAnalytics} />);
    expect(html).toContain("Apex Electrical");
    expect(html).toContain("(ELEC)");
    expect(html).toContain("90%");
  });

  it("renders Root-Cause Variance Pareto Distribution", () => {
    const html = renderToStaticMarkup(<SubcontractorScorecard analytics={mockAnalytics} />);
    expect(html).toContain("Root-Cause Variance Pareto Distribution");
    expect(html).toContain("Material Late / Defective");
    expect(html).toContain("Adverse Weather");
  });
});

describe("Phase 15 Frontend — LookaheadBoard", () => {
  const mockLookahead: LookaheadWindowResult = {
    project_id: "p-1",
    upload_id: "u-1",
    data_date: "2027-01-01",
    window_days: 21,
    window_start: "2027-01-01",
    window_end: "2027-01-22",
    total_activities_in_window: 2,
    critical_activities_count: 1,
    near_critical_activities_count: 0,
    blocked_activities_count: 1,
    unverifiable_readiness_count: 0,
    weeks: [
      {
        week_number: 1,
        week_start: "2027-01-01",
        week_end: "2027-01-07",
        activities: [
          {
            source_id: "act-1",
            code: "CIV-100",
            name: "Excavation Pit A",
            type: "task",
            status: "not_started",
            planned_start: "2027-01-01",
            planned_finish: "2027-01-05",
            actual_start: null,
            actual_finish: null,
            duration_hours: 40,
            total_float_hours: 0,
            free_float_hours: 0,
            is_critical: true,
            is_near_critical: false,
            is_milestone: false,
            readiness: {
              status: "NO_PREDECESSORS",
              is_ready: true,
              explanation: "Open start",
              blocking_predecessors: [],
              total_predecessors: 0,
              satisfied_predecessors: 0,
              unverifiable_predecessors: 0,
            },
            week_number: 1,
            assigned_trade_name: "Excavation Co",
          },
          {
            source_id: "act-2",
            code: "CIV-101",
            name: "Shoring Wall",
            type: "task",
            status: "not_started",
            planned_start: "2027-01-04",
            planned_finish: "2027-01-07",
            actual_start: null,
            actual_finish: null,
            duration_hours: 32,
            total_float_hours: 16,
            free_float_hours: 0,
            is_critical: false,
            is_near_critical: true,
            is_milestone: false,
            readiness: {
              status: "BLOCKED",
              is_ready: false,
              explanation: "Blocked by excavation",
              blocking_predecessors: [
                {
                  predecessor_id: "act-1",
                  predecessor_code: "CIV-100",
                  predecessor_name: "Excavation Pit A",
                  relationship_type: "FS",
                  lag_hours: 0,
                  status: "not_started",
                  reason: "Finish-to-Start prerequisite not completed",
                },
              ],
              total_predecessors: 1,
              satisfied_predecessors: 0,
              unverifiable_predecessors: 0,
            },
            week_number: 1,
          },
        ],
      },
    ],
  };

  it("renders horizon controls and weekly swimlane activities", () => {
    const html = renderToStaticMarkup(
      <LookaheadBoard
        projectId="p-1"
        lookaheadData={mockLookahead}
        trades={[]}
        activeWorkPlan={null}
        selectedWindowDays={21}
        onWindowDaysChange={() => {}}
        onCommitmentAdded={() => {}}
      />,
    );

    expect(html).toContain("2 Weeks (14d)");
    expect(html).toContain("3 Weeks (21d)");
    expect(html).toContain("6 Weeks (42d)");
    expect(html).toContain("CIV-100");
    expect(html).toContain("Excavation Pit A");
    expect(html).toContain("CPM CRITICAL");
    expect(html).toContain("OPEN START");
    expect(html).toContain("BLOCKED by 1 predecessor");
  });
});

describe("Phase 15 Frontend — WeeklyWorkPlanView", () => {
  it("renders live plan KPIs and commitments snapshot data", () => {
    const mockPlan = {
      id: "wp-1",
      company_id: "c-1",
      project_id: "p-1",
      upload_id: "u-1",
      plan_week_start: "2027-01-08",
      plan_week_end: "2027-01-14",
      status: "active" as const,
      notes: "Sprint 1",
      created_by: null,
      created_at: "2027-01-01",
      updated_at: "2027-01-01",
    };

    const mockCommitments = [
      {
        id: "comm-1",
        company_id: "c-1",
        work_plan_id: "wp-1",
        project_id: "p-1",
        upload_id: "u-1",
        activity_source_id: "act-10",
        trade_id: "t-1",
        trade_name: "Apex Steel",
        trade_color: "#EF4444",
        snapshot_activity_code: "STL-01",
        snapshot_activity_name: "Erect Columns",
        snapshot_planned_start: "2027-01-08",
        snapshot_planned_finish: "2027-01-12",
        snapshot_is_critical: true,
        committed_date: "2027-01-12",
        status: "completed" as const,
        completed_date: "2027-01-12",
        variance_category: null,
        variance_notes: null,
        created_at: "2027-01-01",
        updated_at: "2027-01-01",
      },
    ];

    const html = renderToStaticMarkup(
      <WeeklyWorkPlanView
        projectId="p-1"
        workPlans={[mockPlan]}
        selectedPlanId="wp-1"
        commitments={mockCommitments}
        onPlanSelected={() => {}}
        onOpenNewPlanModal={() => {}}
        onCommitmentUpdated={() => {}}
      />,
    );

    expect(html).toContain("STL-01");
    expect(html).toContain("Erect Columns");
    expect(html).toContain("Apex Steel");
    expect(html).toContain("On Time");
    expect(html).toContain("100%"); // 1 completed out of 1 net = 100% PPC
  });
});
