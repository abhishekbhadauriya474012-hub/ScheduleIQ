// Registered formula variables (Phase 5 extension).
//
// EVERY variable here is computed from data the canonical model verifiably
// carries (activities + statuses + durations, plus CPM output). Cost/schedule
// percentile variables (EV, PV, AC, BAC) are deliberately NOT registered —
// no source data exists for them. The client formula sheet, when it arrives,
// drives any registry extension.
import { pool } from "../db/pool";

export const BASE_VARIABLES: Record<string, string> = {
  ActivityCount: "number of activities in the schedule",
  CompletedActivityCount: "activities with status 'completed'",
  InProgressActivityCount: "activities with status 'in_progress'",
  NotStartedActivityCount: "activities with status 'not_started'",
  PlannedDurationHours: "sum of activity planned durations (hours)",
  ProjectFinishHours: "CPM project finish (hours from time zero)",
  CriticalActivityCount: "activities with total float 0 per CPM",
};

/** Variable values for one upload's persisted canonical schedule. Missing
 *  inputs (e.g. no durations at all) yield null, never invented numbers. */
export async function loadVariableValues(uploadId: string): Promise<Record<string, number | null>> {
  const { rows } = await pool.query(
    `SELECT status, duration_hours FROM activities WHERE upload_id=$1`,
    [uploadId],
  );
  const count = (status: string | null) => rows.filter((r) => r.status === status).length;
  const durations = rows.map((r) => r.duration_hours as number | null).filter((d): d is number => d !== null);
  const values: Record<string, number | null> = {
    ActivityCount: rows.length,
    CompletedActivityCount: count("completed"),
    InProgressActivityCount: count("in_progress"),
    NotStartedActivityCount: count("not_started"),
    PlannedDurationHours: durations.length ? durations.reduce((a, b) => a + b, 0) : null,
    ProjectFinishHours: null,
    CriticalActivityCount: null,
  };
  // CPM-derived variables: failures (e.g. cycles) leave nulls — structured
  // unavailability, never a crash.
  try {
    const { computeUploadCpm } = await import("./metrics");
    const cpm = await computeUploadCpm(uploadId);
    if (cpm.ok && cpm.projectFinish !== null) {
      values.ProjectFinishHours = cpm.projectFinish;
      values.CriticalActivityCount = cpm.activities!.filter((a) => a.isCritical).length;
    }
  } catch {
    // leave nulls
  }
  return values;
}

/** Explicit variable registry for one metric: base variables + keys of the
 *  metrics it has DECLARED dependencies on (their published results feed in). */
export async function allowedVariableKeys(metricId: string): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT m.key FROM metric_dependencies d
     JOIN metric_definitions m ON m.id = d.depends_on
     WHERE d.metric_id = $1`,
    [metricId],
  );
  return [...Object.keys(BASE_VARIABLES), ...rows.map((r) => r.key)];
}

/** Insert a declared dependency, refusing cycles (DFS over the graph). */
export async function addDependency(metricId: string, dependsOn: string, userId: string): Promise<void> {
  if (metricId === dependsOn) throw Object.assign(new Error("a metric cannot depend on itself"), { code: "circular_dependency" });
  const { rows } = await pool.query(`SELECT metric_id, depends_on FROM metric_dependencies`);
  const edges = rows.map((r) => [r.metric_id, r.depends_on]);
  // walk downward from dependsOn following "X depends on Y" edges; reaching
  // metricId means metricId (transitively) depends on dependsOn → adding the
  // edge closes a cycle
  const stack = [dependsOn];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === metricId) throw Object.assign(new Error("adding this dependency would create a circular dependency"), { code: "circular_dependency" });
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const [from, to] of edges) if (from === cur) stack.push(to);
  }
  await pool.query(
    `INSERT INTO metric_dependencies (metric_id, depends_on, created_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
    [metricId, dependsOn, userId],
  );
}
