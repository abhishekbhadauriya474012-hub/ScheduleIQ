// Primavera-style .xer parser (Checkpoint 4.2.1).
//
// Format contract (approved plan §B):
// - Raw UTF-8 text; tab-delimited fields; NO quoting and NO escape processing
//   anywhere in the format — values cannot contain tabs.
// - First line must be ERMHDR (10 fields incl. the literal "ERMHDR").
// - "\t%T\tNAME" opens a table, "\t%F\t..." declares that table's columns
//   (field map is rebuilt per file — dynamic mapping, never positional),
//   "\t%R\t..." is one row, "%E" end-of-table is OPTIONAL.
// - Exact field-count equality per row; short/long rows are structured errors,
//   never silently shifted fields.
// - EOF semantics: EOF is a normal table boundary. Truncated (error) only when
//   a row line or a table head is left unusable; otherwise the honest outcome
//   is a warning (eof_without_marker / empty_table), since a no-%E export is
//   indistinguishable from a cut file by structure alone.
import { normalizeNumber, normalizeTimestamp, bySourceId, ParseIssue, ParseResult, Schedule, SCHEMA_VERSION } from "./model";

const MAX_ROWS_DEFAULT = 100_000;
const MB = 1024 * 1024;
const MAX_BYTES_DEFAULT = Number(process.env.UPLOAD_MAX_MB ?? 50) * MB;


const STATUS_MAP: Record<string, "completed" | "in_progress" | "not_started"> = {
  TK_Complete: "completed",
  TK_Active: "in_progress",
  TK_NotStart: "not_started",
};
const PRED_TYPE_MAP: Record<string, "FS" | "SS" | "FF" | "SF"> = {
  PR_FS: "FS", PR_SS: "SS", PR_FF: "FF", PR_SF: "SF",
};

type Table = { name: string; fields: string[] | null; rows: { values: string[]; line: number }[] };
type ParserState = { current: Table | null };

export type XerParseOptions = { maxBytes?: number; /** GLOBAL record cap across all tables (incl. unknown ones). */ maxRows?: number };

export function parseXer(input: Uint8Array, opts: XerParseOptions = {}): ParseResult {
  const maxBytes = opts.maxBytes ?? MAX_BYTES_DEFAULT;
  const maxRows = opts.maxRows ?? MAX_ROWS_DEFAULT;
  const issues: ParseIssue[] = [];
  const error = (code: string, message: string, entity: string | null = null, line: number | null = null) =>
    issues.push({ severity: "error", code, message, entity, line });
  const warn = (code: string, message: string, entity: string | null = null, line: number | null = null) =>
    issues.push({ severity: "warning", code, message, entity, line });

  let bytes = input;
  if (bytes.length > maxBytes) {
    error("too_large", `XER exceeds the ${Math.round(maxBytes / MB)} MB limit (${bytes.length} bytes)`, null, null);
    return { ok: false, schedule: null, issues };
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3); // BOM: strip, content otherwise untouched
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    error("general_parse_error", "file is not valid UTF-8; XER files are UTF-8 text", null, null);
    return { ok: false, schedule: null, issues };
  }

  // EOL support: exactly CRLF or LF (both accepted); a mix of both is a
  // warning. Normalization is unconditional — only the warning is conditional.
  const hasCRLF = /\r\n/.test(text);
  const hasLoneLF = /(^|[^\r])\n/.test(text);
  const hasLoneCR = /\r(?!\n)/.test(text);
  if (hasCRLF && (hasLoneLF || hasLoneCR)) {
    warn("mixed_eol", "file mixes CRLF and lone CR/LF line endings — parsed, but the export producer may be unstable", null, null);
  }
  text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop(); // trailing newline is not a record

  /* ---------- ERMHDR ---------- */
  if (lines[0] !== undefined && !lines[0].startsWith("ERMHDR")) {
    error("invalid_header", "file does not start with an ERMHDR line", null, 1);
    return { ok: false, schedule: null, issues };
  }
  if (lines[0] === undefined) {
    error("truncated", "file is empty after line-ending normalization", null, 1);
    return { ok: false, schedule: null, issues };
  }
  const hdr = lines[0].split("\t");
  if (hdr.length < 10) {
    error("invalid_header", `ERMHDR has ${hdr.length} fields; at least 10 are required`, null, 1);
    return { ok: false, schedule: null, issues };
  }
  const version = /^[1-9]\d*\.(\d+)$/.exec(hdr[1] ?? "");
  if (!version) {
    error("invalid_header", `ERMHDR version "${hdr[1]}" is not a P6-style x.y version`, null, 1);
    return { ok: false, schedule: null, issues };
  }
  if (hdr[1].split(".")[0] !== "19") {
    // Fields are still parsed dynamically — another major may work, but it has
    // never been verified against any real file, so it stays a warning, never a claim.
    warn("unsupported_version", `export version ${hdr[1]} has never been verified (only 19.x has); continuing with dynamic field mapping`, null, 1);
  }

  /* ---------- %T/%F/%R/%E scan ---------- */
  const tables = new Map<string, Table>();
  const state: ParserState = { current: null };
  let rowsSeen = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === "") continue;
    const s = line[0] === "\t" ? line.slice(1) : line;
    if (s.startsWith("%T\t")) {
      const name = s.split("\t")[1];
      let t = tables.get(name);
      if (!t) tables.set(name, (t = { name, fields: null, rows: [] }));
      state.current = t;
      
    } else if (s.startsWith("%F")) {
      if (!state.current) {
        error("unknown_row", `%F outside any %T table`, null, i + 1);
        continue;
      }
      const fields = s.split("\t").slice(1);
      if (state.current.fields && state.current.fields.join("\t") !== fields.join("\t")) {
        warn("empty_table", `redeclared %F differs from a previous block of table ${state.current.name}`, state.current.name, i + 1);
      }
      state.current.fields = fields;
      
    } else if (s.startsWith("%R")) {
      if (!state.current) {
        error("unknown_row", "row (%R) outside any %T table", null, i + 1);
        continue;
      }
      if (!state.current.fields) {
        error("unknown_row", `row before %F field map in table ${state.current.name}`, state.current.name, i + 1);
        continue;
      }
      const v = s.split("\t").slice(1);
      if (v.length < state.current.fields.length) {
        error("short_row", `row has ${v.length} fields; %F of table ${state.current.name} declares ${state.current.fields.length}`, state.current.name, i + 1);
        continue;
      }
      if (v.length > state.current.fields.length) {
        error("long_row", `row has ${v.length} fields; %F of table ${state.current.name} declares ${state.current.fields.length}`, state.current.name, i + 1);
        continue;
      }
      state.current.rows.push({ values: v, line: i + 1 });
      // GLOBAL record cap: counts every %R row in every table — known, unknown
      // or unmodeled — so no table can bypass the limit by spreading rows out.
      rowsSeen++;
      if (rowsSeen > maxRows) {
        error("too_many_entities", `file exceeds the ${maxRows}-record limit (${rowsSeen} records)`, state.current.name, i + 1);
        return { ok: false, schedule: null, issues };
      }
    } else if (s.startsWith("%E")) {
      state.current = null;
    } else {
      error("unknown_row", `unrecognized line: '${s.slice(0, 40)}'`, null, i + 1);
    }
  }
  /* ---------- EOF semantics (approved §1) ---------- */
  if (state.current) {
    if (!state.current.fields) error("truncated", `table ${state.current.name} ends without a %F field map`, state.current.name, null);
    else if (state.current.rows.length === 0) warn("empty_table", `table ${state.current.name} ends with a field map and no rows`, state.current.name, null);
    else warn("eof_without_marker", `file ends while table ${state.current.name} is open and unreachable by any %E marker — treated as the end of the table`, state.current.name, null);
  }
  for (const [table, severity] of [
    ["PROJECT", "error"],
    ["PROJWBS", "warning"],
    ["TASK", "warning"],
    ["TASKPRED", "warning"],
    ["CURRTYPE", "warning"],
    ["CALENDAR", "warning"],
  ] as const) {
    if (!tables.has(table)) {
      const msg = `table ${table} is absent`;
      if (severity === "error") error("missing_table", msg, table, null);
      else warn("missing_table", `${msg} — continuing with an empty ${table}`, table, null);
    }
  }

  if (issues.some((x) => x.severity === "error")) return { ok: false, schedule: null, issues };

  /* ---------- row accessor: name -> value, from the table's own %F map ---------- */
  const tableRows = (name: string): { row: (k: string) => string; line: number }[] => {
    const t = tables.get(name);
    if (!t || !t.fields) return [];
    const map = new Map(t.fields.map((f, idx) => [f, idx] as const));
    return t.rows.map(({ values, line }) => ({ line, row: (k: string) => values[map.get(k) ?? -1] ?? "" }));
  };

  /* ---------- PROJECT ---------- */
  const projectRows = tableRows("PROJECT");
  if (projectRows.length === 0) {
    error("missing_table", "required table PROJECT has no rows", "PROJECT", null);
    return { ok: false, schedule: null, issues };
  }
  if (projectRows.length > 1) warn("multiple_projects", `PROJECT has ${projectRows.length} rows; only the first forms this schedule`, "PROJECT", null);
  const pRow = projectRows[0];
  const projectId = pRow.row("proj_id").trim();
  if (projectId === "") {
    error("missing_required", "PROJECT row has no proj_id", "PROJECT.proj_id", pRow.line);
    return { ok: false, schedule: null, issues };
  }

  /* ---------- PROJWBS ---------- */
  const wbsNodes: Schedule["wbs"] = [];
  const wbsIds = new Set<string>();
  let rootSeen = false;
  for (const { row, line } of tableRows("PROJWBS")) {
    const id = row("wbs_id").trim();
    if (id === "") {
      error("missing_required", "PROJWBS row has no wbs_id", "PROJWBS.wbs_id", line);
      continue;
    }
    if (wbsIds.has(id)) {
      error("duplicate_id", `duplicate WBS id ${id}`, `PROJWBS.${id}`, line);
      continue;
    }
    wbsIds.add(id);
    const parent = row("parent_wbs_id").trim() || null;
    const isRoot = row("proj_node_flag").trim() === "Y";
    if (isRoot && rootSeen) warn("unsupported_value", `WBS node ${id}: second proj_node_flag=Y node — treated as root too`, `PROJWBS.${id}`, line);
    if (isRoot) rootSeen = true;
    wbsNodes.push({ id, parentId: parent, name: row("wbs_name").trim() || null, code: null, isProjectRoot: isRoot });
  }
  const wbsById = new Map(wbsNodes.map((n) => [n.id, n]));
  for (const node of wbsNodes) {
    if (node.parentId && !wbsById.has(node.parentId)) {
      error("unresolved_ref", `WBS ${node.id} references missing parent ${node.parentId}`, `PROJWBS.${node.id}`, null);
    }
  }

  /* ---------- TASK ---------- */
  const activities: Schedule["activities"] = [];
  const taskIds = new Set<string>();
  for (const { row, line } of tableRows("TASK")) {
    const id = row("task_id").trim();
    if (id === "") {
      error("missing_required", "TASK row has no task_id", "TASK.task_id", line);
      continue;
    }
    if (taskIds.has(id)) {
      error("duplicate_id", `duplicate activity id ${id}`, `TASK.${id}`, line);
      continue;
    }
    taskIds.add(id);
    const taskCode = row("task_code").trim() || null;
    const taskName = row("task_name").trim();
    if (taskName === "") error("missing_required", `activity ${id} has no task_name`, "TASK.task_name", line);
    const rowProj = row("proj_id").trim();
    if (rowProj && rowProj !== projectId) {
      error("unresolved_ref", `activity ${id} references project ${rowProj}, which is not this schedule's project`, `TASK.${id}`, line);
    }
    const wbsId = row("wbs_id").trim() || null;
    if (wbsId && !wbsById.has(wbsId)) {
      error("unresolved_ref", `activity ${id} references missing WBS ${wbsId}`, `TASK.${id}`, line);
    }
    const xerType = row("task_type").trim();
    let type: Schedule["activities"][number]["type"] = null;
    if (xerType === "TT_Task") type = "task";
    else if (xerType === "TT_Mile") type = "milestone";
    else if (xerType !== "") warn("unsupported_value", `activity ${id}: unknown task_type ${xerType} — type preserved as null`, xerType, line);
    else warn("unsupported_value", `activity ${id}: task_type missing — classified as null`, id, line);

    const statusCode = row("status_code").trim();
    const status = STATUS_MAP[statusCode] ?? null;
    if (statusCode !== "" && !status) warn("unsupported_value", `activity ${id}: unknown status_code ${statusCode}`, statusCode, line);

    const cal = row("clndr_id").trim();
    const durRaw = row("target_drtn_hr_cnt");
    const dur = normalizeNumber(durRaw);
    if (dur.code) warn(dur.code, `activity ${id}: unparseable duration '${durRaw}'`, id, line);
    const pctRaw = row("phys_complete_pct");
    const pct = normalizeNumber(pctRaw);
    if (pct.code) warn(pct.code, `activity ${id}: unparseable phys_complete_pct '${pctRaw}'`, id, line);
    // Phase 5 raw captures (all optional; absent columns -> null via the
    // dynamic %F map). Constraint type/date are kept VERBATIM — no
    // interpretation of cstr_type codes (unverified semantics, see
    // docs/P6_COMPATIBILITY_SPEC.md). Remaining duration is captured as
    // declared; it is never derived from target duration or percent complete.
    const cstrRaw = row("cstr_type").trim();
    const cstrDateRaw = row("cstr_date");
    const cstrDate = cstrDateRaw.trim() === "" ? { value: null, code: null } : normalizeTimestamp(cstrDateRaw);
    if (cstrDate.code) warn(cstrDate.code, `activity ${id}: unparseable cstr_date '${cstrDateRaw}'`, id, line);
    const remRaw = row("remain_drtn_hr_cnt");
    const rem = remRaw.trim() === "" ? { value: null, code: null } : normalizeNumber(remRaw);
    if (rem.code) warn(rem.code, `activity ${id}: unparseable remain_drtn_hr_cnt '${remRaw}'`, id, line);

    // Phase 12: capture Primavera-provided total float and critical flag if present in export
    const tfRaw = row("total_float_hr_cnt");
    const tf = tfRaw.trim() === "" ? null : normalizeNumber(tfRaw);
    if (tf?.code) warn(tf.code, `activity ${id}: unparseable total_float_hr_cnt '${tfRaw}'`, id, line);
    const sourceTotalFloatHours = tf ? tf.value : null;

    const critRaw = (row("critical_path_flag") || row("driving_path_flag") || row("critical_flag")).trim();
    let sourceIsCritical: boolean | null = null;
    if (critRaw === "Y") sourceIsCritical = true;
    else if (critRaw === "N") sourceIsCritical = false;
    else if (critRaw !== "") warn("unsupported_value", `activity ${id}: unparseable critical flag '${critRaw}'`, id, line);

    const norm = (colName: string): string | null => {
      const raw = row(colName);
      if (raw.trim() === "") return null;
      const n = normalizeTimestamp(raw);
      if (n.code) warn(n.code, `activity ${id}: unparseable timestamp '${raw}' in ${colName}`, id, line);
      return n.value;
    };
    activities.push({
      id,
      code: taskCode,
      name: taskName,
      wbsId,
      calendarId: cal || null,
      type,
      status,
      plannedStart: norm("target_start_date"),
      plannedFinish: norm("target_end_date"),
      // Standard Primavera P6 TASK exports use act_start_date / act_end_date;
      // legacy synthetic test fixtures use actual_start_date / actual_end_date.
      // Standard P6 columns take precedence when present and non-empty.
      actualStart: norm("act_start_date") ?? norm("actual_start_date"),
      actualFinish: norm("act_end_date") ?? norm("actual_end_date"),
      duration: { valueHours: dur.value, rawValue: durRaw.trim() === "" ? null : durRaw },
      remainingDuration: { valueHours: rem.value, rawValue: remRaw.trim() === "" ? null : remRaw },
      constraint: { typeRaw: cstrRaw || null, date: cstrDate.value },
      percentComplete: pctRaw.trim() === "" ? { value: null, type: null, rawValue: null } : { value: pct.value, type: "physical", rawValue: pctRaw },
      sourceTotalFloatHours,
      sourceIsCritical,
    });
  }

  /* ---------- CALENDAR (Phase 5: definitions, dataCaptured always false) ---------- */
  const calendars: Schedule["calendars"] = [];
  const calIds = new Set<string>();
  for (const { row, line } of tableRows("CALENDAR")) {
    const id = row("clndr_id").trim();
    if (id === "") {
      error("missing_required", "CALENDAR row has no clndr_id", "CALENDAR.clndr_id", line);
      continue;
    }
    if (calIds.has(id)) {
      error("duplicate_id", `duplicate calendar id ${id}`, `CALENDAR.${id}`, line);
      continue;
    }
    calIds.add(id);
    const dayHrRaw = row("day_hr_cnt");
    const dayHr = dayHrRaw.trim() === "" ? { value: null, code: null } : normalizeNumber(dayHrRaw);
    if (dayHr.code) warn(dayHr.code, `calendar ${id}: unparseable day_hr_cnt '${dayHrRaw}'`, id, line);
    const defFlag = row("default_flag").trim();
    let isDefault: boolean | null = defFlag === "" ? null : defFlag === "Y";
    if (defFlag !== "" && defFlag !== "Y" && defFlag !== "N") {
      warn("unsupported_value", `calendar ${id}: unknown default_flag '${defFlag}' — preserved as null`, id, line);
      isDefault = null;
    }
    // clndr_data holds the proprietary workweek/exception structure (Oracle
    // data map: "Data") — its presence is reported, its contents are never
    // parsed or approximated.
    if (row("clndr_data").trim() !== "") {
      warn("calendar_data_not_parsed", `calendar ${id}: clndr_data (workweek/holiday structure) is a proprietary encoded field and is not parsed — calendar-aware scheduling stays unavailable for this calendar`, id, line);
    }
    calendars.push({
      id,
      name: row("clndr_name").trim() || null,
      hoursPerDay: dayHr.value,
      isDefault,
      parentId: row("base_clndr_id").trim() || null,
      dataCaptured: false,
    });
  }
  for (const c of calendars) {
    if (c.parentId && !calIds.has(c.parentId)) {
      // warning, not error: a parent calendar may not be part of this export
      warn("unresolved_ref", `calendar ${c.id} references missing parent calendar ${c.parentId}`, `CALENDAR.${c.id}`, null);
    }
  }
  // Activity calendar references: warning on missing definitions (P6 may
  // reference calendars outside the exported set — unverified, so not an
  // error). Skipped entirely when the CALENDAR table is absent: that absence
  // is already reported as missing_table, and per-activity warnings would
  // only duplicate it.
  if (tables.has("CALENDAR")) {
    for (const a of activities) {
      if (a.calendarId && !calIds.has(a.calendarId)) {
        warn("unresolved_ref", `activity ${a.id} references calendar ${a.calendarId} which has no CALENDAR row in this export — treated as no calendar`, a.calendarId, null);
      }
    }
  }

  /* ---------- TASKPRED ---------- */
  const relationships: Schedule["relationships"] = [];
  const predIds = new Set<string>();
  for (const { row, line } of tableRows("TASKPRED")) {
    const id = row("task_pred_id").trim();
    if (id === "") {
      error("missing_required", "TASKPRED row has no task_pred_id", "TASKPRED.task_pred_id", line);
      continue;
    }
    if (predIds.has(id)) {
      error("duplicate_id", `duplicate relationship id ${id}`, `TASKPRED.${id}`, line);
      continue;
    }
    predIds.add(id);
    const successorId = row("task_id").trim();
    const predecessorId = row("pred_task_id").trim();
    if (!taskIds.has(successorId)) error("unresolved_ref", `relationship ${id} references missing successor task ${successorId}`, successorId, line);
    if (!taskIds.has(predecessorId)) error("unresolved_ref", `relationship ${id} references missing predecessor task ${predecessorId}`, predecessorId, line);
    const rawType = row("pred_type").trim();
    const type = PRED_TYPE_MAP[rawType] ?? null;
    if (rawType !== "" && !type) warn("unsupported_value", `relationship ${id}: unknown pred_type ${rawType}`, rawType, line);
    const lagCol = tables.get("TASKPRED")?.fields?.includes("lag_hr_cnt") ? "lag_hr_cnt" : null;
    const lagRaw = lagCol ? row(lagCol) : "";
    const lag = normalizeNumber(lagRaw);
    if (lag.code) warn(lag.code, `relationship ${id}: unparseable lag '${lagRaw}'`, id, line);
    relationships.push({
      id,
      predecessorId,
      successorId,
      type,
      lag: { value: lag.value, unit: lagCol && lag.value !== null ? "hour" : null, rawValue: lagRaw.trim() === "" ? null : lagRaw },
    });
  }

  // Entity-phase gate: any error (dup ids, unresolved refs, missing required)
  // collected while mapping rows must flip the result to ok:false as well.
  if (issues.some((x) => x.severity === "error")) return { ok: false, schedule: null, issues };

  /* ---------- assemble (deterministic: fixed field order + stable sort) ---------- */
  const pNorm = (colName: string): string | null => {
    const raw = pRow.row(colName);
    if (raw.trim() === "") return null;
    const n = normalizeTimestamp(raw);
    if (n.code) warn(n.code, `project: unparseable timestamp '${raw}' in ${colName}`, "PROJECT", pRow.line);
    return n.value;
  };
  const taskFields = tables.get("TASK")?.fields ?? [];
  const startAvailable =
    taskFields.includes("act_start_date") || taskFields.includes("actual_start_date");
  const finishAvailable =
    taskFields.includes("act_end_date") || taskFields.includes("actual_end_date");
  const actualDateColumns = {
    startAvailable,
    finishAvailable,
  };
  const hasActualDateColumns = startAvailable || finishAvailable;

  const schedule: Schedule = {
    source: "xer",
    schemaVersion: SCHEMA_VERSION,
    parserVersion: "xer/1.0.0",
    timezone: null,
    project: {
      id: projectId,
      code: pRow.row("proj_short_name").trim() || null,
      name: pRow.row("proj_name").trim() || null,
      plannedStart: pNorm("plan_start_date"),
      plannedFinish: null,
      dataDate: pNorm("last_recalc_date"),
      calendarId: null,
    },
    wbs: wbsNodes.sort(bySourceId),
    calendars: calendars.sort(bySourceId),
    activities: activities.sort(bySourceId),
    relationships: relationships.sort(bySourceId),
    issues,
    hasActualDateColumns,
    actualDateColumns,
  };
  return { ok: true, schedule, issues };
}
