export interface ActivityDurationOverride {
  activity_id: string; // matches source_id or code
  duration_hours?: number;
  duration_delta_pct?: number; // e.g. -20 for 20% crash, +30 for 30% slip
}

export interface RelationshipOverride {
  action: "add" | "remove" | "modify";
  predecessor_id: string;
  successor_id: string;
  type?: "FS" | "SS" | "FF" | "SF";
  lag_hours?: number;
}

export interface SimulationOverrides {
  activity_overrides?: ActivityDurationOverride[];
  relationship_overrides?: RelationshipOverride[];
}

export interface SimulatedActivityComparison {
  activity_id: string;
  code: string | null;
  name: string;
  base_duration_hours: number;
  simulated_duration_hours: number;
  duration_delta_hours: number;
  base_early_start_hours: number | null;
  simulated_early_start_hours: number | null;
  base_early_finish_hours: number | null;
  simulated_early_finish_hours: number | null;
  base_total_float_hours: number | null;
  simulated_total_float_hours: number | null;
  base_is_critical: boolean;
  simulated_is_critical: boolean;
  float_delta_hours: number;
  finish_delta_hours: number;
  criticality_shift: "none" | "became_critical" | "became_non_critical" | "remained_critical";
}

export interface SimulationResult {
  ok: boolean;
  base_project_finish_hours: number | null;
  simulated_project_finish_hours: number | null;
  variance_hours: number; // simulated - base: negative means recovered/faster
  variance_days: number; // based on 8h/day standard
  issues: string[];
  impact_summary: {
    critical_activities_added: string[];
    critical_activities_removed: string[];
    total_critical_count_before: number;
    total_critical_count_after: number;
    average_float_delta_hours: number;
    max_delayed_activity: { id: string; code: string | null; name: string; delta_hours: number } | null;
    max_accelerated_activity: { id: string; code: string | null; name: string; delta_hours: number } | null;
  };
  activity_comparisons: SimulatedActivityComparison[];
  feasibility_assessment: {
    feasibility_score: number; // 0 to 100
    level: "high" | "moderate" | "low" | "unrealistic";
    recommendations: string[];
    warnings: string[];
  };
}

export interface SavedScenario {
  id: string;
  project_id: string;
  company_id: string;
  base_upload_id: string;
  name: string;
  description: string | null;
  overrides: SimulationOverrides;
  simulation_result: SimulationResult;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
