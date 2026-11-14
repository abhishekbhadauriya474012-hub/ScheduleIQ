// Canonical schedule persistence (Checkpoint 4.2.3). Writes the parser's
// Schedule into the normalized tables (migration 003) in the caller's
// transaction. Timestamps go in as TEXT verbatim — no timezone semantics.
import { PoolClient } from "pg";
import type { Schedule } from "../parsers/model";

// Chunked multi-row inserts: pg's parameter limit is 65535, so keep each
// statement comfortably under it.
async function bulkInsert(client: PoolClient, table: string, columns: string[], rows: unknown[][]) {
  if (!rows.length) return;
  const chunkSize = Math.max(1, Math.floor(50_000 / columns.length));
  for (let i = 0; i < rows.length; i += chunkSize) {
    const params: unknown[] = [];
    const tuples = rows
      .slice(i, i + chunkSize)
      .map((row) => `(${row.map((v) => { params.push(v); return `$${params.length}`; }).join(",")})`);
    await client.query(
      `INSERT INTO ${table} (${columns.join(",")}) VALUES ${tuples.join(",")}`,
      params,
    );
  }
}

// Idempotent: children reference uploads (not schedules), so every table is
// cleared explicitly — a job retry after a crash between persist and
// status-update replaces rows instead of colliding on (upload_id, source_id).
export async function persistSchedule(client: PoolClient, uploadId: string, s: Schedule) {
  await client.query(`DELETE FROM relationships WHERE upload_id=$1`, [uploadId]);
  await client.query(`DELETE FROM activities WHERE upload_id=$1`, [uploadId]);
  await client.query(`DELETE FROM calendars WHERE upload_id=$1`, [uploadId]);
  await client.query(`DELETE FROM wbs_nodes WHERE upload_id=$1`, [uploadId]);
  await client.query(`DELETE FROM schedules WHERE upload_id=$1`, [uploadId]);
  const startAvail = s.actualDateColumns?.startAvailable ?? s.hasActualDateColumns ?? false;
  const finishAvail = s.actualDateColumns?.finishAvailable ?? s.hasActualDateColumns ?? false;
  const hasCols = s.hasActualDateColumns ?? (startAvail || finishAvail);

  try {
    await client.query(
      `INSERT INTO schedules
         (upload_id, source, schema_version, parser_version, project_id, project_code, project_name,
          planned_start, planned_finish, data_date, has_actual_date_columns,
          actual_start_column_available, actual_finish_column_available)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [uploadId, s.source, s.schemaVersion, s.parserVersion, s.project.id, s.project.code, s.project.name,
       s.project.plannedStart, s.project.plannedFinish, s.project.dataDate, hasCols,
       startAvail, finishAvail],
    );
  } catch (err: any) {
    if (err?.code === "42703") {
      // Fallback for older database schemas missing the new columns
      await client.query(
        `INSERT INTO schedules
           (upload_id, source, schema_version, parser_version, project_id, project_code, project_name,
            planned_start, planned_finish, data_date, has_actual_date_columns)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [uploadId, s.source, s.schemaVersion, s.parserVersion, s.project.id, s.project.code, s.project.name,
         s.project.plannedStart, s.project.plannedFinish, s.project.dataDate, hasCols],
      );
    } else {
      throw err;
    }
  }
  await bulkInsert(
    client, "wbs_nodes",
    ["upload_id", "source_id", "parent_id", "name", "code", "is_project_root"],
    s.wbs.map((n) => [uploadId, n.id, n.parentId, n.name, n.code, n.isProjectRoot]),
  );
  await bulkInsert(
    client, "activities",
    ["upload_id", "source_id", "code", "name", "wbs_id", "calendar_id", "type", "status",
     "planned_start", "planned_finish", "actual_start", "actual_finish",
     "duration_hours", "duration_raw",
     "remaining_duration_hours", "remaining_duration_raw",
     "constraint_type_raw", "constraint_date",
     "pct_value", "pct_type", "pct_raw",
     "source_total_float_hours", "source_is_critical"],
    s.activities.map((a) => [uploadId, a.id, a.code, a.name, a.wbsId, a.calendarId, a.type, a.status,
     a.plannedStart, a.plannedFinish, a.actualStart, a.actualFinish,
     a.duration.valueHours, a.duration.rawValue,
     a.remainingDuration.valueHours, a.remainingDuration.rawValue,
     a.constraint.typeRaw, a.constraint.date,
     a.percentComplete.value, a.percentComplete.type, a.percentComplete.rawValue,
     a.sourceTotalFloatHours ?? null, a.sourceIsCritical ?? null]),
  );
  await bulkInsert(
    client, "calendars",
    ["upload_id", "source_id", "name", "hours_per_day", "is_default", "parent_id", "data_captured"],
    s.calendars.map((c) => [uploadId, c.id, c.name, c.hoursPerDay, c.isDefault, c.parentId, c.dataCaptured]),
  );
  await bulkInsert(
    client, "relationships",
    ["upload_id", "source_id", "predecessor_id", "successor_id", "type", "lag_value", "lag_unit", "lag_raw"],
    s.relationships.map((r) => [uploadId, r.id, r.predecessorId, r.successorId, r.type,
     r.lag.value, r.lag.unit, r.lag.rawValue]),
  );
}
