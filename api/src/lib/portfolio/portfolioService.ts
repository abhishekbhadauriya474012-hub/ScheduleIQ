import { pool } from "../../db/pool";
import { getExecutiveDashboard } from "../analytics/dashboardService";
import { PortfolioProjectSummary, PortfolioSummary, PortfolioRiskLevel } from "./types";
import { log } from "../logger";

function determineRiskLevel(p: {
  health_score: number | null;
  health_grade: "A" | "B" | "C" | "D" | "F" | null;
  has_circular_dependency: boolean;
  completion_variance_days: number | null;
  critical_activities_pct: number | null;
  overdue_activities_count: number | null;
}): PortfolioRiskLevel {
  if (p.health_score === null) return "uncalibrated";
  if (
    p.has_circular_dependency ||
    p.health_grade === "F" ||
    (p.completion_variance_days !== null && p.completion_variance_days > 30)
  ) {
    return "critical";
  }
  if (
    p.health_grade === "D" ||
    (p.completion_variance_days !== null && p.completion_variance_days > 14) ||
    (p.critical_activities_pct !== null && p.critical_activities_pct > 30)
  ) {
    return "high";
  }
  if (
    p.health_grade === "C" ||
    (p.completion_variance_days !== null && p.completion_variance_days > 0) ||
    (p.overdue_activities_count !== null && p.overdue_activities_count > 0)
  ) {
    return "medium";
  }
  return "low";
}

/**
 * Loads portfolio-wide summary and health rollup for all projects in a company workspace.
 * Strict company-level tenant isolation is enforced on every query.
 */
export async function getWorkspacePortfolio(companyId: string): Promise<PortfolioSummary> {
  // 1. Fetch all projects strictly belonging to companyId
  const { rows: projectRows } = await pool.query(
    `SELECT id, name, created_at
     FROM projects
     WHERE company_id = $1
     ORDER BY name ASC`,
    [companyId],
  );

  // 2. Fetch latest parsed upload for each project
  const projectSummaries: PortfolioProjectSummary[] = await Promise.all(
    projectRows.map(async (proj) => {
      const { rows: upRows } = await pool.query(
        `SELECT id, filename, created_at
         FROM uploads
         WHERE project_id = $1 AND status = 'parsed'
         ORDER BY created_at DESC
         LIMIT 1`,
        [proj.id],
      );

      const latestUpload = upRows[0] ?? null;

      if (!latestUpload) {
        return {
          project_id: proj.id,
          project_name: proj.name,
          client_name: null,
          created_at: proj.created_at,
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
        };
      }

      try {
        const dash = await getExecutiveDashboard(proj.id, latestUpload.id, companyId, undefined, {
          include_ai: false,
        });

        const riskLevel = determineRiskLevel({
          health_score: dash.health.overall_score,
          health_grade: dash.health.grade,
          has_circular_dependency: dash.data_quality.has_circular_dependency,
          completion_variance_days: dash.forecast.completion_variance_days,
          critical_activities_pct: dash.risk.critical_activities_pct,
          overdue_activities_count: dash.progress.overdue_activities_count,
        });

        return {
          project_id: proj.id,
          project_name: proj.name,
          client_name: null,
          created_at: proj.created_at,
          latest_upload_id: latestUpload.id,
          latest_upload_filename: latestUpload.filename,
          latest_upload_date: latestUpload.created_at,
          data_date: dash.data_date,
          health_score: dash.health.overall_score,
          health_grade: dash.health.grade,
          health_status: dash.health.status_label,
          total_activities: dash.risk.total_activities,
          critical_activities_count: dash.risk.critical_activities_count,
          critical_activities_pct: dash.risk.critical_activities_pct,
          overdue_activities_count: dash.progress.overdue_activities_count,
          projected_completion_date: dash.forecast.current_projected_completion_date,
          baseline_completion_date: dash.forecast.baseline_completion_date,
          completion_variance_days: dash.forecast.completion_variance_days,
          criticality_source: dash.risk.criticality_source,
          has_active_baseline: Boolean(dash.baseline_id),
          has_circular_dependency: dash.data_quality.has_circular_dependency,
          risk_level: riskLevel,
        };
      } catch (err: any) {
        log.warn("Failed to compute dashboard for portfolio project", {
          projectId: proj.id,
          error: err?.message,
        });
        return {
          project_id: proj.id,
          project_name: proj.name,
          client_name: proj.client_name,
          created_at: proj.created_at,
          latest_upload_id: latestUpload.id,
          latest_upload_filename: latestUpload.filename,
          latest_upload_date: latestUpload.created_at,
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
        };
      }
    }),
  );

  // 3. Compute company-wide portfolio aggregations
  const scoredProjects = projectSummaries.filter((p) => p.health_score !== null);
  const averageHealthScore =
    scoredProjects.length > 0
      ? Math.round(scoredProjects.reduce((acc, p) => acc + (p.health_score ?? 0), 0) / scoredProjects.length)
      : null;

  const distribution = {
    A: 0,
    B: 0,
    C: 0,
    D: 0,
    F: 0,
    uncalibrated: 0,
  };

  let totalActivities = 0;
  let totalCriticalActivities = 0;
  let totalOverdueActivities = 0;
  let projectsAtRisk = 0;

  for (const p of projectSummaries) {
    if (p.health_grade && p.health_grade in distribution) {
      distribution[p.health_grade]++;
    } else {
      distribution.uncalibrated++;
    }

    totalActivities += p.total_activities;
    totalCriticalActivities += p.critical_activities_count ?? 0;
    totalOverdueActivities += p.overdue_activities_count ?? 0;

    if (p.risk_level === "high" || p.risk_level === "critical") {
      projectsAtRisk++;
    }
  }

  return {
    company_id: companyId,
    total_projects: projectSummaries.length,
    projects_with_schedules: scoredProjects.length,
    average_health_score: averageHealthScore,
    health_grade_distribution: distribution,
    total_activities: totalActivities,
    total_critical_activities: totalCriticalActivities,
    total_overdue_activities: totalOverdueActivities,
    projects_at_risk: projectsAtRisk,
    projects: projectSummaries,
    calculation_timestamp: new Date().toISOString(),
  };
}
