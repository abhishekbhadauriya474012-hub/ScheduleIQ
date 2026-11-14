-- Phase 12: Baselines & Schedule Comparison
-- Immutable snapshots of schedules and their deterministic CPM calculations
-- for baseline vs current delay analysis.

CREATE TABLE baselines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  source_upload_id uuid REFERENCES uploads (id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  data_date text,
  planned_start text,
  planned_finish text,
  cpm_project_finish_hours double precision,
  total_activities int NOT NULL DEFAULT 0,
  critical_activities int NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX idx_baselines_project ON baselines (project_id, created_at DESC);
CREATE INDEX idx_baselines_company ON baselines (company_id);

CREATE TABLE baseline_activities (
  baseline_id uuid NOT NULL REFERENCES baselines (id) ON DELETE CASCADE,
  activity_id text NOT NULL,
  code text,
  name text NOT NULL,
  type text,
  status text,
  planned_start text,
  planned_finish text,
  actual_start text,
  actual_finish text,
  duration_hours double precision,
  pct_value double precision,
  pct_type text,
  early_start_hours double precision,
  early_finish_hours double precision,
  late_start_hours double precision,
  late_finish_hours double precision,
  total_float_hours double precision,
  free_float_hours double precision,
  is_critical boolean NOT NULL DEFAULT false,
  PRIMARY KEY (baseline_id, activity_id)
);

CREATE INDEX idx_baseline_activities_code ON baseline_activities (baseline_id, code);
