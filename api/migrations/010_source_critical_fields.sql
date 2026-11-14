-- Phase 12 Enhancement: Capture Primavera-provided float & criticality when present in export,
-- and store explicit tracking for project completion and criticality sources.
ALTER TABLE activities
  ADD COLUMN IF NOT EXISTS source_total_float_hours double precision,
  ADD COLUMN IF NOT EXISTS source_is_critical boolean;

ALTER TABLE baseline_activities
  ADD COLUMN IF NOT EXISTS source_total_float_hours double precision,
  ADD COLUMN IF NOT EXISTS source_is_critical boolean,
  ADD COLUMN IF NOT EXISTS criticality_source text DEFAULT 'cpm_calculated';

ALTER TABLE baselines
  ADD COLUMN IF NOT EXISTS criticality_source text DEFAULT 'cpm_calculated',
  ADD COLUMN IF NOT EXISTS latest_activity_finish text;
