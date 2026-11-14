-- Migration 015: Phase 16 Enterprise Production Hardening & Database Immutability
-- Enforces database-level immutability triggers for historical commitment snapshots,
-- weekly work plans, baselines, and canonical schedule source records.

-- 1. Ensure snapshot trade columns exist idempotently on lookahead_commitments
ALTER TABLE lookahead_commitments ADD COLUMN IF NOT EXISTS snapshot_trade_name VARCHAR(120);
ALTER TABLE lookahead_commitments ADD COLUMN IF NOT EXISTS snapshot_trade_code VARCHAR(40);

-- 2. Database trigger enforcing snapshot immutability on lookahead_commitments
CREATE OR REPLACE FUNCTION enforce_lookahead_commitment_snapshot_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.work_plan_id <> OLD.work_plan_id THEN
    RAISE EXCEPTION 'Immutable field violation: work_plan_id cannot be changed';
  END IF;
  IF NEW.project_id <> OLD.project_id THEN
    RAISE EXCEPTION 'Immutable field violation: project_id cannot be changed';
  END IF;
  IF NEW.company_id <> OLD.company_id THEN
    RAISE EXCEPTION 'Immutable field violation: company_id cannot be changed';
  END IF;
  IF NEW.upload_id <> OLD.upload_id THEN
    RAISE EXCEPTION 'Immutable field violation: upload_id cannot be changed';
  END IF;
  IF NEW.activity_source_id <> OLD.activity_source_id THEN
    RAISE EXCEPTION 'Immutable field violation: activity_source_id cannot be changed';
  END IF;
  IF NEW.snapshot_activity_code IS DISTINCT FROM OLD.snapshot_activity_code THEN
    RAISE EXCEPTION 'Immutable field violation: snapshot_activity_code cannot be changed';
  END IF;
  IF NEW.snapshot_activity_name IS DISTINCT FROM OLD.snapshot_activity_name THEN
    RAISE EXCEPTION 'Immutable field violation: snapshot_activity_name cannot be changed';
  END IF;
  IF NEW.snapshot_planned_start IS DISTINCT FROM OLD.snapshot_planned_start THEN
    RAISE EXCEPTION 'Immutable field violation: snapshot_planned_start cannot be changed';
  END IF;
  IF NEW.snapshot_planned_finish IS DISTINCT FROM OLD.snapshot_planned_finish THEN
    RAISE EXCEPTION 'Immutable field violation: snapshot_planned_finish cannot be changed';
  END IF;
  IF NEW.snapshot_is_critical IS DISTINCT FROM OLD.snapshot_is_critical THEN
    RAISE EXCEPTION 'Immutable field violation: snapshot_is_critical cannot be changed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_commitment_snapshots ON lookahead_commitments;
CREATE TRIGGER trg_immutable_commitment_snapshots
BEFORE UPDATE ON lookahead_commitments
FOR EACH ROW
EXECUTE FUNCTION enforce_lookahead_commitment_snapshot_immutability();

-- 3. Database trigger enforcing immutability of weekly work plan identity
CREATE OR REPLACE FUNCTION enforce_weekly_work_plan_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.project_id <> OLD.project_id THEN
    RAISE EXCEPTION 'Immutable field violation: project_id cannot be changed';
  END IF;
  IF NEW.company_id <> OLD.company_id THEN
    RAISE EXCEPTION 'Immutable field violation: company_id cannot be changed';
  END IF;
  IF NEW.upload_id <> OLD.upload_id THEN
    RAISE EXCEPTION 'Immutable field violation: upload_id cannot be changed';
  END IF;
  IF NEW.plan_week_start <> OLD.plan_week_start THEN
    RAISE EXCEPTION 'Immutable field violation: plan_week_start cannot be changed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_weekly_work_plans ON weekly_work_plans;
CREATE TRIGGER trg_immutable_weekly_work_plans
BEFORE UPDATE ON weekly_work_plans
FOR EACH ROW
EXECUTE FUNCTION enforce_weekly_work_plan_immutability();

-- 4. Database trigger enforcing immutability of baseline activities
CREATE OR REPLACE FUNCTION enforce_baseline_activities_immutability()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Immutable record violation: baseline_activities rows cannot be updated';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_baseline_activities ON baseline_activities;
CREATE TRIGGER trg_immutable_baseline_activities
BEFORE UPDATE ON baseline_activities
FOR EACH ROW
EXECUTE FUNCTION enforce_baseline_activities_immutability();

-- 5. Database trigger enforcing immutability of baseline metadata
CREATE OR REPLACE FUNCTION enforce_baseline_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.project_id <> OLD.project_id THEN
    RAISE EXCEPTION 'Immutable field violation: project_id cannot be changed';
  END IF;
  IF NEW.company_id <> OLD.company_id THEN
    RAISE EXCEPTION 'Immutable field violation: company_id cannot be changed';
  END IF;
  IF NEW.source_upload_id IS DISTINCT FROM OLD.source_upload_id THEN
    RAISE EXCEPTION 'Immutable field violation: source_upload_id cannot be changed';
  END IF;
  IF NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Immutable field violation: created_at cannot be changed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_baselines ON baselines;
CREATE TRIGGER trg_immutable_baselines
BEFORE UPDATE ON baselines
FOR EACH ROW
EXECUTE FUNCTION enforce_baseline_immutability();

-- DOWN / ROLLBACK (if needed):
-- DROP TRIGGER IF EXISTS trg_immutable_commitment_snapshots ON lookahead_commitments;
-- DROP FUNCTION IF EXISTS enforce_lookahead_commitment_snapshot_immutability();
-- DROP TRIGGER IF EXISTS trg_immutable_weekly_work_plans ON weekly_work_plans;
-- DROP FUNCTION IF EXISTS enforce_weekly_work_plan_immutability();
-- DROP TRIGGER IF EXISTS trg_immutable_baseline_activities ON baseline_activities;
-- DROP FUNCTION IF EXISTS enforce_baseline_activities_immutability();
-- DROP TRIGGER IF EXISTS trg_immutable_baselines ON baselines;
-- DROP FUNCTION IF EXISTS enforce_baseline_immutability();
