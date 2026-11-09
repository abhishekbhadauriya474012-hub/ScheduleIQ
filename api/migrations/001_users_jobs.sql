CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE jobs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type         text NOT NULL,
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','running','done','failed')),
  attempts     int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 3,
  last_error   text,
  run_after    timestamptz NOT NULL DEFAULT now(),
  locked_at    timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- expression unique index (inline table constraints can't take expressions)
CREATE UNIQUE INDEX idx_jobs_dedupe ON jobs (type, (payload->>'uploadId'));

CREATE INDEX idx_jobs_pending ON jobs (created_at) WHERE status = 'pending';
