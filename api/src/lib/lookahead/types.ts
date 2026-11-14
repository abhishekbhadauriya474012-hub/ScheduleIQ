/**
 * Phase 15: Lookahead & Field Commitment Engine Types
 */

export type VarianceCategory =
  | "LABOR"
  | "MATERIAL"
  | "EQUIPMENT"
  | "DESIGN_RFI"
  | "PREDECESSOR_TRADE"
  | "WEATHER"
  | "PERMIT_INSPECTION"
  | "CLIENT_CHANGE"
  | "OTHER";

export const VALID_VARIANCE_CATEGORIES: VarianceCategory[] = [
  "LABOR",
  "MATERIAL",
  "EQUIPMENT",
  "DESIGN_RFI",
  "PREDECESSOR_TRADE",
  "WEATHER",
  "PERMIT_INSPECTION",
  "CLIENT_CHANGE",
  "OTHER",
];

export type CommitmentStatus =
  | "committed"
  | "in_progress"
  | "completed"
  | "delayed"
  | "cancelled";

export type ReadinessStatus =
  | "READY"
  | "BLOCKED"
  | "UNVERIFIABLE"
  | "NO_PREDECESSORS";

export interface BlockingPredecessorInfo {
  predecessor_id: string;
  predecessor_code: string | null;
  predecessor_name: string;
  relationship_type: string;
  lag_hours: number;
  status: string | null;
  reason: string;
}

export interface PredecessorReadinessResult {
  status: ReadinessStatus;
  is_ready: boolean;
  explanation: string;
  blocking_predecessors: BlockingPredecessorInfo[];
  total_predecessors: number;
  satisfied_predecessors: number;
  unverifiable_predecessors: number;
}

export interface LookaheadActivity {
  source_id: string;
  code: string | null;
  name: string;
  type: string | null;
  status: string | null;
  planned_start: string | null;
  planned_finish: string | null;
  actual_start: string | null;
  actual_finish: string | null;
  duration_hours: number | null;
  total_float_hours: number | null;
  free_float_hours: number | null;
  is_critical: boolean;
  is_near_critical: boolean;
  is_milestone: boolean;
  readiness: PredecessorReadinessResult;
  week_number: number; // 1, 2, 3, etc. relative to window
  assigned_trade_id?: string | null;
  assigned_trade_name?: string | null;
  assigned_trade_color?: string | null;
  active_commitment?: {
    id: string;
    work_plan_id: string;
    status: CommitmentStatus;
    committed_date: string;
    completed_date: string | null;
    variance_category: VarianceCategory | null;
  } | null;
}

export interface LookaheadWindowResult {
  project_id: string;
  upload_id: string;
  data_date: string;
  window_days: number;
  window_start: string;
  window_end: string;
  total_activities_in_window: number;
  critical_activities_count: number;
  near_critical_activities_count: number;
  blocked_activities_count: number;
  unverifiable_readiness_count: number;
  weeks: Array<{
    week_number: number;
    week_start: string;
    week_end: string;
    activities: LookaheadActivity[];
  }>;
}

export interface ProjectTrade {
  id: string;
  company_id: string;
  project_id: string;
  name: string;
  trade_code: string | null;
  contact_name: string | null;
  contact_email: string | null;
  color: string;
  created_at: string;
  updated_at: string;
}

export interface WeeklyWorkPlan {
  id: string;
  company_id: string;
  project_id: string;
  upload_id: string;
  plan_week_start: string;
  plan_week_end: string;
  status: "active" | "closed" | "archived";
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  metrics?: {
    total_commitments: number;
    completed: number;
    delayed: number;
    in_progress: number;
    cancelled: number;
    on_time_completed: number;
    ppc: number | null;
    on_time_rate: number | null;
  };
}

export interface LookaheadCommitment {
  id: string;
  company_id: string;
  work_plan_id: string;
  project_id: string;
  upload_id: string;
  activity_source_id: string;
  trade_id: string | null;
  trade_name?: string | null;
  trade_color?: string | null;
  snapshot_trade_name?: string | null;
  snapshot_trade_code?: string | null;
  snapshot_activity_code: string | null;
  snapshot_activity_name: string | null;
  snapshot_planned_start: string | null;
  snapshot_planned_finish: string | null;
  snapshot_is_critical: boolean;
  committed_date: string;
  status: CommitmentStatus;
  completed_date: string | null;
  variance_category: VarianceCategory | null;
  variance_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TradeReliabilityScore {
  trade_id: string;
  trade_name: string;
  trade_code: string | null;
  color: string;
  total_commitments: number;
  active_commitments: number;
  completed_commitments: number;
  on_time_completed: number;
  delayed_commitments: number;
  cancelled_commitments: number;
  ppc: number | null;
  on_time_rate: number | null;
  dominant_variance_category: VarianceCategory | null;
}

export interface VarianceParetoItem {
  category: VarianceCategory;
  count: number;
  percentage: number;
  cumulative_percentage: number;
}

export interface LookaheadAnalyticsResult {
  project_id: string;
  total_plans: number;
  active_plan_id: string | null;
  overall_metrics: {
    total_commitments: number;
    completed_commitments: number;
    on_time_completed: number;
    delayed_commitments: number;
    cancelled_commitments: number;
    overall_ppc: number | null;
    overall_on_time_rate: number | null;
  };
  weekly_ppc_trend: Array<{
    plan_id: string;
    plan_week_start: string;
    plan_week_end: string;
    status: string;
    total_commitments: number;
    net_commitments: number;
    completed: number;
    on_time_completed: number;
    ppc: number | null;
    on_time_rate: number | null;
  }>;
  subcontractor_reliability: TradeReliabilityScore[];
  variance_pareto: VarianceParetoItem[];
}
