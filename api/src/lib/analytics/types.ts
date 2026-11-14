export type MetricAvailability =
  | "available"
  | "partial"
  | "unavailable"
  | "insufficient_data";

export type CalculationProvenance =
  | "cpm_calculated"
  | "primavera_provided"
  | "source_imported"
  | "baseline_comparison"
  | "duration_weighted"
  | "heuristic_estimate"
  | "unavailable";

export type ProjectCompletionProvenance =
  | "project_header"
  | "cpm_calculated"
  | "latest_activity_finish"
  | "none";

export interface AnalyticsMetric<T = number> {
  key: string;
  label: string;
  value: T | null;
  unit: string;
  status: MetricAvailability;
  provenance: CalculationProvenance;
  completeness_pct: number;
  warnings: string[];
  missing_reason?: string;
}

export interface AnalyticsDataQuality {
  total_activities: number;
  total_relationships: number;
  has_baseline: boolean;
  has_data_date: boolean;
  has_planned_dates_pct: number;
  has_actual_dates_pct: number;
  has_durations_pct: number;
  has_progress_pct: number;
  has_float_data: boolean;
  has_circular_dependency: boolean;
  cpm_ok: boolean;
  issues: string[];
  completeness_score: number; // 0 to 100
}

export type HealthSeverity = "critical" | "warning" | "info" | "pass";

export interface HealthIndicatorResult {
  id: string;
  name: string;
  category: "logic" | "constraints" | "float" | "duration" | "progress" | "integrity";
  severity: HealthSeverity;
  status?: string; // e.g. "NOT VERIFIABLE" | "NOT APPLICABLE" | "VERIFIED" | "WARNING" | "CRITICAL DEFECT"
  score: number | null; // 0 to 100, null when unscored / informational / unverifiable
  weight: number;
  defect_count: number;
  applicable_count: number;
  defect_ratio_pct: number;
  threshold_target: string;
  passed: boolean;
  explanation: string;
  violating_activity_ids: string[];
  violating_activity_codes: string[];
}

export interface ScheduleHealthData {
  overall_score: number; // 0 to 100
  grade: "A" | "B" | "C" | "D" | "F";
  status_label: "Excellent" | "Good" | "Fair" | "Poor" | "Critical Risk";
  total_indicators: number;
  passed_indicators: number;
  failed_indicators: number;
  info_indicators: number;
  warning_indicators?: number;
  critical_deficiencies?: number;
  indicators: HealthIndicatorResult[];
  calculation_timestamp: string;
}

export interface FloatBucket {
  bucket: "negative" | "critical" | "near_critical" | "low_float" | "high_float";
  label: string;
  range_hours?: string;
  min_hours: number | null;
  max_hours: number | null;
  count: number;
  percentage?: number;
  pct_of_total: number;
  severity?: "critical" | "warning" | "caution" | "safe";
}

export interface HighestImpactCriticalActivity {
  activity_id: string;
  code: string | null;
  name: string;
  total_float_hours: number | null;
  direct_predecessors_count?: number;
  impacted_successors_count?: number;
  downstream_impact_count?: number;
}

export interface CriticalRiskData {
  total_activities: number;
  criticality_source: "cpm_calculated" | "primavera_provided" | "none";
  criticality_source_note: string;
  critical_activities_count: number;
  critical_activities_pct: number;
  near_critical_threshold_hours: number;
  near_critical_count: number;
  near_critical_pct: number;
  near_critical_activities_count?: number;
  near_critical_activities_pct?: number;
  negative_float_count: number;
  negative_float_pct?: number;
  float_buckets: FloatBucket[];
  highest_impact_critical_activities: HighestImpactCriticalActivity[];
}

export interface OverdueActivity {
  activity_id: string;
  code: string | null;
  name: string;
  planned_finish: string | null;
  data_date: string | null;
  slip_days: number | null;
  pct_value: number | null;
}

export interface ProgressAnalyticsData {
  total_activities: number;
  completed_count: number;
  in_progress_count: number;
  not_started_count: number;
  completed_pct: number;
  in_progress_pct: number;
  not_started_pct: number;
  unweighted_average_progress_pct: number;
  duration_weighted_progress_pct: number | null;
  overdue_activities_count: number;
  overdue_activities: OverdueActivity[];
  data_date: string | null;
  earned_value_available: false;
  earned_value_disclaimer: string;
}

export interface DelayDriver {
  activity_id: string;
  code: string | null;
  name: string;
  delay_type: "primary_root_cause" | "consequential";
  variance_days: number;
  variance_hours: number;
  total_float_hours: number | null;
  impacted_successors_count: number;
  direct_predecessor_count: number;
}

export interface MilestoneRisk {
  activity_id: string;
  code: string | null;
  name: string;
  planned_date: string | null;
  current_date: string | null;
  slippage_days: number | null;
  status: "delayed" | "early" | "on_schedule" | "unspecified";
  is_critical: boolean;
  driving_delayed_predecessors_count: number;
}

export interface DelayAttributionData {
  has_baseline: boolean;
  baseline_name: string | null;
  total_delayed_activities: number;
  primary_delay_drivers: DelayDriver[];
  consequential_delays: DelayDriver[];
  milestone_risks: MilestoneRisk[];
}

export interface ForecastAnalyticsData {
  project_completion_source: ProjectCompletionProvenance;
  source_note: string;
  baseline_completion_date: string | null;
  current_projected_completion_date: string | null;
  latest_activity_finish_date: string | null;
  completion_variance_days: number | null;
  velocity_ratio: number | null; // actual progress / expected progress
  velocity_status: "ahead" | "on_pace" | "behind" | "insufficient_data";
  run_rate_forecast_finish: string | null;
  forecast_slippage_days: number | null;
  confidence_rating: "high" | "medium" | "low" | "uncalibrated";
  confidence_explanation: string;
}

export interface AIInsightAction {
  title: string;
  description: string;
  priority: "high" | "medium" | "low";
  related_activity_codes?: string[];
}

export interface AIInsightsData {
  source: "gemini_service" | "deterministic_rules";
  executive_briefing: string;
  key_risks: string[];
  recommended_actions: AIInsightAction[];
  generated_at: string;
  disclaimer: string;
}

export interface ExecutiveDashboardPayload {
  project_id: string;
  project_name: string;
  upload_id: string;
  filename: string;
  upload_date: string;
  data_date: string | null;
  baseline_id: string | null;
  baseline_name: string | null;
  data_quality: AnalyticsDataQuality;
  health: ScheduleHealthData;
  risk: CriticalRiskData;
  progress: ProgressAnalyticsData;
  delays: DelayAttributionData;
  forecast: ForecastAnalyticsData;
  ai_insights?: AIInsightsData;
}
