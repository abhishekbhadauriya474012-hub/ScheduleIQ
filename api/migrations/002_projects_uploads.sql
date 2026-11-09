CREATE TABLE projects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_projects_user ON projects (user_id);

CREATE TABLE uploads (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  filename   text NOT NULL,
  stored_key text NOT NULL UNIQUE,
  size_bytes int NOT NULL,
  ext        text NOT NULL,
  status     text NOT NULL DEFAULT 'uploaded'
             CHECK (status IN ('uploaded','processing','parsed','parse_failed')),
  error_log  jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_uploads_project ON uploads (project_id);
