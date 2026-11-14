-- Phase 13: Track explicit start and finish actual date column availability separately
ALTER TABLE schedules
  ADD COLUMN IF NOT EXISTS actual_start_column_available boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS actual_finish_column_available boolean NOT NULL DEFAULT false;
