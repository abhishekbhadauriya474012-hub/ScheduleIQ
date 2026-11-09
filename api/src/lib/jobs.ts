import { PoolClient, QueryResultRow } from "pg";
import { pool } from "../db/pool";

export type UploadPayload = { uploadId: string };
export type Job = {
  id: string;
  type: string;
  payload: UploadPayload;
  attempts: number;
  max_attempts: number;
};

// Thrown by handlers for non-transient outcomes — job goes straight to
// `failed` (no retry), the error is kept for audit.
export class PermanentError extends Error {}

export async function enqueue(client: PoolClient, type: string, uploadId: string) {
  // per-upload dedupe via UNIQUE (type, payload->>'uploadId')
  await client.query(
    `INSERT INTO jobs (type, payload) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [type, JSON.stringify({ uploadId })],
  );
}

export async function claimJob(): Promise<Job | null> {
  // Atomic claim: FOR UPDATE SKIP LOCKED => two workers can never take one job.
  const { rows } = await pool.query<QueryResultRow>(
    `UPDATE jobs SET status='running', locked_at=now()
     WHERE id = (SELECT id FROM jobs
                 WHERE status='pending' AND run_after <= now()
                 ORDER BY created_at
                 FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id, type, payload, attempts, max_attempts`,
  );
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, type: row.type, payload: row.payload, attempts: row.attempts, max_attempts: row.max_attempts };
}

export async function finishJob(job: Job, ok: boolean, lastError?: string, permanent = false) {
  if (ok) return pool.query(`UPDATE jobs SET status='done', locked_at=NULL WHERE id=$1`, [job.id]);
  // shortcut: backoff doubles 30s→2min→… capped at 5min; only real usage will say caps need raising
  const attempts = permanent ? job.max_attempts : job.attempts + 1;
  if (attempts >= job.max_attempts) return pool.query(
    `UPDATE jobs SET status='failed', attempts=$2, last_error=$3, locked_at=NULL WHERE id=$1`,
    [job.id, attempts, lastError],
  );
  const runAfter = new Date(Date.now() + Math.min(30_000 * 2 ** attempts, 300_000));
  return pool.query(
    `UPDATE jobs SET status='pending', attempts=$2, last_error=$3, locked_at=NULL, run_after=$4 WHERE id=$1`,
    [job.id, attempts, lastError, runAfter],
  );
}

export async function reclaimStale(minutes = Number(process.env.JOB_LOCK_TIMEOUT_MIN ?? 10)) {
  const { rowCount } = await pool.query(
    `UPDATE jobs SET status='pending', locked_at=NULL
     WHERE status='running' AND locked_at < now() - make_interval(mins => $1::int)`,
    [minutes],
  );
  return rowCount ?? 0;
}
