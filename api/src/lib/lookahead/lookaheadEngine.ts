import { pool } from "../../db/pool";
import { loadScheduleAnalyticsData } from "../analytics/loader";
import { evaluateActivityReadiness } from "./readiness";
import {
  LookaheadActivity,
  LookaheadWindowResult,
} from "./types";

function addDays(dateStr: string, days: number): string {
  const parts = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!parts) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
  const y = parseInt(parts[1], 10);
  const m = parseInt(parts[2], 10) - 1;
  const d = parseInt(parts[3], 10);
  const utcDate = new Date(Date.UTC(y, m, d + days));
  return `${utcDate.getUTCFullYear()}-${String(utcDate.getUTCMonth() + 1).padStart(2, "0")}-${String(utcDate.getUTCDate()).padStart(2, "0")}`;
}

function parseDateOnly(dateStr?: string | Date | null): string | null {
  if (!dateStr) return null;
  if (dateStr instanceof Date) {
    const y = dateStr.getFullYear();
    const m = String(dateStr.getMonth() + 1).padStart(2, "0");
    const d = String(dateStr.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof dateStr === "string") {
    const match = dateStr.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
  }
  return null;
}

/**
 * Extracts a rolling lookahead window from an upload with CPM annotations,
 * predecessor readiness evaluations, and weekly groupings.
 */
export async function generateRollingLookahead(
  projectId: string,
  uploadId: string,
  companyId: string,
  windowDays = 21,
): Promise<LookaheadWindowResult> {
  const validDays = Math.max(7, Math.min(60, windowDays));

  // 1. Load context with verified tenant isolation
  const ctx = await loadScheduleAnalyticsData(projectId, uploadId, companyId);
  const { activities, activitiesById, schedule } = ctx;

  // 2. Determine anchor date (schedule data date, planned start, or today)
  let anchorDate = parseDateOnly(schedule?.data_date);
  if (!anchorDate) {
    anchorDate = parseDateOnly(schedule?.planned_start) || new Date().toISOString().slice(0, 10);
  }

  const windowStart = anchorDate;
  const windowEnd = addDays(windowStart, validDays);
  const windowStartTime = new Date(windowStart).getTime();
  const windowEndTime = new Date(windowEnd).getTime();

  // 3. Fetch existing commitments and trade assignments for this upload
  const { rows: commitmentRows } = await pool.query(
    `SELECT lc.id, lc.work_plan_id, lc.activity_source_id, lc.trade_id,
            lc.status, lc.committed_date, lc.completed_date, lc.variance_category,
            pt.name AS trade_name, pt.color AS trade_color
     FROM lookahead_commitments lc
     JOIN weekly_work_plans wwp ON wwp.id = lc.work_plan_id
     LEFT JOIN project_trades pt ON pt.id = lc.trade_id
     WHERE lc.company_id = $1 AND lc.project_id = $2 AND lc.upload_id = $3
       AND wwp.status = 'active'`,
    [companyId, projectId, uploadId],
  );

  const commitmentByAct = new Map<string, any>();
  for (const c of commitmentRows) {
    commitmentByAct.set(c.activity_source_id, c);
  }

  // 4. Filter activities falling in the lookahead window
  const windowActivities: LookaheadActivity[] = [];
  let criticalCount = 0;
  let nearCriticalCount = 0;
  let blockedCount = 0;
  let unverifiableCount = 0;

  for (const act of activities) {
    const actStart = parseDateOnly(act.planned_start) || parseDateOnly(act.actual_start) || windowStart;
    const actFinish = parseDateOnly(act.planned_finish) || parseDateOnly(act.actual_finish) || actStart;

    const actStartTime = new Date(actStart).getTime();
    const actFinishTime = new Date(actFinish).getTime();

    // Check if activity was completed BEFORE window start
    const actualFinishDate = parseDateOnly(act.actual_finish);
    if (actualFinishDate && new Date(actualFinishDate).getTime() < windowStartTime) {
      continue;
    }
    if (act.status === "completed" && actFinishTime < windowStartTime) {
      continue;
    }

    // Check intersection with [windowStartTime, windowEndTime]
    const intersects = actStartTime <= windowEndTime && actFinishTime >= windowStartTime;
    if (!intersects) {
      continue;
    }

    // Evaluate Predecessor Readiness
    const readiness = evaluateActivityReadiness(act, activitiesById, schedule?.data_date);

    const isNearCritical =
      !act.is_critical &&
      typeof act.total_float_hours === "number" &&
      act.total_float_hours > 0 &&
      act.total_float_hours <= 40;

    const isMilestone =
      act.type === "milestone" ||
      act.type === "start_milestone" ||
      act.type === "finish_milestone" ||
      act.duration_hours === 0;

    if (act.is_critical) criticalCount++;
    if (isNearCritical) nearCriticalCount++;
    if (readiness.status === "BLOCKED") blockedCount++;
    if (readiness.status === "UNVERIFIABLE") unverifiableCount++;

    // Calculate Week Number (1-indexed, 7 days per week)
    const effectiveStart = Math.max(windowStartTime, actStartTime);
    const dayDiff = Math.max(0, Math.floor((effectiveStart - windowStartTime) / (1000 * 60 * 60 * 24)));
    const weekNum = Math.min(Math.ceil(validDays / 7), Math.floor(dayDiff / 7) + 1);

    const existingCommitment = commitmentByAct.get(act.source_id);

    windowActivities.push({
      source_id: act.source_id,
      code: act.code,
      name: act.name,
      type: act.type,
      status: act.status,
      planned_start: act.planned_start,
      planned_finish: act.planned_finish,
      actual_start: act.actual_start,
      actual_finish: act.actual_finish,
      duration_hours: act.duration_hours,
      total_float_hours: act.total_float_hours,
      free_float_hours: act.free_float_hours,
      is_critical: act.is_critical,
      is_near_critical: isNearCritical,
      is_milestone: isMilestone,
      readiness,
      week_number: weekNum,
      assigned_trade_id: existingCommitment?.trade_id ?? null,
      assigned_trade_name: existingCommitment?.trade_name ?? null,
      assigned_trade_color: existingCommitment?.trade_color ?? null,
      active_commitment: existingCommitment
        ? {
            id: existingCommitment.id,
            work_plan_id: existingCommitment.work_plan_id,
            status: existingCommitment.status,
            committed_date: parseDateOnly(existingCommitment.committed_date)!,
            completed_date: parseDateOnly(existingCommitment.completed_date),
            variance_category: existingCommitment.variance_category,
          }
        : null,
    });
  }

  // 5. Partition into weekly buckets
  const totalWeeks = Math.ceil(validDays / 7);
  const weeks: LookaheadWindowResult["weeks"] = [];

  for (let w = 1; w <= totalWeeks; w++) {
    const wStart = addDays(windowStart, (w - 1) * 7);
    const wEnd = addDays(windowStart, Math.min(validDays, w * 7));
    const actsInWeek = windowActivities.filter((a) => a.week_number === w);

    weeks.push({
      week_number: w,
      week_start: wStart,
      week_end: wEnd,
      activities: actsInWeek,
    });
  }

  return {
    project_id: projectId,
    upload_id: uploadId,
    data_date: anchorDate,
    window_days: validDays,
    window_start: windowStart,
    window_end: windowEnd,
    total_activities_in_window: windowActivities.length,
    critical_activities_count: criticalCount,
    near_critical_activities_count: nearCriticalCount,
    blocked_activities_count: blockedCount,
    unverifiable_readiness_count: unverifiableCount,
    weeks,
  };
}
