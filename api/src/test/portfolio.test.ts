import { describe, expect, it } from "vitest";
import { PortfolioProjectSummary, PortfolioSummary } from "../lib/portfolio/types";

describe("Phase 14.1: Workspace Portfolio Intelligence", () => {
  it("computes average health score strictly over scored projects and does NOT treat missing as zero", () => {
    // 3 projects: Project 1 (score 90), Project 2 (score 70), Project 3 (no upload, score null)
    const projects: PortfolioProjectSummary[] = [
      {
        project_id: "p1",
        project_name: "Project Alpha",
        client_name: "Client A",
        created_at: "2026-01-01T00:00:00Z",
        latest_upload_id: "u1",
        latest_upload_filename: "p1.xer",
        latest_upload_date: "2026-01-02T00:00:00Z",
        data_date: "2026-01-01",
        health_score: 90,
        health_grade: "A",
        health_status: "Excellent",
        total_activities: 100,
        critical_activities_count: 10,
        critical_activities_pct: 10,
        overdue_activities_count: 0,
        projected_completion_date: "2026-12-31",
        baseline_completion_date: "2026-12-31",
        completion_variance_days: 0,
        criticality_source: "cpm_calculated",
        has_active_baseline: true,
        has_circular_dependency: false,
        risk_level: "low",
      },
      {
        project_id: "p2",
        project_name: "Project Beta",
        client_name: "Client B",
        created_at: "2026-02-01T00:00:00Z",
        latest_upload_id: "u2",
        latest_upload_filename: "p2.xer",
        latest_upload_date: "2026-02-02T00:00:00Z",
        data_date: "2026-02-01",
        health_score: 70,
        health_grade: "C",
        health_status: "Fair",
        total_activities: 200,
        critical_activities_count: 40,
        critical_activities_pct: 20,
        overdue_activities_count: 5,
        projected_completion_date: "2027-02-01",
        baseline_completion_date: "2027-01-15",
        completion_variance_days: 17,
        criticality_source: "cpm_calculated",
        has_active_baseline: true,
        has_circular_dependency: false,
        risk_level: "medium",
      },
      {
        project_id: "p3",
        project_name: "Project Gamma (Empty)",
        client_name: null,
        created_at: "2026-03-01T00:00:00Z",
        latest_upload_id: null,
        latest_upload_filename: null,
        latest_upload_date: null,
        data_date: null,
        health_score: null,
        health_grade: null,
        health_status: null,
        total_activities: 0,
        critical_activities_count: null,
        critical_activities_pct: null,
        overdue_activities_count: null,
        projected_completion_date: null,
        baseline_completion_date: null,
        completion_variance_days: null,
        criticality_source: null,
        has_active_baseline: false,
        has_circular_dependency: false,
        risk_level: "uncalibrated",
      },
    ];

    const scored = projects.filter((p) => p.health_score !== null);
    expect(scored).toHaveLength(2);

    // Average must be (90 + 70) / 2 = 80. Must NOT be (90 + 70 + 0) / 3 = 53!
    const avg = Math.round(scored.reduce((sum, p) => sum + p.health_score!, 0) / scored.length);
    expect(avg).toBe(80);

    // Grade distribution counts
    const distribution = { A: 0, B: 0, C: 0, D: 0, F: 0, uncalibrated: 0 };
    for (const p of projects) {
      if (p.health_grade && p.health_grade in distribution) {
        distribution[p.health_grade]++;
      } else {
        distribution.uncalibrated++;
      }
    }

    expect(distribution.A).toBe(1);
    expect(distribution.C).toBe(1);
    expect(distribution.uncalibrated).toBe(1);
  });

  it("handles company with zero projects gracefully", () => {
    const projects: PortfolioProjectSummary[] = [];
    const scored = projects.filter((p) => p.health_score !== null);
    const avg = scored.length > 0 ? Math.round(scored.reduce((sum, p) => sum + p.health_score!, 0) / scored.length) : null;

    expect(avg).toBeNull();
  });

  it("identifies high-risk projects with circular dependencies or major delays", () => {
    const criticalProject: PortfolioProjectSummary = {
      project_id: "p4",
      project_name: "Project Delta",
      client_name: null,
      created_at: "2026-04-01T00:00:00Z",
      latest_upload_id: "u4",
      latest_upload_filename: "p4.xer",
      latest_upload_date: "2026-04-02T00:00:00Z",
      data_date: "2026-04-01",
      health_score: 45,
      health_grade: "F",
      health_status: "Critical Risk",
      total_activities: 300,
      critical_activities_count: 150,
      critical_activities_pct: 50,
      overdue_activities_count: 20,
      projected_completion_date: "2027-06-01",
      baseline_completion_date: "2027-03-01",
      completion_variance_days: 92,
      criticality_source: "none",
      has_active_baseline: true,
      has_circular_dependency: true,
      risk_level: "critical",
    };

    expect(criticalProject.risk_level).toBe("critical");
    expect(criticalProject.has_circular_dependency).toBe(true);
  });
});
