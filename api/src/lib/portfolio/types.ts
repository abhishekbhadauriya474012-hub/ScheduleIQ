export type PortfolioRiskLevel = "low" | "medium" | "high" | "critical" | "uncalibrated";

export interface PortfolioProjectSummary {
  project_id: string;
  project_name: string;
  client_name: string | null;
  created_at: string;
  latest_upload_id: string | null;
  latest_upload_filename: string | null;
  latest_upload_date: string | null;
  data_date: string | null;
  health_score: number | null; // null if uncalibrated/no upload
  health_grade: "A" | "B" | "C" | "D" | "F" | null;
  health_status: string | null;
  total_activities: number;
  critical_activities_count: number | null;
  critical_activities_pct: number | null;
  overdue_activities_count: number | null;
  projected_completion_date: string | null;
  baseline_completion_date: string | null;
  completion_variance_days: number | null;
  criticality_source: string | null;
  has_active_baseline: boolean;
  has_circular_dependency: boolean;
  risk_level: PortfolioRiskLevel;
}

export interface PortfolioSummary {
  company_id: string;
  total_projects: number;
  projects_with_schedules: number;
  average_health_score: number | null; // null if no projects with schedules; NEVER treated as 0
  health_grade_distribution: {
    A: number;
    B: number;
    C: number;
    D: number;
    F: number;
    uncalibrated: number;
  };
  total_activities: number;
  total_critical_activities: number;
  total_overdue_activities: number;
  projects_at_risk: number;
  projects: PortfolioProjectSummary[];
  calculation_timestamp: string;
}
