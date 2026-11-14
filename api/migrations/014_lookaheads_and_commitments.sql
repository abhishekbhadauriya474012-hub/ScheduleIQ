-- Migration 014: Lookaheads, Trade Commitments, and PPC Variance Tracking
-- Phase 15: Last Planner System & Lean Construction Execution

CREATE TABLE IF NOT EXISTS project_trades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  trade_code VARCHAR(40),
  contact_name VARCHAR(120),
  contact_email VARCHAR(180),
  color VARCHAR(20) DEFAULT '#3B82F6',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_project_trades_name UNIQUE (project_id, name)
);

CREATE INDEX IF NOT EXISTS idx_project_trades_company_proj 
  ON project_trades(company_id, project_id);

CREATE TABLE IF NOT EXISTS weekly_work_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  upload_id UUID NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
  plan_week_start DATE NOT NULL,
  plan_week_end DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'archived')),
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_project_plan_week UNIQUE (project_id, plan_week_start)
);

CREATE INDEX IF NOT EXISTS idx_weekly_work_plans_proj 
  ON weekly_work_plans(company_id, project_id, plan_week_start);

CREATE TABLE IF NOT EXISTS lookahead_commitments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  work_plan_id UUID NOT NULL REFERENCES weekly_work_plans(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  upload_id UUID NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
  activity_source_id TEXT NOT NULL,
  trade_id UUID REFERENCES project_trades(id) ON DELETE SET NULL,
  snapshot_trade_name VARCHAR(120),
  snapshot_trade_code VARCHAR(40),
  snapshot_activity_code VARCHAR(120),
  snapshot_activity_name TEXT,
  snapshot_planned_start TEXT,
  snapshot_planned_finish TEXT,
  snapshot_is_critical BOOLEAN DEFAULT false,
  committed_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'committed' CHECK (status IN ('committed', 'in_progress', 'completed', 'delayed', 'cancelled')),
  completed_date DATE,
  variance_category VARCHAR(40) CHECK (variance_category IS NULL OR variance_category IN (
    'LABOR', 'MATERIAL', 'EQUIPMENT', 'DESIGN_RFI', 
    'PREDECESSOR_TRADE', 'WEATHER', 'PERMIT_INSPECTION', 'CLIENT_CHANGE', 'OTHER'
  )),
  variance_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_commitments_activity FOREIGN KEY (upload_id, activity_source_id) REFERENCES activities(upload_id, source_id) ON DELETE CASCADE,
  CONSTRAINT uq_plan_activity_commitment UNIQUE (work_plan_id, activity_source_id)
);

CREATE INDEX IF NOT EXISTS idx_lookahead_commitments_plan 
  ON lookahead_commitments(company_id, work_plan_id, status);
CREATE INDEX IF NOT EXISTS idx_lookahead_commitments_trade 
  ON lookahead_commitments(company_id, trade_id);
CREATE INDEX IF NOT EXISTS idx_lookahead_commitments_proj 
  ON lookahead_commitments(company_id, project_id);

-- ROLLBACK / DOWN (if required):
-- DROP TABLE IF EXISTS lookahead_commitments CASCADE;
-- DROP TABLE IF EXISTS weekly_work_plans CASCADE;
-- DROP TABLE IF EXISTS project_trades CASCADE;

