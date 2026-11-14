import { open } from "node:fs/promises";
import { join } from "node:path";
import { pool } from "../../db/pool";
import { uploadRoot } from "../storage";
import { computeUploadCpm, type CpmResult } from "../metrics";
import { findLatestActivityFinish } from "../comparison";
import { evaluateDataQuality } from "./completeness";
import { AnalyticsDataQuality } from "./types";
import type { ActualDateColumns } from "../../parsers/model";

export interface LoadedAnalyticsActivity {
  source_id: string;
  code: string | null;
  name: string;
  type: string | null;
  status: string | null;
  planned_start: string | null;
  planned_finish: string | null;
  actual_start: string | null;
  actual_finish: string | null;
  duration_hours: number | null;
  pct_value: number | null;
  pct_type: string | null;
  remaining_duration_hours: number | null;
  constraint_type_raw: string | null;
  constraint_date: string | null;
  source_total_float_hours: number | null;
  source_is_critical: boolean | null;
  early_start_hours: number | null;
  early_finish_hours: number | null;
  late_start_hours: number | null;
  late_finish_hours: number | null;
  total_float_hours: number | null;
  free_float_hours: number | null;
  is_critical: boolean;
  predecessors: Array<{ activity_id: string; type: string | null; lag_value: number | null }>;
  successors: Array<{ activity_id: string; type: string | null; lag_value: number | null }>;
}

export interface LoadedAnalyticsContext {
  project: {
    id: string;
    company_id: string;
    name: string;
  };
  upload: {
    id: string;
    filename: string;
    status: string;
    created_at: string;
    stored_key?: string;
  };
  schedule: {
    project_name: string | null;
    planned_start: string | null;
    planned_finish: string | null;
    data_date: string | null;
    has_actual_date_columns?: boolean;
    actual_start_column_available?: boolean;
    actual_finish_column_available?: boolean;
    actual_date_columns?: ActualDateColumns;
  } | null;
  hasActualDateColumns: boolean;
  actualDateColumns?: ActualDateColumns;
  activities: LoadedAnalyticsActivity[];
  activitiesById: Map<string, LoadedAnalyticsActivity>;
  activitiesByCode: Map<string, LoadedAnalyticsActivity>;
  relationships: Array<{
    source_id: string;
    predecessor_id: string;
    successor_id: string;
    type: string | null;
    lag_value: number | null;
    lag_unit: string | null;
  }>;
  cpmResult: CpmResult;
  criticalitySource: "cpm_calculated" | "primavera_provided" | "none";
  criticalitySourceNote: string;
  latestActivityFinish: string | null;
  baseline: {
    id: string;
    name: string;
    created_at: string;
    data_date: string | null;
    planned_finish: string | null;
    latest_activity_finish: string | null;
    cpm_project_finish_hours: number | null;
    activities: Map<string, any>;
  } | null;
  dataQuality: AnalyticsDataQuality;
}

/**
 * Loads and unifies all project schedule data, relationships, CPM metrics,
 * and baseline snapshot in a single pass with strict tenant isolation.
 */
export async function loadScheduleAnalyticsData(
  projectId: string,
  uploadId: string,
  companyId: string,
  requestedBaselineId?: string,
): Promise<LoadedAnalyticsContext> {
  // 1. Verify project & company ownership
  const { rows: projRows } = await pool.query(
    `SELECT id, company_id, name FROM projects WHERE id=$1 AND company_id=$2`,
    [projectId, companyId],
  );
  if (!projRows.length) {
    throw new Error("project_not_found");
  }
  const project = projRows[0];

  // 2. Verify upload belongs to project
  const { rows: upRows } = await pool.query(
    `SELECT id, filename, status, created_at, stored_key FROM uploads WHERE id=$1 AND project_id=$2`,
    [uploadId, projectId],
  );
  if (!upRows.length) {
    throw new Error("upload_not_found");
  }
  const upload = upRows[0];
  if (upload.status !== "parsed") {
    throw new Error("upload_not_parsed");
  }

  // 3. Concurrently fetch schedule metadata, activities, relationships, and CPM
  const [schedRes, actsRes, relsRes, cpmResult] = await Promise.all([
    pool.query(
      `SELECT project_name, planned_start, planned_finish, data_date,
              has_actual_date_columns,
              actual_start_column_available,
              actual_finish_column_available
       FROM schedules WHERE upload_id=$1`,
      [uploadId],
    ).catch(async (err: any) => {
      if (err?.code === "42703") {
        return pool.query(
          `SELECT project_name, planned_start, planned_finish, data_date, has_actual_date_columns FROM schedules WHERE upload_id=$1`,
          [uploadId],
        );
      }
      throw err;
    }),
    pool.query(
      `SELECT source_id, code, name, type, status, planned_start, planned_finish,
              actual_start, actual_finish, duration_hours, pct_value, pct_type,
              remaining_duration_hours, constraint_type_raw, constraint_date,
              source_total_float_hours, source_is_critical
       FROM activities WHERE upload_id=$1 ORDER BY source_id`,
      [uploadId],
    ),
    pool.query(
      `SELECT source_id, predecessor_id, successor_id, type, lag_value, lag_unit
       FROM relationships WHERE upload_id=$1 ORDER BY source_id`,
      [uploadId],
    ),
    computeUploadCpm(uploadId),
  ]);

  const schedule = schedRes.rows[0] ?? null;
  const rawActivities = actsRes.rows;
  const relationships = relsRes.rows;

  // 4. Index relationships for fast activity-level lookups
  const predsMap = new Map<string, Array<{ activity_id: string; type: string | null; lag_value: number | null }>>();
  const succsMap = new Map<string, Array<{ activity_id: string; type: string | null; lag_value: number | null }>>();

  for (const r of relationships) {
    if (!predsMap.has(r.successor_id)) predsMap.set(r.successor_id, []);
    predsMap.get(r.successor_id)!.push({
      activity_id: r.predecessor_id,
      type: r.type,
      lag_value: r.lag_value,
    });

    if (!succsMap.has(r.predecessor_id)) succsMap.set(r.predecessor_id, []);
    succsMap.get(r.predecessor_id)!.push({
      activity_id: r.successor_id,
      type: r.type,
      lag_value: r.lag_value,
    });
  }

  // 5. Determine float and criticality source
  let criticalitySource: "cpm_calculated" | "primavera_provided" | "none" = "none";
  let criticalitySourceNote = "";

  if (cpmResult.ok && cpmResult.activities && cpmResult.activities.length > 0) {
    criticalitySource = "cpm_calculated";
    criticalitySourceNote = "Criticality determined by internal deterministic CPM calculation.";
  } else if (rawActivities.some((a) => a.source_is_critical !== null || a.source_total_float_hours !== null)) {
    criticalitySource = "primavera_provided";
    criticalitySourceNote =
      "Criticality preserved from Primavera source export (internal CPM pass bypassed due to circular dependencies).";
  } else {
    criticalitySource = "none";
    criticalitySourceNote =
      "Criticality unavailable: schedule network contains circular dependencies and source export carries no Primavera float/criticality flags.";
  }

  const cpmMap = new Map<string, any>();
  if (cpmResult.activities) {
    for (const a of cpmResult.activities) {
      cpmMap.set(a.id, a);
    }
  }

  // 6. Enrich activities
  const activities: LoadedAnalyticsActivity[] = [];
  const activitiesById = new Map<string, LoadedAnalyticsActivity>();
  const activitiesByCode = new Map<string, LoadedAnalyticsActivity>();

  for (const a of rawActivities) {
    const cpm = cpmMap.get(a.source_id);
    let isCritical = false;
    let totalFloat: number | null = null;
    let freeFloat: number | null = null;

    if (criticalitySource === "cpm_calculated") {
      isCritical = cpm ? !!cpm.isCritical : false;
      totalFloat = cpm?.totalFloat ?? null;
      freeFloat = cpm?.freeFloat ?? null;
    } else if (criticalitySource === "primavera_provided") {
      isCritical =
        a.source_is_critical !== null
          ? a.source_is_critical
          : a.source_total_float_hours !== null
            ? a.source_total_float_hours <= 0
            : false;
      totalFloat = a.source_total_float_hours ?? null;
      freeFloat = null;
    } else {
      isCritical = false;
      totalFloat = null;
      freeFloat = null;
    }

    const item: LoadedAnalyticsActivity = {
      source_id: a.source_id,
      code: a.code,
      name: a.name,
      type: a.type,
      status: a.status,
      planned_start: a.planned_start,
      planned_finish: a.planned_finish,
      actual_start: a.actual_start,
      actual_finish: a.actual_finish,
      duration_hours: a.duration_hours,
      pct_value: a.pct_value,
      pct_type: a.pct_type,
      remaining_duration_hours: a.remaining_duration_hours,
      constraint_type_raw: a.constraint_type_raw,
      constraint_date: a.constraint_date,
      source_total_float_hours: a.source_total_float_hours,
      source_is_critical: a.source_is_critical,
      early_start_hours: cpm?.earlyStart ?? null,
      early_finish_hours: cpm?.earlyFinish ?? null,
      late_start_hours: cpm?.lateStart ?? null,
      late_finish_hours: cpm?.lateFinish ?? null,
      total_float_hours: totalFloat,
      free_float_hours: freeFloat,
      is_critical: isCritical,
      predecessors: predsMap.get(a.source_id) ?? [],
      successors: succsMap.get(a.source_id) ?? [],
    };

    activities.push(item);
    activitiesById.set(item.source_id, item);
    if (item.code) activitiesByCode.set(item.code, item);
  }

  const latestActivityFinish = findLatestActivityFinish(rawActivities);

  // 7. Load baseline snapshot (requested or default active baseline)
  let baselineData: LoadedAnalyticsContext["baseline"] = null;
  const baseQuery = requestedBaselineId
    ? `SELECT * FROM baselines WHERE id=$1 AND project_id=$2 AND company_id=$3`
    : `SELECT * FROM baselines WHERE project_id=$1 AND company_id=$2 AND status='active' ORDER BY created_at DESC LIMIT 1`;
  const baseParams = requestedBaselineId ? [requestedBaselineId, projectId, companyId] : [projectId, companyId];

  const { rows: bRows } = await pool.query(baseQuery, baseParams);
  if (bRows.length > 0) {
    const b = bRows[0];
    const { rows: bActs } = await pool.query(
      `SELECT * FROM baseline_activities WHERE baseline_id=$1`,
      [b.id],
    );
    const bActsMap = new Map<string, any>();
    for (const ba of bActs) {
      bActsMap.set(ba.activity_id, ba);
      if (ba.code) bActsMap.set(ba.code, ba);
    }
    baselineData = {
      id: b.id,
      name: b.name,
      created_at: b.created_at,
      data_date: b.data_date,
      planned_finish: b.planned_finish,
      latest_activity_finish: b.latest_activity_finish ?? findLatestActivityFinish(bActs),
      cpm_project_finish_hours: b.cpm_project_finish_hours,
      activities: bActsMap,
    };
  }

  // 8. Evaluate data completeness & quality
  let startAvailable = Boolean(schedRes.rows[0]?.actual_start_column_available);
  let finishAvailable = Boolean(schedRes.rows[0]?.actual_finish_column_available);
  let hasActualDateColumns = Boolean(schedRes.rows[0]?.has_actual_date_columns) || (startAvailable || finishAvailable);

  // If not explicitly set in schedule metadata, inspect stored file TASK table header (%F)
  if ((!startAvailable || !finishAvailable) && upload.stored_key) {
    try {
      const filePath = join(uploadRoot(), upload.stored_key);
      const fd = await open(filePath, "r");
      const buf = Buffer.alloc(32768);
      const { bytesRead } = await fd.read(buf, 0, 32768, 0);
      await fd.close();
      const headText = buf.toString("utf8", 0, bytesRead);
      const lines = headText.split(/\r?\n/);
      const taskIdx = lines.findIndex((l) => l.includes("%T\tTASK") || l.startsWith("%T\tTASK"));
      if (taskIdx !== -1 && taskIdx + 1 < lines.length) {
        const fLine = lines[taskIdx + 1];
        if (fLine.includes("%F")) {
          const fields = fLine.split("\t");
          startAvailable =
            fields.includes("act_start_date") || fields.includes("actual_start_date");
          finishAvailable =
            fields.includes("act_end_date") || fields.includes("actual_end_date");
          hasActualDateColumns = startAvailable || finishAvailable;
        }
      }
    } catch {
      // Non-fatal
    }
  }

  const actualDateColumns: ActualDateColumns = {
    startAvailable,
    finishAvailable,
  };

  const dataQuality = evaluateDataQuality({
    activities: rawActivities,
    relationships,
    schedule: schedule ? { ...schedule, has_actual_date_columns: hasActualDateColumns } : null,
    hasBaseline: !!baselineData,
    cpmResult,
  });

  return {
    project: {
      id: project.id,
      company_id: project.company_id,
      name: project.name,
    },
    upload: {
      id: upload.id,
      filename: upload.filename,
      status: upload.status,
      created_at: upload.created_at,
      stored_key: upload.stored_key,
    },
    schedule: schedule ? {
      ...schedule,
      has_actual_date_columns: hasActualDateColumns,
      actual_start_column_available: startAvailable,
      actual_finish_column_available: finishAvailable,
      actual_date_columns: actualDateColumns,
    } : null,
    hasActualDateColumns,
    actualDateColumns,
    activities,
    activitiesById,
    activitiesByCode,
    relationships,
    cpmResult,
    criticalitySource,
    criticalitySourceNote,
    latestActivityFinish,
    baseline: baselineData,
    dataQuality,
  };
}
