-- Phase 5 completion: raw capture of P6 scheduling fields whose SEMANTICS are
-- verified (durations/lags, hours) vs captured-but-unapplied (constraints,
-- remaining duration, calendar definitions). Values are stored verbatim —
-- timestamps stay TEXT (timezone-LESS contract, migration 003).
ALTER TABLE activities
  ADD COLUMN remaining_duration_hours double precision,
  ADD COLUMN remaining_duration_raw   text,
  ADD COLUMN constraint_type_raw      text,
  ADD COLUMN constraint_date          text;

CREATE TABLE calendars (
  upload_id    uuid NOT NULL REFERENCES uploads (id) ON DELETE CASCADE,
  source_id    text NOT NULL,
  name         text,
  hours_per_day double precision,
  is_default   boolean,
  parent_id    text,
  -- always false: clndr_data (proprietary workweek/exceptions) is never parsed
  data_captured boolean NOT NULL DEFAULT false,
  PRIMARY KEY (upload_id, source_id)
);
CREATE INDEX idx_activities_calendar ON activities (upload_id, calendar_id);
