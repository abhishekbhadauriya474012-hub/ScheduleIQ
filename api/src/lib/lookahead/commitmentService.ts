import { pool } from "../../db/pool";
import {
  CommitmentStatus,
  LookaheadCommitment,
  ProjectTrade,
  VALID_VARIANCE_CATEGORIES,
  VarianceCategory,
  WeeklyWorkPlan,
} from "./types";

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

function getTodayDateOnly(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addCalendarDays(dateStr: string, days: number): string {
  const parts = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!parts) return getTodayDateOnly();
  const y = parseInt(parts[1], 10);
  const m = parseInt(parts[2], 10) - 1;
  const d = parseInt(parts[3], 10);
  const utcDate = new Date(Date.UTC(y, m, d + days));
  return `${utcDate.getUTCFullYear()}-${String(utcDate.getUTCMonth() + 1).padStart(2, "0")}-${String(utcDate.getUTCDate()).padStart(2, "0")}`;
}

export class CommitmentError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
  ) {
    super(message);
    this.name = "CommitmentError";
  }
}

/**
 * Validates allowed status transitions for commitments.
 */
function validateStatusTransition(current: CommitmentStatus, next: CommitmentStatus): void {
  if (current === next) return;

  const validTransitions: Record<CommitmentStatus, CommitmentStatus[]> = {
    committed: ["in_progress", "completed", "delayed", "cancelled"],
    in_progress: ["completed", "delayed", "cancelled"],
    delayed: ["completed", "cancelled"],
    completed: [], // Terminal
    cancelled: [], // Terminal
  };

  const allowed = validTransitions[current] || [];
  if (!allowed.includes(next)) {
    throw new CommitmentError(
      "invalid_status_transition",
      `Cannot transition commitment status from '${current}' to '${next}'`,
      400,
    );
  }
}

/**
 * 1. Trade Roster Management (CRUD)
 */
export async function getProjectTrades(
  projectId: string,
  companyId: string,
): Promise<ProjectTrade[]> {
  const { rows } = await pool.query(
    `SELECT pt.id, pt.company_id, pt.project_id, pt.name, pt.trade_code,
            pt.contact_name, pt.contact_email, pt.color, pt.created_at, pt.updated_at
     FROM project_trades pt
     JOIN projects p ON p.id = pt.project_id
     WHERE pt.project_id = $1 AND pt.company_id = $2
     ORDER BY pt.name ASC`,
    [projectId, companyId],
  );
  return rows;
}

export async function createProjectTrade(
  projectId: string,
  companyId: string,
  data: {
    name: string;
    trade_code?: string | null;
    contact_name?: string | null;
    contact_email?: string | null;
    color?: string | null;
  },
): Promise<ProjectTrade> {
  const name = data.name?.trim();
  if (!name) {
    throw new CommitmentError("missing_trade_name", "Trade name is required", 400);
  }

  // Verify project ownership
  const { rows: projRows } = await pool.query(
    `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
    [projectId, companyId],
  );
  if (projRows.length === 0) {
    throw new CommitmentError("project_not_found", "Project not found or unauthorized", 404);
  }

  const { rows } = await pool.query(
    `INSERT INTO project_trades (company_id, project_id, name, trade_code, contact_name, contact_email, color)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (project_id, name) DO UPDATE
     SET trade_code = EXCLUDED.trade_code,
         contact_name = EXCLUDED.contact_name,
         contact_email = EXCLUDED.contact_email,
         color = EXCLUDED.color,
         updated_at = NOW()
     RETURNING id, company_id, project_id, name, trade_code, contact_name, contact_email, color, created_at, updated_at`,
    [
      companyId,
      projectId,
      name,
      data.trade_code?.trim() || null,
      data.contact_name?.trim() || null,
      data.contact_email?.trim() || null,
      data.color || "#3B82F6",
    ],
  );
  return rows[0];
}

export async function deleteProjectTrade(
  tradeId: string,
  projectId: string,
  companyId: string,
): Promise<void> {
  const { rowCount } = await pool.query(
    `DELETE FROM project_trades WHERE id = $1 AND project_id = $2 AND company_id = $3`,
    [tradeId, projectId, companyId],
  );
  if (!rowCount) {
    throw new CommitmentError("trade_not_found", "Trade not found", 404);
  }
}

/**
 * 2. Weekly Work Plan Management
 */
export async function getWeeklyWorkPlans(
  projectId: string,
  companyId: string,
): Promise<WeeklyWorkPlan[]> {
  const { rows } = await pool.query(
    `SELECT wwp.id, wwp.company_id, wwp.project_id, wwp.upload_id,
            wwp.plan_week_start, wwp.plan_week_end, wwp.status, wwp.notes,
            wwp.created_by, wwp.created_at, wwp.updated_at,
            COUNT(lc.id)::int AS total_commitments,
            COUNT(lc.id) FILTER (WHERE lc.status = 'completed')::int AS completed,
            COUNT(lc.id) FILTER (WHERE lc.status = 'delayed')::int AS delayed,
            COUNT(lc.id) FILTER (WHERE lc.status = 'in_progress')::int AS in_progress,
            COUNT(lc.id) FILTER (WHERE lc.status = 'cancelled')::int AS cancelled,
            COUNT(lc.id) FILTER (WHERE lc.status = 'completed' AND lc.completed_date IS NOT NULL AND lc.completed_date <= lc.committed_date)::int AS on_time_completed
     FROM weekly_work_plans wwp
     LEFT JOIN lookahead_commitments lc ON lc.work_plan_id = wwp.id
     WHERE wwp.project_id = $1 AND wwp.company_id = $2
     GROUP BY wwp.id
     ORDER BY wwp.plan_week_start DESC`,
    [projectId, companyId],
  );

  return rows.map((r) => {
    const total = Number(r.total_commitments);
    const cancelled = Number(r.cancelled);
    const completed = Number(r.completed);
    const onTime = Number(r.on_time_completed);
    const net = total - cancelled;

    const ppc = net > 0 ? Math.round((completed / net) * 1000) / 10 : null;
    const onTimeRate = net > 0 ? Math.round((onTime / net) * 1000) / 10 : null;

    return {
      id: r.id,
      company_id: r.company_id,
      project_id: r.project_id,
      upload_id: r.upload_id,
      plan_week_start: parseDateOnly(r.plan_week_start)!,
      plan_week_end: parseDateOnly(r.plan_week_end)!,
      status: r.status,
      notes: r.notes,
      created_by: r.created_by,
      created_at: r.created_at,
      updated_at: r.updated_at,
      metrics: {
        total_commitments: total,
        completed,
        delayed: Number(r.delayed),
        in_progress: Number(r.in_progress),
        cancelled,
        on_time_completed: onTime,
        ppc,
        on_time_rate: onTimeRate,
      },
    };
  });
}

export async function createWeeklyWorkPlan(
  projectId: string,
  companyId: string,
  userId: string | null,
  data: {
    upload_id: string;
    plan_week_start: string;
    plan_week_end?: string;
    notes?: string | null;
  },
): Promise<WeeklyWorkPlan> {
  const weekStart = parseDateOnly(data.plan_week_start);
  if (!weekStart) {
    throw new CommitmentError("invalid_date", "Valid plan_week_start (YYYY-MM-DD) is required", 400);
  }

  let weekEnd = parseDateOnly(data.plan_week_end);
  if (!weekEnd) {
    weekEnd = addCalendarDays(weekStart, 6);
  }

  // Verify project & upload consistency
  const { rows: upRows } = await pool.query(
    `SELECT u.id FROM uploads u
     JOIN projects p ON p.id = u.project_id
     WHERE u.id = $1 AND u.project_id = $2 AND p.company_id = $3`,
    [data.upload_id, projectId, companyId],
  );
  if (upRows.length === 0) {
    throw new CommitmentError(
      "upload_not_found",
      "Upload does not belong to this project and company",
      404,
    );
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO weekly_work_plans (company_id, project_id, upload_id, plan_week_start, plan_week_end, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, company_id, project_id, upload_id, plan_week_start, plan_week_end, status, notes, created_by, created_at, updated_at`,
      [companyId, projectId, data.upload_id, weekStart, weekEnd, data.notes || null, userId],
    );

    const r = rows[0];
    return {
      id: r.id,
      company_id: r.company_id,
      project_id: r.project_id,
      upload_id: r.upload_id,
      plan_week_start: parseDateOnly(r.plan_week_start)!,
      plan_week_end: parseDateOnly(r.plan_week_end)!,
      status: r.status,
      notes: r.notes,
      created_by: r.created_by,
      created_at: r.created_at,
      updated_at: r.updated_at,
      metrics: {
        total_commitments: 0,
        completed: 0,
        delayed: 0,
        in_progress: 0,
        cancelled: 0,
        on_time_completed: 0,
        ppc: null,
        on_time_rate: null,
      },
    };
  } catch (err: any) {
    if (err?.code === "23505") {
      throw new CommitmentError(
        "duplicate_work_plan",
        `A weekly work plan already exists for week starting ${weekStart}`,
        409,
      );
    }
    throw err;
  }
}

/**
 * 3. Commitments Management
 */
export async function getPlanCommitments(
  planId: string,
  projectId: string,
  companyId: string,
): Promise<LookaheadCommitment[]> {
  // Verify plan belongs to project & company
  const { rows: planRows } = await pool.query(
    `SELECT id FROM weekly_work_plans WHERE id = $1 AND project_id = $2 AND company_id = $3`,
    [planId, projectId, companyId],
  );
  if (planRows.length === 0) {
    throw new CommitmentError("work_plan_not_found", "Weekly work plan not found", 404);
  }

  const { rows } = await pool.query(
    `SELECT lc.id, lc.company_id, lc.work_plan_id, lc.project_id, lc.upload_id,
            lc.activity_source_id, lc.trade_id,
            COALESCE(pt.name, lc.snapshot_trade_name) AS trade_name,
            pt.color AS trade_color,
            lc.snapshot_trade_name, lc.snapshot_trade_code,
            lc.snapshot_activity_code, lc.snapshot_activity_name,
            lc.snapshot_planned_start, lc.snapshot_planned_finish,
            lc.snapshot_is_critical,
            lc.committed_date, lc.status, lc.completed_date,
            lc.variance_category, lc.variance_notes,
            lc.created_at, lc.updated_at
     FROM lookahead_commitments lc
     LEFT JOIN project_trades pt ON pt.id = lc.trade_id
     WHERE lc.work_plan_id = $1 AND lc.company_id = $2
     ORDER BY lc.committed_date ASC, lc.snapshot_activity_code ASC`,
    [planId, companyId],
  );

  return rows.map((r) => ({
    id: r.id,
    company_id: r.company_id,
    work_plan_id: r.work_plan_id,
    project_id: r.project_id,
    upload_id: r.upload_id,
    activity_source_id: r.activity_source_id,
    trade_id: r.trade_id,
    trade_name: r.trade_name,
    trade_color: r.trade_color,
    snapshot_trade_name: r.snapshot_trade_name,
    snapshot_trade_code: r.snapshot_trade_code,
    snapshot_activity_code: r.snapshot_activity_code,
    snapshot_activity_name: r.snapshot_activity_name,
    snapshot_planned_start: parseDateOnly(r.snapshot_planned_start),
    snapshot_planned_finish: parseDateOnly(r.snapshot_planned_finish),
    snapshot_is_critical: Boolean(r.snapshot_is_critical),
    committed_date: parseDateOnly(r.committed_date)!,
    status: r.status,
    completed_date: parseDateOnly(r.completed_date),
    variance_category: r.variance_category,
    variance_notes: r.variance_notes,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

export async function addCommitmentsToPlan(
  planId: string,
  projectId: string,
  companyId: string,
  items: Array<{
    activity_source_id: string;
    trade_id?: string | null;
    committed_date: string;
  }>,
): Promise<LookaheadCommitment[]> {
  if (!items || items.length === 0) {
    return [];
  }

  // 1. Verify plan exists, is active, and matches project/company
  const { rows: planRows } = await pool.query(
    `SELECT id, upload_id, status FROM weekly_work_plans
     WHERE id = $1 AND project_id = $2 AND company_id = $3`,
    [planId, projectId, companyId],
  );
  if (planRows.length === 0) {
    throw new CommitmentError("work_plan_not_found", "Weekly work plan not found", 404);
  }
  const plan = planRows[0];
  if (plan.status !== "active") {
    throw new CommitmentError("plan_closed", `Cannot add commitments to a ${plan.status} work plan`, 400);
  }

  // 2. Validate trades if supplied and cache trade details
  const tradeIds = Array.from(new Set(items.map((i) => i.trade_id).filter(Boolean))) as string[];
  const tradeMap = new Map<string, { id: string; name: string; trade_code: string | null }>();
  if (tradeIds.length > 0) {
    const { rows: tradeRows } = await pool.query(
      `SELECT id, name, trade_code FROM project_trades
       WHERE id = ANY($1::uuid[]) AND project_id = $2 AND company_id = $3`,
      [tradeIds, projectId, companyId],
    );
    if (tradeRows.length !== tradeIds.length) {
      throw new CommitmentError("invalid_trade", "One or more trades do not belong to this project and company", 400);
    }
    for (const t of tradeRows) {
      tradeMap.set(t.id, t);
    }
  }

  // 3. Fetch source activities to freeze historical snapshots
  const actIds = items.map((i) => i.activity_source_id);
  const { rows: actRows } = await pool.query(
    `SELECT source_id, code, name, planned_start, planned_finish, source_is_critical
     FROM activities
     WHERE upload_id = $1 AND source_id = ANY($2::text[])`,
    [plan.upload_id, actIds],
  );
  const actMap = new Map(actRows.map((a) => [a.source_id, a]));

  const client = await pool.connect();
  const createdCommitments: LookaheadCommitment[] = [];

  try {
    await client.query("BEGIN");

    for (const item of items) {
      const act = actMap.get(item.activity_source_id);
      if (!act) {
        throw new CommitmentError(
          "activity_not_found",
          `Activity '${item.activity_source_id}' does not exist in upload ${plan.upload_id}`,
          400,
        );
      }

      const commDate = parseDateOnly(item.committed_date);
      if (!commDate) {
        throw new CommitmentError("invalid_date", "Valid committed_date is required", 400);
      }

      const trade = item.trade_id ? tradeMap.get(item.trade_id) : null;

      try {
        const { rows } = await client.query(
          `INSERT INTO lookahead_commitments (
             company_id, work_plan_id, project_id, upload_id, activity_source_id, trade_id,
             snapshot_trade_name, snapshot_trade_code,
             snapshot_activity_code, snapshot_activity_name, snapshot_planned_start,
             snapshot_planned_finish, snapshot_is_critical, committed_date, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'committed')
           RETURNING *`,
          [
            companyId,
            planId,
            projectId,
            plan.upload_id,
            act.source_id,
            item.trade_id || null,
            trade?.name || null,
            trade?.trade_code || null,
            act.code,
            act.name,
            parseDateOnly(act.planned_start),
            parseDateOnly(act.planned_finish),
            Boolean(act.source_is_critical),
            commDate,
          ],
        );

        const r = rows[0];
        createdCommitments.push({
          id: r.id,
          company_id: r.company_id,
          work_plan_id: r.work_plan_id,
          project_id: r.project_id,
          upload_id: r.upload_id,
          activity_source_id: r.activity_source_id,
          trade_id: r.trade_id,
          trade_name: trade?.name || null,
          snapshot_trade_name: r.snapshot_trade_name,
          snapshot_trade_code: r.snapshot_trade_code,
          snapshot_activity_code: r.snapshot_activity_code,
          snapshot_activity_name: r.snapshot_activity_name,
          snapshot_planned_start: parseDateOnly(r.snapshot_planned_start),
          snapshot_planned_finish: parseDateOnly(r.snapshot_planned_finish),
          snapshot_is_critical: Boolean(r.snapshot_is_critical),
          committed_date: parseDateOnly(r.committed_date)!,
          status: r.status,
          completed_date: null,
          variance_category: null,
          variance_notes: null,
          created_at: r.created_at,
          updated_at: r.updated_at,
        });
      } catch (err: any) {
        if (err?.code === "23505") {
          throw new CommitmentError(
            "duplicate_commitment",
            `Activity '${act.code || act.source_id}' is already committed in this work plan`,
            409,
          );
        }
        throw err;
      }
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return createdCommitments;

  return createdCommitments;
}

export async function updateCommitmentStatus(
  commitmentId: string,
  projectId: string,
  companyId: string,
  update: {
    status?: CommitmentStatus;
    completed_date?: string | null;
    variance_category?: VarianceCategory | null;
    variance_notes?: string | null;
    trade_id?: string | null;
    committed_date?: string;
  },
): Promise<LookaheadCommitment> {
  // Fetch existing commitment
  const { rows: existingRows } = await pool.query(
    `SELECT * FROM lookahead_commitments
     WHERE id = $1 AND project_id = $2 AND company_id = $3`,
    [commitmentId, projectId, companyId],
  );
  if (existingRows.length === 0) {
    throw new CommitmentError("commitment_not_found", "Commitment not found", 404);
  }
  const current = existingRows[0];

  const targetStatus: CommitmentStatus = update.status || current.status;

  // Validate state transition
  validateStatusTransition(current.status, targetStatus);

  // Validate variance requirement if delayed
  let varianceCat: VarianceCategory | null = current.variance_category;
  if (targetStatus === "delayed") {
    const candidateCat = update.variance_category || current.variance_category;
    if (!candidateCat || !VALID_VARIANCE_CATEGORIES.includes(candidateCat)) {
      throw new CommitmentError(
        "missing_variance_category",
        `A valid variance_category (${VALID_VARIANCE_CATEGORIES.join(", ")}) is required when status is 'delayed'`,
        400,
      );
    }
    varianceCat = candidateCat;
  } else if (targetStatus === "completed" || targetStatus === "in_progress") {
    if (update.variance_category === null) {
      varianceCat = null;
    }
  }

  // Handle completed date
  let completedDate: string | null = current.completed_date ? parseDateOnly(current.completed_date) : null;
  if (targetStatus === "completed") {
    completedDate = parseDateOnly(update.completed_date) || completedDate || getTodayDateOnly();
  } else if (targetStatus === "in_progress" || targetStatus === "committed") {
    completedDate = null;
  }

  // Validate trade if updated
  let tradeId = current.trade_id;
  let snapshotTradeName = current.snapshot_trade_name;
  let snapshotTradeCode = current.snapshot_trade_code;
  if (update.trade_id !== undefined) {
    if (update.trade_id) {
      const { rows: tRows } = await pool.query(
        `SELECT id, name, trade_code FROM project_trades WHERE id = $1 AND project_id = $2 AND company_id = $3`,
        [update.trade_id, projectId, companyId],
      );
      if (tRows.length === 0) {
        throw new CommitmentError("invalid_trade", "Trade not found", 400);
      }
      tradeId = update.trade_id;
      snapshotTradeName = tRows[0].name;
      snapshotTradeCode = tRows[0].trade_code;
    } else {
      tradeId = null;
      snapshotTradeName = null;
      snapshotTradeCode = null;
    }
  }

  const committedDate = update.committed_date ? parseDateOnly(update.committed_date) : parseDateOnly(current.committed_date);

  const { rows } = await pool.query(
    `UPDATE lookahead_commitments
     SET status = $1,
         completed_date = $2,
         variance_category = $3,
         variance_notes = COALESCE($4, variance_notes),
         trade_id = $5,
         snapshot_trade_name = $6,
         snapshot_trade_code = $7,
         committed_date = COALESCE($8, committed_date),
         updated_at = NOW()
     WHERE id = $9 AND project_id = $10 AND company_id = $11
     RETURNING *`,
    [
      targetStatus,
      completedDate,
      varianceCat,
      update.variance_notes !== undefined ? update.variance_notes : current.variance_notes,
      tradeId,
      snapshotTradeName,
      snapshotTradeCode,
      committedDate,
      commitmentId,
      projectId,
      companyId,
    ],
  );

  const r = rows[0];
  return {
    id: r.id,
    company_id: r.company_id,
    work_plan_id: r.work_plan_id,
    project_id: r.project_id,
    upload_id: r.upload_id,
    activity_source_id: r.activity_source_id,
    trade_id: r.trade_id,
    snapshot_trade_name: r.snapshot_trade_name,
    snapshot_trade_code: r.snapshot_trade_code,
    snapshot_activity_code: r.snapshot_activity_code,
    snapshot_activity_name: r.snapshot_activity_name,
    snapshot_planned_start: parseDateOnly(r.snapshot_planned_start),
    snapshot_planned_finish: parseDateOnly(r.snapshot_planned_finish),
    snapshot_is_critical: Boolean(r.snapshot_is_critical),
    committed_date: parseDateOnly(r.committed_date)!,
    status: r.status,
    completed_date: parseDateOnly(r.completed_date),
    variance_category: r.variance_category,
    variance_notes: r.variance_notes,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}
