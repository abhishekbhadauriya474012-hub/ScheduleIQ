import React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ScheduleHealthData,
  AnalyticsDataQuality,
  CriticalRiskData,
  ProgressAnalyticsData,
  DelayAttributionData,
  ForecastAnalyticsData,
  AIInsightsData,
} from "../api";
import { HealthScoreCard } from "../components/analytics/HealthScoreCard";
import { CriticalRiskCard } from "../components/analytics/CriticalRiskCard";
import { ProgressCard } from "../components/analytics/ProgressCard";
import { DelayDriversCard } from "../components/analytics/DelayDriversCard";
import { ForecastCard } from "../components/analytics/ForecastCard";
import { AIInsightsCard } from "../components/analytics/AIInsightsCard";

describe("Executive Analytics Dashboard Components (Phase 13)", () => {
  const sampleQuality: AnalyticsDataQuality = {
    completeness_score: 94,
    total_activities: 810,
    activities_with_planned_dates: 810,
    activities_with_durations: 800,
    activities_with_actuals: 120,
    total_relationships: 1240,
    has_data_date: true,
    has_baseline: true,
    has_cycle: false,
  };

  const sampleHealth: ScheduleHealthData = {
    overall_score: 84,
    grade: "B",
    status_label: "Good",
    total_indicators: 10,
    passed_indicators: 8,
    failed_indicators: 2,
    indicators: [
      {
        id: "missing_logic",
        name: "Missing Logic (Dangling Activities)",
        category: "logic",
        weight: 12,
        severity: "pass",
        score: 100,
        defect_count: 0,
        applicable_count: 810,
        defect_ratio_pct: 0,
        threshold_target: "0%",
        passed: true,
        explanation: "Zero disconnected activities detected.",
        violating_activity_ids: [],
        violating_activity_codes: [],
      },
      {
        id: "high_duration",
        name: "High Duration Tasks (> 352 hrs)",
        category: "duration",
        weight: 8,
        severity: "warning",
        score: 40,
        defect_count: 50,
        applicable_count: 810,
        defect_ratio_pct: 6.2,
        threshold_target: "≤ 5.0%",
        passed: false,
        explanation: "Tasks exceeding 44 working days (352h) should be decomposed for risk control.",
        violating_activity_ids: ["A8750", "A9000"],
        violating_activity_codes: ["A8750", "A9000"],
      },
    ],
  };

  const sampleRisk: CriticalRiskData = {
    total_activities: 810,
    critical_activities_count: 142,
    critical_activities_pct: 17.5,
    near_critical_activities_count: 65,
    near_critical_activities_pct: 8.0,
    negative_float_count: 0,
    negative_float_pct: 0,
    criticality_source: "internal_cpm",
    criticality_source_note: "Deterministic CPM forward/backward float calculation.",
    float_buckets: [
      { label: "Negative Float (< 0 hrs)", range_hours: "< 0 hrs", count: 0, percentage: 0, severity: "critical" },
      { label: "Critical (0 hrs)", range_hours: "0 hrs", count: 142, percentage: 17.5, severity: "critical" },
      { label: "Near-Critical (1–80 hrs)", range_hours: "1–80 hrs", count: 65, percentage: 8.0, severity: "warning" },
      { label: "Low Float (81–160 hrs)", range_hours: "81–160 hrs", count: 110, percentage: 13.6, severity: "caution" },
      { label: "High Float (> 160 hrs)", range_hours: "> 160 hrs", count: 493, percentage: 60.9, severity: "safe" },
    ],
    highest_impact_critical_activities: [
      {
        activity_id: "act-1",
        code: "A8850",
        name: "Main Reactor Vessel Fabrication",
        total_float_hours: 0,
        direct_predecessors_count: 2,
        impacted_successors_count: 84,
      },
      {
        activity_id: "act-2",
        code: "A9050",
        name: "Cooling Loop Piping",
        total_float_hours: 0,
        direct_predecessors_count: 3,
        impacted_successors_count: 42,
      },
    ],
  };

  const sampleProgress: ProgressAnalyticsData = {
    total_activities: 810,
    completed_count: 210,
    in_progress_count: 85,
    not_started_count: 515,
    completed_pct: 25.9,
    in_progress_pct: 10.5,
    not_started_pct: 63.6,
    unweighted_average_progress_pct: 31.2,
    duration_weighted_progress_pct: 28.4,
    overdue_activities_count: 4,
    overdue_activities: [
      {
        activity_id: "act-10",
        code: "A8730",
        name: "Civil Foundation Pour",
        planned_finish: "2026-05-10T17:00:00Z",
        data_date: "2026-06-01T08:00:00Z",
        slip_days: 21.6,
        pct_value: 45,
      },
    ],
    data_date: "2026-06-01T08:00:00Z",
    earned_value_available: false,
    earned_value_disclaimer:
      "Cost-based Earned Value metrics (SPI/CPI) are not available because the source schedule does not carry cost loading. Duration-weighted physical progress is provided as the verified indicator.",
  };

  const sampleDelays: DelayAttributionData = {
    has_baseline: true,
    baseline_name: "Approved Project Baseline Rev 1",
    total_delayed_activities: 8,
    primary_delay_drivers: [
      {
        activity_id: "act-1",
        code: "A8850",
        name: "Main Reactor Vessel Fabrication",
        delay_type: "primary_root_cause",
        variance_days: 3,
        variance_hours: 24,
        total_float_hours: 0,
        impacted_successors_count: 84,
        direct_predecessor_count: 0,
      },
    ],
    consequential_delays: [
      {
        activity_id: "act-2",
        code: "A9050",
        name: "Cooling Loop Piping",
        delay_type: "consequential",
        variance_days: 5,
        variance_hours: 40,
        total_float_hours: 0,
        impacted_successors_count: 42,
        direct_predecessor_count: 2,
      },
    ],
    milestone_risks: [
      {
        activity_id: "act-m4",
        code: "A9080",
        name: "Milestone M4 - Substantial Mechanical Completion",
        planned_date: "2026-10-15T17:00:00Z",
        current_date: "2026-10-25T17:00:00Z",
        slippage_days: 10,
        status: "delayed",
        is_critical: true,
        driving_delayed_predecessors_count: 2,
      },
    ],
  };

  const sampleForecast: ForecastAnalyticsData = {
    project_completion_source: "project_header_finish",
    source_note: "Project completion finish dates verified from schedule header declarations.",
    baseline_completion_date: "2026-12-15T17:00:00Z",
    current_projected_completion_date: "2026-12-25T17:00:00Z",
    latest_activity_finish_date: "2026-12-25T17:00:00Z",
    completion_variance_days: 10,
    velocity_ratio: 0.91,
    velocity_status: "behind",
    run_rate_forecast_finish: "2027-01-14T17:00:00Z",
    forecast_slippage_days: 20,
    confidence_rating: "high",
    confidence_explanation:
      "High confidence: Complete dependency logic (>90%), valid status date, and uncorrupted baseline comparison.",
  };

  const sampleInsights: AIInsightsData = {
    source: "gemini_service",
    executive_briefing:
      "The Meridian EPC schedule is operating with a Health Score of 84/100 (Grade B). Primary root-cause delay on activity A8850 has rippled downstream, pushing Milestone M4 by +10 days.",
    key_risks: [
      "Milestone M4 slippage (+10 days) on critical path.",
      "50 activities exceed 352 hours duration threshold.",
    ],
    recommended_actions: [
      {
        title: "Expedite Main Vessel Fabrication (A8850)",
        description: "Deploy additional shift resources to recover the 3-day primary delay before downstream piping begins.",
        priority: "high",
        related_activity_codes: ["A8850"],
      },
    ],
    generated_at: "2026-06-01T12:00:00Z",
    disclaimer:
      "AI insights are qualitative and advisory. Authoritative dates, variances, float, and health scores are calculated exclusively by ScheduleIQ's deterministic backend engine.",
  };

  it("13.2 HealthScoreCard: renders health score, grade, and indicator checklist", () => {
    const html = renderToStaticMarkup(
      <HealthScoreCard health={sampleHealth} dataQuality={sampleQuality} />,
    );

    expect(html).toContain("84");
    expect(html).toContain("GRADE B");
    expect(html).toContain("Good");
    expect(html).toContain("94%"); // Completeness
    expect(html).toContain("Missing Logic (Dangling Activities)");
    expect(html).toContain("High Duration Tasks (&gt; 352 hrs)");
  });

  it("13.3 CriticalRiskCard: renders float distribution and top bottlenecks", () => {
    const html = renderToStaticMarkup(<CriticalRiskCard risk={sampleRisk} />);

    expect(html).toContain("142");
    expect(html).toContain("17.5%");
    expect(html).toContain("NEAR-CRITICAL");
    expect(html).toContain("A8850");
    expect(html).toContain("Main Reactor Vessel Fabrication");
    expect(html).toContain("84"); // Impacted successors
    expect(html).toContain("SOURCE: INTERNAL CPM");
  });

  it("13.4 ProgressCard: renders duration-weighted progress and overdue activities", () => {
    const html = renderToStaticMarkup(<ProgressCard progress={sampleProgress} />);

    expect(html).toContain("28.4%"); // Duration-weighted
    expect(html).toContain("31.2%"); // Unweighted
    expect(html).toContain("4 Overdue Activity(s) Detected");
    expect(html).toContain("STATUS DATE: 2026-06-01");
    // Explicit EV disclaimer
    expect(html).toContain("Cost-based Earned Value metrics (SPI/CPI) are not available");
  });

  it("13.5 DelayDriversCard: renders primary root causes vs consequential delays", () => {
    const html = renderToStaticMarkup(<DelayDriversCard delays={sampleDelays} />);

    expect(html).toContain("BASELINE: Approved Project Baseline Rev 1");
    expect(html).toContain("PRIMARY ROOT CAUSES");
    expect(html).toContain("A8850");
    expect(html).toContain("+3d");
    expect(html).toContain("84"); // impacted successors
  });

  it("13.5 ForecastCard: renders schedule variance, provenance, and velocity", () => {
    const html = renderToStaticMarkup(<ForecastCard forecast={sampleForecast} />);

    expect(html).toContain("+10d");
    expect(html).toContain("2026-12-15"); // baseline completion
    expect(html).toContain("2026-12-25"); // projected finish
    expect(html).toContain("Projected Finish (Schedule Header)");
    expect(html).toContain("0.91x"); // velocity
    expect(html).toContain("BEHIND");
    expect(html).toContain("CONFIDENCE: HIGH");
    expect(html).toContain("2027-01-14"); // run-rate forecast
  });

  it("13.5 ForecastCard: dynamically updates projected finish title based on provenance", () => {
    const latestTaskForecast: ForecastAnalyticsData = {
      ...sampleForecast,
      project_completion_source: "latest_activity_finish",
      confidence_rating: "low",
    };
    const htmlLatest = renderToStaticMarkup(<ForecastCard forecast={latestTaskForecast} />);
    expect(htmlLatest).toContain("Projected Finish (Latest Task)");
    expect(htmlLatest).toContain("CONFIDENCE: LOW");

    const headerForecast: ForecastAnalyticsData = {
      ...sampleForecast,
      project_completion_source: "project_header",
    };
    const htmlHeader = renderToStaticMarkup(<ForecastCard forecast={headerForecast} />);
    expect(htmlHeader).toContain("Projected Finish (Schedule Header)");
  });

  it("13.6 AIInsightsCard: renders executive briefing narrative and action cards", () => {
    const html = renderToStaticMarkup(
      <AIInsightsCard insights={sampleInsights} onGenerate={() => {}} generating={false} />,
    );

    expect(html).toContain("AI SYNTHESIZED (GEMINI)");
    expect(html).toContain("The Meridian EPC schedule is operating with a Health Score of 84/100");
    expect(html).toContain("Milestone M4 slippage (+10 days) on critical path.");
    expect(html).toContain("Expedite Main Vessel Fabrication (A8850)");
    expect(html).toContain("high");
    expect(html).toContain("AI insights are qualitative and advisory");
  });
});
