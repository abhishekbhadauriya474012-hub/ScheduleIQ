// Metrics engine entrypoint (Phase 5). Loads persisted canonical schedule
// data for one upload and hands it to the CPM engine. Deliberately separate
// from Express routes (ARCHITECTURE.md: calculations never live in routes).
//
// Phase 5 status: ONLY CPM is implemented — the client's approved metrics
// formula table has not been received (PROJECT_STATUS.md blockers), so no
// business metric formula is implemented or invented here.
import { pool } from "../db/pool";
import { computeCpm, type CpmInput, type CpmIssue, type CpmResult } from "./cpm";

export async function loadCpmInput(uploadId: string): Promise<CpmInput> {
  // id-sorted reads: deterministic engine input regardless of storage order.
  const acts = await pool.query(
    `SELECT source_id, duration_hours, type FROM activities WHERE upload_id=$1 ORDER BY source_id`,
    [uploadId],
  );
  const rels = await pool.query(
    `SELECT source_id, predecessor_id, successor_id, type, lag_value, lag_unit
     FROM relationships WHERE upload_id=$1 ORDER BY source_id`,
    [uploadId],
  );
  return {
    activities: acts.rows.map((r) => ({ id: r.source_id, durationHours: r.duration_hours, type: r.type })),
    relationships: rels.rows.map((r) => ({
      id: r.source_id,
      predecessorId: r.predecessor_id,
      successorId: r.successor_id,
      type: r.type,
      lagValue: r.lag_value,
      lagUnit: r.lag_unit,
    })),
  };
}

export async function computeUploadCpm(uploadId: string): Promise<CpmResult> {
  const result = await computeCpm(await loadCpmInput(uploadId));
  // Phase 5 deferral surfacing: fields the canonical model captured but the
  // engine deliberately does NOT apply get per-upload structured issues, so
  // the deferral is visible in data (not just the static limitations list).
  // No behavior is inferred from any of these values.
  const [calDefs, calRefs, cstrs, remDurs, sched] = await Promise.all([
    pool.query(`SELECT count(*)::int AS n FROM calendars WHERE upload_id=$1`, [uploadId]),
    pool.query(`SELECT count(*)::int AS n FROM activities WHERE upload_id=$1 AND calendar_id IS NOT NULL`, [uploadId]),
    pool.query(`SELECT count(*)::int AS n FROM activities WHERE upload_id=$1 AND constraint_type_raw IS NOT NULL`, [uploadId]),
    pool.query(`SELECT count(*)::int AS n FROM activities WHERE upload_id=$1 AND remaining_duration_hours IS NOT NULL`, [uploadId]),
    pool.query(`SELECT data_date FROM schedules WHERE upload_id=$1`, [uploadId]),
  ]);
  const surfaced: CpmIssue[] = [];
  const calN = calDefs.rows[0].n;
  if (calN > 0 || calRefs.rows[0].n > 0) {
    surfaced.push({
      code: "calendars_not_applied",
      message: `${calN} calendar definition(s) captured, ${calRefs.rows[0].n} activity reference(s) — calendar-aware scheduling is not implemented (continuous-hours engine); dates are network times, not calendar dates`,
      entity: null,
    });
  }
  if (cstrs.rows[0].n > 0) {
    surfaced.push({
      code: "constraints_not_applied",
      message: `${cstrs.rows[0].n} activity constraint(s) captured as raw source values — constraint semantics are unverified and are not applied`,
      entity: null,
    });
  }
  if (remDurs.rows[0].n > 0) {
    surfaced.push({
      code: "progress_not_applied",
      message: `${remDurs.rows[0].n} remaining duration(s) captured — status/data-date cutoff scheduling is not implemented; planned durations drive the network`,
      entity: null,
    });
  }
  const dataDate = sched.rows[0]?.data_date ?? null;
  if (dataDate) {
    surfaced.push({
      code: "data_date_not_applied",
      message: `project data date ${dataDate} is recorded but no status cutoff is applied; early/late dates are network times from time zero`,
      entity: null,
    });
  }
  return { ...result, issues: [...result.issues, ...surfaced] };
}

export { computeCpm, CPM_ENGINE_VERSION } from "./cpm";
export type { CpmInput, CpmResult, CpmIssue, CpmActivityResult } from "./cpm";

// The limitations string is part of the API contract — keep it in one place.
// Phase 5: calendar definitions / constraints / remaining durations ARE
// captured (model v2) but deliberately NOT applied — wording reflects that.
export const METRICS_LIMITATIONS = [
  "CPM runs in continuous hours: calendar definitions (XER CALENDAR, clndr_data never parsed — proprietary field) and activity calendar references are captured but work/no-work calendars are not applied",
  "activity constraints are captured as raw source values (cstr_type/cstr_date) and are NOT applied — P6 constraint semantics are unverified (see docs/P6_COMPATIBILITY_SPEC.md)",
  "no data-date/status cutoff is applied; early/late dates are network times, not calendar dates",
  "only hour-denominated relationship lags are used; other units are skipped, never converted",
  "business metric formulas (SPI, CPI, variances, ...) are NOT implemented — the client-approved metrics formula table has not been received; no formula is invented (see PROJECT_STATUS.md blockers)",
];

/* ---------- admin-configured metrics (Phase 5 extension) ---------- */

import { compileFormula, evaluateFormula, FORMULA_ENGINE_VERSION, type FormulaError } from "./formulaEngine";
import { allowedVariableKeys, loadVariableValues } from "./formulaVariables";

export type MetricResult =
  | { key: string; status: "ok"; value: number; unit: string | null; decimal_precision: number; formula_version: number; formula_version_id: string; metric_id: string }
  | { key: string; status: "unavailable"; reason: string; metric_id: string };

/** Compute all ENABLED metrics that have a PUBLISHED formula version for one
 *  upload. Draft/approved-but-unpublished formulas can never appear here.
 *  Evaluation order follows declared metric dependencies; one metric's failure
 *  never crashes the others — it degrades to a structured unavailable result
 *  (and dependents see null, degrading the same way). */
export async function computeConfiguredMetrics(uploadId: string): Promise<MetricResult[]> {
  // Tenant scoping: only the upload's company metrics (plus read-only global
  // templates) are eligible — another company's published formulas can never
  // be evaluated here.
  const { rows } = await pool.query(
    `SELECT m.id, m.key, m.unit, m.decimal_precision, f.id AS version_id, f.version_number, f.expression
     FROM uploads u
     JOIN projects p ON p.id = u.project_id
     JOIN metric_definitions m ON (m.company_id = p.company_id OR m.company_id IS NULL)
     JOIN formula_versions f ON f.metric_id = m.id AND f.status = 'published'
     WHERE u.id = $1 AND m.enabled = true
     ORDER BY m.key`,
    [uploadId],
  );
  if (!rows.length) return [];
  // published version = highest version_number per metric (subquery keeps the join 1:1)
  const byMetric = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const prev = byMetric.get(row.id);
    if (!prev || row.version_number > prev.version_number) byMetric.set(row.id, row);
  }
  const metrics = [...byMetric.values()];

  // topological order over declared dependencies (cycles were prevented at
  // insert; a leftover cycle marks the involved metrics unavailable)
  const depsOf = new Map<string, string[]>();
  {
    const { rows: depRows } = await pool.query(`SELECT metric_id, depends_on FROM metric_dependencies`);
    for (const m of metrics) depsOf.set(m.id, []);
    for (const d of depRows) if (depsOf.has(d.metric_id) && depsOf.has(d.depends_on)) depsOf.get(d.metric_id)!.push(d.depends_on);
  }
  const ordered: typeof metrics = [];
  const remaining = new Map(depsOf);
  let progress = true;
  const visited = new Set<string>();
  while (remaining.size && progress) {
    progress = false;
    for (const [id, ds] of [...remaining]) {
      if (ds.every((d) => visited.has(d) || !remaining.has(d))) {
        ordered.push(byMetric.get(id)!);
        visited.add(id);
        remaining.delete(id);
        progress = true;
      }
    }
  }
  for (const id of remaining.keys()) ordered.push(byMetric.get(id)!); // cycle members: variables will resolve null

  const values = await loadVariableValues(uploadId);
  const results: MetricResult[] = [];
  for (const m of ordered) {
    const allowed = await allowedVariableKeys(m.id);
    const compiled = compileFormula(m.expression, allowed);
    if (!compiled.ok) {
      results.push({ key: m.key, status: "unavailable", reason: `formula v${m.version_number} failed validation: ${compiled.error.message}`, metric_id: m.id });
      values[m.key] = null;
      continue;
    }
    const evaluated = evaluateFormula(compiled.ast, values);
    if (!evaluated.ok) {
      results.push({ key: m.key, status: "unavailable", reason: `formula v${m.version_number} evaluation error: ${(evaluated.error as FormulaError).message}`, metric_id: m.id });
      values[m.key] = null;
      continue;
    }
    const v = evaluated.value;
    if (v === null || typeof v !== "number" || !Number.isFinite(v)) {
      results.push({ key: m.key, status: "unavailable", reason: v === null ? "missing input data" : "formula result is not a finite number", metric_id: m.id });
      values[m.key] = null;
      continue;
    }
    const factor = 10 ** m.decimal_precision;
    const rounded = Math.round(v * factor) / factor;
    results.push({
      key: m.key,
      status: "ok",
      value: rounded,
      unit: m.unit,
      decimal_precision: m.decimal_precision,
      formula_version: m.version_number,
      formula_version_id: m.version_id,
      metric_id: m.id,
    });
    values[m.key] = rounded; // dependents consume the rounded, published value
  }
  return results;
}

export { FORMULA_ENGINE_VERSION };
