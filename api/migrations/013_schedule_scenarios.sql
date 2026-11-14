CREATE TABLE IF NOT EXISTS schedule_scenarios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  base_upload_id UUID NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  overrides JSONB NOT NULL DEFAULT '[]'::jsonb,
  simulation_result JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scenarios_project ON schedule_scenarios(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scenarios_company ON schedule_scenarios(company_id);
