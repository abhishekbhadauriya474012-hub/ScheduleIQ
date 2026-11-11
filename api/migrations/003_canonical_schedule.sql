-- Canonical schedule persistence (Checkpoint 4.2.3). One schedule per upload;
-- children are keyed (upload_id, source_id). Children reference uploads (not
-- schedules), so the handler clears all four tables explicitly when
-- re-parsing an upload.
--
-- Timestamps are TEXT, stored verbatim: the canonical model is timezone-LESS
-- ("2026-01-05T08:00:00" — see parsers/model.ts), and timestamptz columns
-- would silently attach a timezone, violating the no-conversion contract.
CREATE TABLE schedules (
  upload_id      uuid PRIMARY KEY REFERENCES uploads (id) ON DELETE CASCADE,
  source         text NOT NULL CHECK (source IN ('xer','xml')),
  schema_version int NOT NULL,
  parser_version text NOT NULL,
  project_id     text NOT NULL,
  project_code   text,
  project_name   text,
  planned_start  text,
  planned_finish text,
  data_date      text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wbs_nodes (
  upload_id       uuid NOT NULL REFERENCES uploads (id) ON DELETE CASCADE,
  source_id       text NOT NULL,
  parent_id       text,
  name            text,
  code            text,
  is_project_root boolean NOT NULL DEFAULT false,
  PRIMARY KEY (upload_id, source_id)
);
CREATE INDEX idx_wbs_parent ON wbs_nodes (upload_id, parent_id);

CREATE TABLE activities (
  upload_id      uuid NOT NULL REFERENCES uploads (id) ON DELETE CASCADE,
  source_id      text NOT NULL,
  code           text,
  name           text NOT NULL,
  wbs_id         text,
  calendar_id    text,
  type           text CHECK (type IN ('task','milestone','start_milestone','finish_milestone')),
  status         text CHECK (status IN ('completed','in_progress','not_started')),
  planned_start  text,
  planned_finish text,
  actual_start   text,
  actual_finish  text,
  duration_hours double precision,
  duration_raw   text,
  pct_value      double precision,
  pct_type       text CHECK (pct_type IN ('physical','duration','units')),
  pct_raw        text,
  PRIMARY KEY (upload_id, source_id)
);
CREATE INDEX idx_activities_wbs ON activities (upload_id, wbs_id);

CREATE TABLE relationships (
  upload_id      uuid NOT NULL REFERENCES uploads (id) ON DELETE CASCADE,
  source_id      text NOT NULL,
  predecessor_id text NOT NULL,
  successor_id   text NOT NULL,
  type           text CHECK (type IN ('FS','SS','FF','SF')),
  lag_value      double precision,
  lag_unit       text CHECK (lag_unit IN ('hour','day')),
  lag_raw        text,
  PRIMARY KEY (upload_id, source_id)
);
CREATE INDEX idx_relationships_pred ON relationships (upload_id, predecessor_id);
CREATE INDEX idx_relationships_succ ON relationships (upload_id, successor_id);
