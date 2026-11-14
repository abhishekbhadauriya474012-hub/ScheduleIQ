import { pool } from "../db/pool";
import { computeUploadCpm } from "./metrics";

export type BaselineStatus = "active" | "archived";

export type CriticalitySource = "cpm_calculated" | "primavera_provided" | "none";

export type ProjectCompletionSource =
  | "project_header"
  | "cpm_calculated"
  | "latest_activity_finish"
  | "none";

export type CriticalityChange =
  | "became_critical"
  | "no_longer_critical"
  | "maintained_critical"
  | "non_critical"
  | "added_critical"
  | "added_non_critical"
  | "removed_critical"
  | "removed_non_critical";

export type ActivityComparisonStatus =
  | "delayed"
  | "early"
  | "unchanged"
  | "added"
  | "removed";

export type MilestoneComparisonStatus =
  | "delayed"
  | "early"
  | "on_schedule"
  | "added"
  | "removed"
  | "missing_date";

export interface ActivityComparisonResult {
  activity_id: string;
  code: string | null;
  name: string;
  type: string | null;
  status: ActivityComparisonStatus;
  // Dates
  baseline_start: string | null;
  current_start: string | null;
  start_variance_days: number | null;
  start_variance_hours: number | null;
  baseline_finish: string | null;
  current_finish: string | null;
  finish_variance_days: number | null;
  finish_variance_hours: number | null;
  // Duration
  baseline_duration_hours: number | null;
  current_duration_hours: number | null;
  duration_variance_hours: number | null;
  // Float & Criticality
  baseline_total_float_hours: number | null;
  current_total_float_hours: number | null;
  float_variance_hours: number | null;
  baseline_is_critical: boolean | null;
  current_is_critical: boolean | null;
  criticality_change: CriticalityChange;
  // Progress
  baseline_pct_value: number | null;
  current_pct_value: number | null;
  progress_change_pct: number | null;
}

export interface MilestoneComparisonResult {
  activity_id: string;
  code: string | null;
  name: string;
  baseline_date: string | null;
  current_date: string | null;
  slippage_calendar_days: number | null;
  status: MilestoneComparisonStatus;
  is_critical: boolean;
}

export interface CriticalPathComparisonResult {
  baseline_critical_activities: string[];
  current_critical_activities: string[];
  activities_entering_critical_path: Array<{ activity_id: string; code: string | null; name: string }>;
  activities_leaving_critical_path: Array<{ activity_id: string; code: string | null; name: string }>;
  critical_path_changed: boolean;
  baseline_project_finish_hours: number | null;
  current_project_finish_hours: number | null;
  project_finish_variance_hours: number | null;
  baseline_project_finish_date: string | null;
  current_project_finish_date: string | null;
  project_finish_variance_days: number | null;
  criticality_source: CriticalitySource;
  criticality_source_note: string;
}

export interface ProjectDelaySummary {
  baseline_id: string;
  baseline_name: string;
  current_upload_id: string;
  current_filename: string;
  baseline_data_date: string | null;
  current_data_date: string | null;
  baseline_completion_date: string | null;
  current_projected_completion_date: string | null;
  overall_completion_variance_days: number | null;
  overall_completion_variance_hours: number | null;
  // Fallback explicit tracking per Phase 12 verification
  baseline_latest_activity_finish: string | null;
  current_latest_activity_finish: string | null;
  latest_activity_finish_variance_days: number | null;
  latest_activity_finish_variance_hours: number | null;
  project_completion_source: ProjectCompletionSource;
  criticality_source: CriticalitySource;
  criticality_source_note: string;
  total_activities_compared: number;
  total_baseline_activities: number;
  total_current_activities: number;
  delayed_activities_count: number;
  early_activities_count: number;
  unchanged_activities_count: number;
  added_activities_count: number;
  removed_activities_count: number;
  newly_critical_count: number;
  no_longer_critical_count: number;
  milestones_delayed_count: number;
  total_milestones_compared: number;
  critical_path_changed: boolean;
}

export interface ScheduleComparisonPayload {
  summary: ProjectDelaySummary;
  critical_path: CriticalPathComparisonResult;
  milestones: MilestoneComparisonResult[];
  activities: ActivityComparisonResult[];
}

function parseDateMs(str: string | null | undefined): number | null {
  if (!str) return null;
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d.getTime();
}

function calculateVarianceDays(currStr: string | null, baseStr: string | null): number | null {
  const currMs = parseDateMs(currStr);
  const baseMs = parseDateMs(baseStr);
  if (currMs === null || baseMs === null) return null;
  const diffDays = (currMs - baseMs) / (24 * 3600 * 1000);
  return Math.round(diffDays * 100) / 100;
}

function calculateVarianceHours(currStr: string | null, baseStr: string | null): number | null {
  const currMs = parseDateMs(currStr);
  const baseMs = parseDateMs(baseStr);
  if (currMs === null || baseMs === null) return null;
  const diffHours = (currMs - baseMs) / (3600 * 1000);
  return Math.round(diffHours * 10) / 10;
}

export function findLatestActivityFinish(
  activities: Array<{ actual_finish?: string | null; planned_finish?: string | null }>,
): string | null {
  let maxMs = -Infinity;
  let maxStr: string | null = null;
  for (const a of activities) {
    const fin = a.actual_finish ?? a.planned_finish;
    const ms = parseDateMs(fin);
    if (ms !== null && ms > maxMs) {
      maxMs = ms;
      maxStr = fin ?? null;
    }
  }
  return maxStr;
}

/**
 * Creates an immutable baseline snapshot from a processed upload.
 */
export async function createBaseline(
  projectId: string,
  companyId: string,
  uploadId: string,
  name: string,
  description?: string,
  userId?: string,
) {
  // 1. Verify upload belongs to project and active company
  const { rows: uploadRows } = await pool.query(
    `SELECT u.id, u.filename, u.status
     FROM uploads u JOIN projects p ON p.id = u.project_id
     WHERE u.id=$1 AND p.id=$2 AND p.company_id=$3`,
    [uploadId, projectId, companyId],
  );
  if (!uploadRows.length) {
    throw new Error("upload_not_found");
  }
  if (uploadRows[0].status !== "parsed") {
    throw new Error("upload_not_parsed");
  }

  // 2. Fetch canonical schedule metadata and activities
  const [schedRes, actsRes, cpmResult] = await Promise.all([
    pool.query(
      `SELECT project_name, planned_start, planned_finish, data_date
       FROM schedules WHERE upload_id=$1`,
      [uploadId],
    ),
    pool.query(
      `SELECT source_id, code, name, type, status, planned_start, planned_finish,
              actual_start, actual_finish, duration_hours, pct_value, pct_type,
              source_total_float_hours, source_is_critical
       FROM activities WHERE upload_id=$1 ORDER BY source_id`,
      [uploadId],
    ),
    computeUploadCpm(uploadId),
  ]);

  const schedule = schedRes.rows[0] ?? null;
  const activities = actsRes.rows;

  const cpmMap = new Map<string, any>();
  if (cpmResult.activities) {
    for (const a of cpmResult.activities) {
      cpmMap.set(a.id, a);
    }
  }

  // Determine criticality source for baseline
  let baseCritSource: CriticalitySource = "none";
  if (cpmResult.ok && cpmResult.activities && cpmResult.activities.length > 0) {
    baseCritSource = "cpm_calculated";
  } else if (activities.some((a) => a.source_is_critical !== null || a.source_total_float_hours !== null)) {
    baseCritSource = "primavera_provided";
  } else {
    baseCritSource = "none";
  }

  let criticalCount = 0;
  for (const act of activities) {
    if (baseCritSource === "cpm_calculated") {
      const cpm = cpmMap.get(act.source_id);
      if (cpm && cpm.isCritical) criticalCount++;
    } else if (baseCritSource === "primavera_provided") {
      const isCrit =
        act.source_is_critical !== null
          ? act.source_is_critical
          : act.source_total_float_hours !== null
            ? act.source_total_float_hours <= 0
            : false;
      if (isCrit) criticalCount++;
    }
  }

  const baselineLatestFinish = findLatestActivityFinish(activities);

  // 3. Atomically insert baseline metadata and snapshot all activities
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const { rows: baseRows } = await client.query(
      `INSERT INTO baselines (
        project_id, company_id, source_upload_id, name, description,
        data_date, planned_start, planned_finish, cpm_project_finish_hours,
        total_activities, critical_activities, created_by,
        criticality_source, latest_activity_finish
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      RETURNING *`,
      [
        projectId,
        companyId,
        uploadId,
        name.trim(),
        description?.trim() || null,
        schedule?.data_date ?? null,
        schedule?.planned_start ?? null,
        schedule?.planned_finish ?? null,
        cpmResult.projectFinish ?? null,
        activities.length,
        criticalCount,
        userId ?? null,
        baseCritSource,
        baselineLatestFinish,
      ],
    );

    const baseline = baseRows[0];

    // Bulk insert baseline activities
    for (const act of activities) {
      const cpm = cpmMap.get(act.source_id);
      let isCritical = false;
      let totalFloat: number | null = null;
      let freeFloat: number | null = null;

      if (baseCritSource === "cpm_calculated") {
        isCritical = cpm?.isCritical ? true : false;
        totalFloat = cpm?.totalFloat ?? null;
        freeFloat = cpm?.freeFloat ?? null;
      } else if (baseCritSource === "primavera_provided") {
        isCritical =
          act.source_is_critical !== null
            ? act.source_is_critical
            : act.source_total_float_hours !== null
              ? act.source_total_float_hours <= 0
              : false;
        totalFloat = act.source_total_float_hours ?? null;
        freeFloat = null;
      } else {
        isCritical = false;
        totalFloat = null;
        freeFloat = null;
      }

      await client.query(
        `INSERT INTO baseline_activities (
          baseline_id, activity_id, code, name, type, status,
          planned_start, planned_finish, actual_start, actual_finish,
          duration_hours, pct_value, pct_type,
          early_start_hours, early_finish_hours, late_start_hours, late_finish_hours,
          total_float_hours, free_float_hours, is_critical,
          source_total_float_hours, source_is_critical, criticality_source
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
        [
          baseline.id,
          act.source_id,
          act.code ?? null,
          act.name,
          act.type ?? null,
          act.status ?? null,
          act.planned_start ?? null,
          act.planned_finish ?? null,
          act.actual_start ?? null,
          act.actual_finish ?? null,
          act.duration_hours ?? null,
          act.pct_value ?? null,
          act.pct_type ?? null,
          cpm?.earlyStart ?? null,
          cpm?.earlyFinish ?? null,
          cpm?.lateStart ?? null,
          cpm?.lateFinish ?? null,
          totalFloat,
          freeFloat,
          isCritical,
          act.source_total_float_hours ?? null,
          act.source_is_critical ?? null,
          baseCritSource,
        ],
      );
    }

    await client.query("COMMIT");
    return baseline;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/**
 * List baselines for a project with company tenant isolation.
 */
export async function listProjectBaselines(projectId: string, companyId: string, includeArchived = false) {
  const query = includeArchived
    ? `SELECT b.*, u.email as created_by_email, up.filename as source_filename
       FROM baselines b
       LEFT JOIN users u ON u.id = b.created_by
       LEFT JOIN uploads up ON up.id = b.source_upload_id
       WHERE b.project_id=$1 AND b.company_id=$2
       ORDER BY b.created_at DESC`
    : `SELECT b.*, u.email as created_by_email, up.filename as source_filename
       FROM baselines b
       LEFT JOIN users u ON u.id = b.created_by
       LEFT JOIN uploads up ON up.id = b.source_upload_id
       WHERE b.project_id=$1 AND b.company_id=$2 AND b.status='active'
       ORDER BY b.created_at DESC`;

  const { rows } = await pool.query(query, [projectId, companyId]);
  return rows;
}

/**
 * Retrieves a baseline by ID with company tenant isolation.
 */
export async function getBaseline(baselineId: string, companyId: string) {
  const { rows } = await pool.query(
    `SELECT b.*, u.email as created_by_email, up.filename as source_filename
     FROM baselines b
     LEFT JOIN users u ON u.id = b.created_by
     LEFT JOIN uploads up ON up.id = b.source_upload_id
     WHERE b.id=$1 AND b.company_id=$2`,
    [baselineId, companyId],
  );
  return rows[0] ?? null;
}

/**
 * Archives a baseline.
 */
export async function archiveBaseline(baselineId: string, companyId: string) {
  const { rows } = await pool.query(
    `UPDATE baselines
     SET status='archived', archived_at=now()
     WHERE id=$1 AND company_id=$2 AND status='active'
     RETURNING *`,
    [baselineId, companyId],
  );
  return rows[0] ?? null;
}

/**
 * Deterministically compares an immutable baseline snapshot against a current parsed upload.
 */
export async function compareBaselineWithUpload(
  baselineId: string,
  currentUploadId: string,
  projectId: string,
  companyId: string,
): Promise<ScheduleComparisonPayload> {
  // 1. Verify baseline belongs to project & company
  const baseline = await getBaseline(baselineId, companyId);
  if (!baseline || baseline.project_id !== projectId) {
    throw new Error("baseline_not_found");
  }

  // 2. Verify current upload belongs to project & company
  const { rows: upRows } = await pool.query(
    `SELECT u.id, u.filename, u.status
     FROM uploads u JOIN projects p ON p.id = u.project_id
     WHERE u.id=$1 AND p.id=$2 AND p.company_id=$3`,
    [currentUploadId, projectId, companyId],
  );
  if (!upRows.length) {
    throw new Error("upload_not_found");
  }
  const currentUpload = upRows[0];
  if (currentUpload.status !== "parsed") {
    throw new Error("upload_not_parsed");
  }

  // 3. Load baseline activities
  const { rows: baseActs } = await pool.query(
    `SELECT * FROM baseline_activities WHERE baseline_id=$1 ORDER BY activity_id`,
    [baselineId],
  );

  // 4. Load current schedule metadata, activities, and compute current CPM
  const [currSchedRes, currActsRes, currCpmResult] = await Promise.all([
    pool.query(`SELECT project_name, planned_start, planned_finish, data_date FROM schedules WHERE upload_id=$1`, [currentUploadId]),
    pool.query(
      `SELECT source_id, code, name, type, status, planned_start, planned_finish,
              actual_start, actual_finish, duration_hours, pct_value, pct_type,
              source_total_float_hours, source_is_critical
       FROM activities WHERE upload_id=$1 ORDER BY source_id`,
      [currentUploadId],
    ),
    computeUploadCpm(currentUploadId),
  ]);

  const currentSchedule = currSchedRes.rows[0] ?? null;
  const currentActivities = currActsRes.rows;

  // Determine current criticality source
  let currCritSource: CriticalitySource = "none";
  if (currCpmResult.ok && currCpmResult.activities && currCpmResult.activities.length > 0) {
    currCritSource = "cpm_calculated";
  } else if (currentActivities.some((a: any) => a.source_is_critical !== null || a.source_total_float_hours !== null)) {
    currCritSource = "primavera_provided";
  } else {
    currCritSource = "none";
  }

  // Determine baseline criticality source
  let baseCritSource: CriticalitySource = (baseline.criticality_source as CriticalitySource) || "none";
  if (!baseline.criticality_source || baseline.criticality_source === "cpm_calculated") {
    if (baseline.cpm_project_finish_hours === null && baseline.critical_activities === 0) {
      const hasProv = baseActs.some((b: any) => b.source_is_critical !== null || b.source_total_float_hours !== null);
      baseCritSource = hasProv ? "primavera_provided" : "none";
    } else {
      baseCritSource = "cpm_calculated";
    }
  }

  // Index current CPM results
  const currCpmMap = new Map<string, any>();
  if (currCpmResult.activities) {
    for (const a of currCpmResult.activities) {
      currCpmMap.set(a.id, a);
    }
  }

  // Build current activities map:
  // Primary key: code (if present), Secondary key: source_id
  const currByCode = new Map<string, any>();
  const currById = new Map<string, any>();
  for (const a of currentActivities) {
    const cpm = currCpmMap.get(a.source_id);
    let isCritical = false;
    let totalFloat: number | null = null;
    let freeFloat: number | null = null;

    if (currCritSource === "cpm_calculated") {
      isCritical = cpm?.isCritical ? true : false;
      totalFloat = cpm?.totalFloat ?? null;
      freeFloat = cpm?.freeFloat ?? null;
    } else if (currCritSource === "primavera_provided") {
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

    const enriched = {
      ...a,
      early_start_hours: cpm?.earlyStart ?? null,
      early_finish_hours: cpm?.earlyFinish ?? null,
      late_start_hours: cpm?.lateStart ?? null,
      late_finish_hours: cpm?.lateFinish ?? null,
      total_float_hours: totalFloat,
      free_float_hours: freeFloat,
      is_critical: isCritical,
    };
    if (a.code) currByCode.set(a.code, enriched);
    currById.set(a.source_id, enriched);
  }

  // Build baseline activities map
  const baseByCode = new Map<string, any>();
  const baseById = new Map<string, any>();
  for (const b of baseActs) {
    if (b.code) baseByCode.set(b.code, b);
    baseById.set(b.activity_id, b);
  }

  // Track matched current activity IDs to identify added ones later
  const matchedCurrActivityIds = new Set<string>();

  const activitiesComparison: ActivityComparisonResult[] = [];
  const milestonesComparison: MilestoneComparisonResult[] = [];

  let delayedActivitiesCount = 0;
  let earlyActivitiesCount = 0;
  let unchangedActivitiesCount = 0;
  let newlyCriticalCount = 0;
  let noLongerCriticalCount = 0;
  let delayedMilestonesCount = 0;

  const baselineCriticalSet = new Set<string>();
  const currentCriticalSet = new Set<string>();

  // Process all baseline activities (matched or removed)
  for (const base of baseActs) {
    if (base.is_critical) baselineCriticalSet.add(base.activity_id);

    // Try match by code first, then by activity_id
    let curr = (base.code ? currByCode.get(base.code) : null) ?? currById.get(base.activity_id);

    if (curr) {
      matchedCurrActivityIds.add(curr.source_id);
      if (curr.is_critical) currentCriticalSet.add(curr.source_id);

      const baseStart = base.actual_start ?? base.planned_start ?? null;
      const currStart = curr.actual_start ?? curr.planned_start ?? null;
      const baseFinish = base.actual_finish ?? base.planned_finish ?? null;
      const currFinish = curr.actual_finish ?? curr.planned_finish ?? null;

      const startVarDays = calculateVarianceDays(currStart, baseStart);
      const startVarHours = calculateVarianceHours(currStart, baseStart);
      const finishVarDays = calculateVarianceDays(currFinish, baseFinish);
      const finishVarHours = calculateVarianceHours(currFinish, baseFinish);

      let durationVarHours: number | null = null;
      if (curr.duration_hours !== null && base.duration_hours !== null) {
        durationVarHours = Math.round((curr.duration_hours - base.duration_hours) * 10) / 10;
      }

      let floatVarHours: number | null = null;
      if (curr.total_float_hours !== null && base.total_float_hours !== null) {
        floatVarHours = Math.round((curr.total_float_hours - base.total_float_hours) * 10) / 10;
      }

      let progChangePct: number | null = null;
      if (curr.pct_value !== null && base.pct_value !== null) {
        progChangePct = Math.round((curr.pct_value - base.pct_value) * 10) / 10;
      }

      // Determine activity delay status
      let actStatus: ActivityComparisonStatus = "unchanged";
      const primaryVarDays = finishVarDays !== null ? finishVarDays : startVarDays;

      if (primaryVarDays !== null) {
        if (primaryVarDays > 0) {
          actStatus = "delayed";
          delayedActivitiesCount++;
        } else if (primaryVarDays < 0) {
          actStatus = "early";
          earlyActivitiesCount++;
        } else {
          actStatus = "unchanged";
          unchangedActivitiesCount++;
        }
      } else {
        unchangedActivitiesCount++;
      }

      // Criticality transition
      let critChange: CriticalityChange = "non_critical";
      if (!base.is_critical && curr.is_critical) {
        critChange = "became_critical";
        newlyCriticalCount++;
      } else if (base.is_critical && !curr.is_critical) {
        critChange = "no_longer_critical";
        noLongerCriticalCount++;
      } else if (base.is_critical && curr.is_critical) {
        critChange = "maintained_critical";
      }

      activitiesComparison.push({
        activity_id: curr.source_id,
        code: curr.code ?? base.code,
        name: curr.name,
        type: curr.type ?? base.type,
        status: actStatus,
        baseline_start: baseStart,
        current_start: currStart,
        start_variance_days: startVarDays,
        start_variance_hours: startVarHours,
        baseline_finish: baseFinish,
        current_finish: currFinish,
        finish_variance_days: finishVarDays,
        finish_variance_hours: finishVarHours,
        baseline_duration_hours: base.duration_hours,
        current_duration_hours: curr.duration_hours,
        duration_variance_hours: durationVarHours,
        baseline_total_float_hours: base.total_float_hours,
        current_total_float_hours: curr.total_float_hours,
        float_variance_hours: floatVarHours,
        baseline_is_critical: base.is_critical,
        current_is_critical: curr.is_critical,
        criticality_change: critChange,
        baseline_pct_value: base.pct_value,
        current_pct_value: curr.pct_value,
        progress_change_pct: progChangePct,
      });

      // Milestone check (type includes milestone or duration is 0)
      const isMilestone =
        (base.type && base.type.includes("milestone")) ||
        (curr.type && curr.type.includes("milestone")) ||
        base.duration_hours === 0 ||
        curr.duration_hours === 0;

      if (isMilestone) {
        const msBaseDate = baseFinish ?? baseStart;
        const msCurrDate = currFinish ?? currStart;
        const slippage = calculateVarianceDays(msCurrDate, msBaseDate);

        let msStatus: MilestoneComparisonStatus = "on_schedule";
        if (slippage === null) {
          msStatus = "missing_date";
        } else if (slippage > 0) {
          msStatus = "delayed";
          delayedMilestonesCount++;
        } else if (slippage < 0) {
          msStatus = "early";
        }

        milestonesComparison.push({
          activity_id: curr.source_id,
          code: curr.code ?? base.code,
          name: curr.name,
          baseline_date: msBaseDate,
          current_date: msCurrDate,
          slippage_calendar_days: slippage,
          status: msStatus,
          is_critical: curr.is_critical || base.is_critical,
        });
      }
    } else {
      // Activity was removed in current schedule
      const baseStart = base.actual_start ?? base.planned_start ?? null;
      const baseFinish = base.actual_finish ?? base.planned_finish ?? null;

      activitiesComparison.push({
        activity_id: base.activity_id,
        code: base.code,
        name: base.name,
        type: base.type,
        status: "removed",
        baseline_start: baseStart,
        current_start: null,
        start_variance_days: null,
        start_variance_hours: null,
        baseline_finish: baseFinish,
        current_finish: null,
        finish_variance_days: null,
        finish_variance_hours: null,
        baseline_duration_hours: base.duration_hours,
        current_duration_hours: null,
        duration_variance_hours: null,
        baseline_total_float_hours: base.total_float_hours,
        current_total_float_hours: null,
        float_variance_hours: null,
        baseline_is_critical: base.is_critical,
        current_is_critical: null,
        criticality_change: base.is_critical ? "removed_critical" : "removed_non_critical",
        baseline_pct_value: base.pct_value,
        current_pct_value: null,
        progress_change_pct: null,
      });

      const isMilestone = (base.type && base.type.includes("milestone")) || base.duration_hours === 0;
      if (isMilestone) {
        milestonesComparison.push({
          activity_id: base.activity_id,
          code: base.code,
          name: base.name,
          baseline_date: baseFinish ?? baseStart,
          current_date: null,
          slippage_calendar_days: null,
          status: "removed",
          is_critical: base.is_critical,
        });
      }
    }
  }

  // Process added activities (in current schedule, not in baseline)
  let addedActivitiesCount = 0;
  for (const curr of currentActivities) {
    if (!matchedCurrActivityIds.has(curr.source_id)) {
      addedActivitiesCount++;
      const cpm = currCpmMap.get(curr.source_id);
      let isCrit = false;
      let totalFloat: number | null = null;
      if (currCritSource === "cpm_calculated") {
        isCrit = cpm?.isCritical ? true : false;
        totalFloat = cpm?.totalFloat ?? null;
      } else if (currCritSource === "primavera_provided") {
        isCrit =
          curr.source_is_critical !== null
            ? curr.source_is_critical
            : curr.source_total_float_hours !== null
              ? curr.source_total_float_hours <= 0
              : false;
        totalFloat = curr.source_total_float_hours ?? null;
      } else {
        isCrit = false;
        totalFloat = null;
      }
      if (isCrit) currentCriticalSet.add(curr.source_id);

      const currStart = curr.actual_start ?? curr.planned_start ?? null;
      const currFinish = curr.actual_finish ?? curr.planned_finish ?? null;

      activitiesComparison.push({
        activity_id: curr.source_id,
        code: curr.code,
        name: curr.name,
        type: curr.type,
        status: "added",
        baseline_start: null,
        current_start: currStart,
        start_variance_days: null,
        start_variance_hours: null,
        baseline_finish: null,
        current_finish: currFinish,
        finish_variance_days: null,
        finish_variance_hours: null,
        baseline_duration_hours: null,
        current_duration_hours: curr.duration_hours,
        duration_variance_hours: null,
        baseline_total_float_hours: null,
        current_total_float_hours: totalFloat,
        float_variance_hours: null,
        baseline_is_critical: null,
        current_is_critical: isCrit,
        criticality_change: isCrit ? "added_critical" : "added_non_critical",
        baseline_pct_value: null,
        current_pct_value: curr.pct_value,
        progress_change_pct: null,
      });

      const isMilestone = (curr.type && curr.type.includes("milestone")) || curr.duration_hours === 0;
      if (isMilestone) {
        milestonesComparison.push({
          activity_id: curr.source_id,
          code: curr.code,
          name: curr.name,
          baseline_date: null,
          current_date: currFinish ?? currStart,
          slippage_calendar_days: null,
          status: "added",
          is_critical: isCrit,
        });
      }
    }
  }

  // Critical path comparison
  const enteringCritical: Array<{ activity_id: string; code: string | null; name: string }> = [];
  const leavingCritical: Array<{ activity_id: string; code: string | null; name: string }> = [];

  for (const act of activitiesComparison) {
    if (act.criticality_change === "became_critical" || act.criticality_change === "added_critical") {
      enteringCritical.push({ activity_id: act.activity_id, code: act.code, name: act.name });
    } else if (act.criticality_change === "no_longer_critical" || act.criticality_change === "removed_critical") {
      leavingCritical.push({ activity_id: act.activity_id, code: act.code, name: act.name });
    }
  }

  const criticalPathChanged = enteringCritical.length > 0 || leavingCritical.length > 0;

  let criticalitySource: CriticalitySource = "none";
  let criticalitySourceNote = "";
  if (baseCritSource === "cpm_calculated" && currCritSource === "cpm_calculated") {
    criticalitySource = "cpm_calculated";
    criticalitySourceNote = "Criticality determined by deterministic internal CPM network calculation.";
  } else if (baseCritSource === "primavera_provided" || currCritSource === "primavera_provided") {
    criticalitySource = "primavera_provided";
    criticalitySourceNote =
      "Criticality preserved from Primavera source export (internal CPM pass bypassed due to circular dependencies).";
  } else {
    criticalitySource = "none";
    criticalitySourceNote =
      "Criticality unavailable: schedule network contains circular dependencies and source export carries no Primavera float/criticality flags.";
  }

  // Project finish dates & variances
  const baseFinishDate = baseline.planned_finish;
  const currFinishDate = currentSchedule?.planned_finish ?? null;
  const overallFinishVarDays = calculateVarianceDays(currFinishDate, baseFinishDate);

  let finishVarHours: number | null = null;
  if (currCpmResult.projectFinish !== null && baseline.cpm_project_finish_hours !== null) {
    finishVarHours = Math.round((currCpmResult.projectFinish - baseline.cpm_project_finish_hours) * 10) / 10;
  }

  const baselineLatestActivityFinish = baseline.latest_activity_finish ?? findLatestActivityFinish(baseActs);
  const currentLatestActivityFinish = findLatestActivityFinish(currentActivities);

  let latestActivityFinishVarDays: number | null = null;
  let latestActivityFinishVarHours: number | null = null;
  if (baselineLatestActivityFinish !== null && currentLatestActivityFinish !== null) {
    latestActivityFinishVarDays = calculateVarianceDays(currentLatestActivityFinish, baselineLatestActivityFinish);
    latestActivityFinishVarHours = calculateVarianceHours(currentLatestActivityFinish, baselineLatestActivityFinish);
  }

  let projectCompletionSource: ProjectCompletionSource = "none";
  if (baseFinishDate !== null && currFinishDate !== null) {
    projectCompletionSource = "project_header";
  } else if (baseline.cpm_project_finish_hours !== null && currCpmResult.projectFinish !== null) {
    projectCompletionSource = "cpm_calculated";
  } else if (baselineLatestActivityFinish !== null && currentLatestActivityFinish !== null) {
    projectCompletionSource = "latest_activity_finish";
  } else {
    projectCompletionSource = "none";
  }

  const removedActivitiesCount = baseActs.length - matchedCurrActivityIds.size;

  const criticalPathComparison: CriticalPathComparisonResult = {
    baseline_critical_activities: Array.from(baselineCriticalSet),
    current_critical_activities: Array.from(currentCriticalSet),
    activities_entering_critical_path: enteringCritical,
    activities_leaving_critical_path: leavingCritical,
    critical_path_changed: criticalPathChanged,
    baseline_project_finish_hours: baseline.cpm_project_finish_hours,
    current_project_finish_hours: currCpmResult.projectFinish ?? null,
    project_finish_variance_hours: finishVarHours,
    baseline_project_finish_date: baseFinishDate,
    current_project_finish_date: currFinishDate,
    project_finish_variance_days: overallFinishVarDays,
    criticality_source: criticalitySource,
    criticality_source_note: criticalitySourceNote,
  };

  const summary: ProjectDelaySummary = {
    baseline_id: baseline.id,
    baseline_name: baseline.name,
    current_upload_id: currentUpload.id,
    current_filename: currentUpload.filename,
    baseline_data_date: baseline.data_date,
    current_data_date: currentSchedule?.data_date ?? null,
    baseline_completion_date: baseFinishDate,
    current_projected_completion_date: currFinishDate,
    overall_completion_variance_days: overallFinishVarDays,
    overall_completion_variance_hours: finishVarHours,
    baseline_latest_activity_finish: baselineLatestActivityFinish,
    current_latest_activity_finish: currentLatestActivityFinish,
    latest_activity_finish_variance_days: latestActivityFinishVarDays,
    latest_activity_finish_variance_hours: latestActivityFinishVarHours,
    project_completion_source: projectCompletionSource,
    criticality_source: criticalitySource,
    criticality_source_note: criticalitySourceNote,
    total_activities_compared: matchedCurrActivityIds.size,
    total_baseline_activities: baseActs.length,
    total_current_activities: currentActivities.length,
    delayed_activities_count: delayedActivitiesCount,
    early_activities_count: earlyActivitiesCount,
    unchanged_activities_count: unchangedActivitiesCount,
    added_activities_count: addedActivitiesCount,
    removed_activities_count: removedActivitiesCount,
    newly_critical_count: newlyCriticalCount,
    no_longer_critical_count: noLongerCriticalCount,
    milestones_delayed_count: delayedMilestonesCount,
    total_milestones_compared: milestonesComparison.length,
    critical_path_changed: criticalPathChanged,
  };

  return {
    summary,
    critical_path: criticalPathComparison,
    milestones: milestonesComparison,
    activities: activitiesComparison,
  };
}
