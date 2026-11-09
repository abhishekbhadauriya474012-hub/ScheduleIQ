import { pool } from "../db/pool";
import { PermanentError } from "./jobs";
import { hasParser } from "./parsers";

export async function handleParseUpload(payload: { uploadId: string }) {
  // Idempotency guard: only a clean transition from 'uploaded' does work — a
  // stray duplicate job sees 0 rows and exits without side effects.
  const { rows } = await pool.query(
    `UPDATE uploads SET status='processing' WHERE id=$1 AND status='uploaded' RETURNING ext`,
    [payload.uploadId],
  );
  if (!rows.length) return;
  const ext: string = rows[0].ext;

  if (!hasParser(ext)) {
    await pool.query(
      `UPDATE uploads SET status='parse_failed', error_log=$2 WHERE id=$1`,
      [payload.uploadId, { errors: [{ message: `No parser implemented for .${ext} files yet — P6 parsers arrive with real sample files.` }] }],
    );
    throw new PermanentError(`no parser for .${ext}`);
  }
  // Real parsers (Phase 2.3+) stream here and write schedule_tasks + metrics.
  throw new PermanentError(`parser registered but not implemented for .${ext}`);
}
