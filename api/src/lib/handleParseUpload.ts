import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pool } from "../db/pool";
import { PermanentError } from "./jobs";
import { hasParser, parseUploadFile } from "./parsers";
import { persistSchedule } from "./persistSchedule";
import { uploadRoot } from "./storage";

const failUpload = (uploadId: string, errors: unknown[]) =>
  pool.query(`UPDATE uploads SET status='parse_failed', error_log=$2 WHERE id=$1`, [uploadId, { errors }]);

export async function handleParseUpload(payload: { uploadId: string }) {
  // Idempotency guard: 'uploaded' on first attempt. 'processing' lets the SAME
  // job retry after a transient crash (the jobs table's unique (type, uploadId)
  // index means only one job per upload exists, so a live worker cannot see a
  // duplicate while the retry path re-enters).
  const { rows } = await pool.query(
    `UPDATE uploads SET status='processing' WHERE id=$1 AND status IN ('uploaded','processing')
     RETURNING ext, stored_key, filename`,
    [payload.uploadId],
  );
  if (!rows.length) return;
  const { ext, stored_key, filename } = rows[0];

  if (!hasParser(ext)) {
    await failUpload(payload.uploadId, [{ message: `No parser implemented for .${ext} files yet — P6 parsers arrive with real sample files.` }]);
    throw new PermanentError(`no parser for .${ext}`);
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(join(uploadRoot(), stored_key)));
  } catch {
    await failUpload(payload.uploadId, [{ message: "stored file is missing from upload storage" }]);
    throw new PermanentError(`stored file missing: ${stored_key}`);
  }

  const result = parseUploadFile(ext, filename, bytes);
  if (!result.ok) {
    const errors = result.issues.filter((i) => i.severity === "error");
    await failUpload(payload.uploadId, [
      ...errors,
      ...result.issues.filter((i) => i.severity === "warning"),
    ]);
    throw new PermanentError(`parse failed: ${errors[0]?.code ?? "unknown"}`);
  }

  // Persist canonical rows + flip status atomically; warnings are recorded in
  // error_log for the audit trail (structured ParseIssue objects).
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await persistSchedule(client, payload.uploadId, result.schedule);
    await client.query(
      `UPDATE uploads SET status='parsed', error_log=$2 WHERE id=$1`,
      [payload.uploadId, result.issues.length ? { warnings: result.issues } : null],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e; // transient (DB) — job retries with backoff
  } finally {
    client.release();
  }
}
