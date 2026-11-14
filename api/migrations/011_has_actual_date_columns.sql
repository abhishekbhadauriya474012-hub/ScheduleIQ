-- Phase 13: Track whether schedule export contains actual date columns in TASK table
ALTER TABLE schedules
  ADD COLUMN IF NOT EXISTS has_actual_date_columns boolean NOT NULL DEFAULT false;
