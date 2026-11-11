-- Admin-controlled metric formula management (Phase 5 extension).
--
-- Design notes:
-- - users.role: minimal role support (backend-enforced via DB lookup, never
--   trusted from the token alone).
-- - formula_versions: append-only lifecycle draft → validated →
--   pending_approval → approved → published → archived. Triggers make
--   published rows immutable (only status → archived allowed) and block
--   deletion of published versions — history is never overwritten.
-- - formula_audit: every significant action is recorded with previous/new
--   values (jsonb) for traceability.
-- - metric_dependencies: declared metric-to-metric inputs; cycles are
--   prevented at insert time by the application (DFS) — the PK self-check
--   only blocks trivial self-dependency.
ALTER TABLE users ADD COLUMN role text NOT NULL DEFAULT 'user'
  CHECK (role IN ('user', 'admin'));

CREATE TABLE metric_definitions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key               text UNIQUE NOT NULL CHECK (key ~ '^[A-Za-z][A-Za-z0-9_]*$'),
  display_name      text NOT NULL,
  description       text,
  category          text NOT NULL DEFAULT 'general',
  unit              text,
  decimal_precision int NOT NULL DEFAULT 2 CHECK (decimal_precision BETWEEN 0 AND 10),
  enabled           boolean NOT NULL DEFAULT true,
  created_by        uuid NOT NULL REFERENCES users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_metric_definitions_enabled ON metric_definitions (enabled);

CREATE TABLE formula_versions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  metric_id      uuid NOT NULL REFERENCES metric_definitions (id) ON DELETE CASCADE,
  version_number int NOT NULL CHECK (version_number >= 1),
  expression     text NOT NULL,
  status         text NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft','validated','pending_approval','approved','published','archived')),
  created_by     uuid NOT NULL REFERENCES users (id),
  approved_by    uuid REFERENCES users (id),
  published_at   timestamptz,
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (metric_id, version_number)
);
CREATE INDEX idx_formula_versions_metric ON formula_versions (metric_id, status);

-- Immutability of published versions: no column may change except an explicit
-- archive (status published → archived).
CREATE FUNCTION prevent_published_formula_mutation() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'published' THEN
    IF NEW.status <> 'archived' OR NEW.expression <> OLD.expression
       OR NEW.version_number <> OLD.version_number THEN
      RAISE EXCEPTION 'published formula versions are immutable (archive only)';
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_formula_versions_immutable
  BEFORE UPDATE ON formula_versions
  FOR EACH ROW EXECUTE FUNCTION prevent_published_formula_mutation();

-- Historical versions are never deleted.
CREATE FUNCTION prevent_published_formula_delete() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'published formula versions cannot be deleted';
  END IF;
  RETURN OLD;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_formula_versions_no_delete
  BEFORE DELETE ON formula_versions
  FOR EACH ROW EXECUTE FUNCTION prevent_published_formula_delete();

CREATE TABLE formula_audit (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users (id),
  action         text NOT NULL,
  metric_id      uuid REFERENCES metric_definitions (id) ON DELETE SET NULL,
  version_id     uuid,
  previous_value jsonb,
  new_value      jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_formula_audit_metric ON formula_audit (metric_id, created_at);

CREATE TABLE metric_dependencies (
  metric_id  uuid NOT NULL REFERENCES metric_definitions (id) ON DELETE CASCADE,
  depends_on uuid NOT NULL REFERENCES metric_definitions (id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (metric_id, depends_on),
  CHECK (metric_id <> depends_on)
);
