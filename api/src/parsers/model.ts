// Canonical schedule model — the single normalized structure both parsers
// produce. Naming and normalization contract per the approved Phase 4.2 plan.
//
//Normalization contract (do not violate):
// - Timestamps are timezone-LESS ISO-8601 local-clock strings ("2026-01-05T08:00:00").
//   `schedule.timezone` is always null today; no date math may use these values.
// - Missing/absent source values are null. Defaults are never invented.
// - Numeric readings keep their raw source string next to the parsed value.
export type Severity = "error" | "warning";

// Stable issue-code enum (additive-only evolution):
//  invalid_header, unsupported_version, missing_table, unknown_row, short_row,
//  long_row, duplicate_id, unresolved_ref, missing_required, truncated,
//  unknown_project_reference, malformed_xml, wrong_namespace, disallowed_doctype,
//  entity_policy, unsupported_encoding, too_large, too_many_entities,
//  unsupported_element, unsupported_value, multiple_projects, mixed_eol,
//  empty_table, eof_without_marker
export type ParseIssue = {
  severity: Severity;
  code: string;
  message: string;
  entity: string | null;
  line: number | null;
};

export type WbsNode = {
  id: string;
  parentId: string | null;
  name: string | null;
  /** XML-only field (APM Code); XER exports carry no short WBS code. */
  code: string | null;
  isProjectRoot: boolean;
};

export type ActivityType = "task" | "milestone" | "start_milestone" | "finish_milestone";
export type ActivityStatus = "completed" | "in_progress" | "not_started";

export type Duration = { valueHours: number | null; rawValue: string | null };
export type PercentComplete = {
  value: number | null;
  /** Source-declared type. null where the source carries no type. */
  type: "physical" | "duration" | "units" | null;
  rawValue: string | null;
};

export type Activity = {
  id: string;
  code: string | null;
  name: string;
  wbsId: string | null;
  /** XER clndr_id / XML CalendarObjectId — a reference only; definitions live
   *  in `calendars` (XER) or are absent (XML), never inferred. */
  calendarId: string | null;
  /** XER TT_Mile alone cannot distinguish start/finish (approved limitation). */
  type: ActivityType | null;
  status: ActivityStatus | null;
  plannedStart: string | null;
  plannedFinish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  duration: Duration;
  /** Phase 5: source "Remaining Duration" captured verbatim when the export
   *  carries it; null otherwise. NEVER derived from planned duration or
   *  percent complete (no invented progress values). */
  remainingDuration: Duration;
  /** Phase 5: primary constraint captured RAW (source type code verbatim, no
   *  interpretation — the code→semantics mapping is unverified; see
   *  docs/P6_COMPATIBILITY_SPEC.md). */
  constraint: { typeRaw: string | null; date: string | null };
  percentComplete: PercentComplete;
  /** Phase 12: source Primavera total float & criticality when present in export */
  sourceTotalFloatHours?: number | null;
  sourceIsCritical?: boolean | null;
};

/** Phase 5: calendar DEFINITIONS (XER CALENDAR rows). Only the plain
 *  documented columns are captured. `clndr_data` — the field holding the
 *  workweek/exception structure per Oracle's XER data map ("Data") — is
 *  proprietary/undocumented: never parsed, hence dataCaptured is always
 *  false. See docs/P6_COMPATIBILITY_SPEC.md §4. */
export type Calendar = {
  id: string;
  name: string | null;
  hoursPerDay: number | null;
  isDefault: boolean | null;
  parentId: string | null;
  dataCaptured: false;
};

export type RelationshipType = "FS" | "SS" | "FF" | "SF";
export type Relationship = {
  id: string;
  predecessorId: string;
  successorId: string;
  type: RelationshipType | null;
  /** Unit comes from the source column/element name, never inferred. */
  lag: { value: number | null; unit: "hour" | "day" | null; rawValue: string | null };
};

export type Schedule = {
  source: "xer" | "xml";
  schemaVersion: number;
  parserVersion: string;
  /** Always null today (timezone-unknown); see contract above. */
  timezone: null;
  project: {
    id: string;
    /** XER proj_short_name; XML fixtures carry no project code. */
    code: string | null;
    name: string | null;
    plannedStart: string | null;
    plannedFinish: string | null;
    dataDate: string | null;
    /** Not derivable from either fixture format's project element today. */
    calendarId: null;
  };
  wbs: WbsNode[];
  calendars: Calendar[];
  activities: Activity[];
  relationships: Relationship[];
  issues: ParseIssue[];
  /** Whether the source export header explicitly declared actual-date columns */
  hasActualDateColumns?: boolean;
  /** Explicit metadata tracking start and finish actual date column availability separately */
  actualDateColumns?: ActualDateColumns;
};

export type ActualDateColumns = {
  startAvailable: boolean;
  finishAvailable: boolean;
};

export type ParseResult =
  | { ok: true; schedule: Schedule; issues: ParseIssue[] } // issues === schedule.issues (warnings)
  | { ok: false; schedule: null; issues: ParseIssue[] };

export const SCHEMA_VERSION = 2;

export class TooLargeError extends Error {
  constructor(message = "input exceeds the configured size limit") {
    super(message);
  }
}

/**
 * "2026-01-05 08:00[:ss]" (XER) or ISO already (XML) -> timezone-less ISO,
 * HH:MM:00. Format AND calendar-validated: months, days (incl. leap years),
 * hours, minutes and seconds are range-checked; invalid calendar values are
 * rejected, never coerced. No timezone semantics exist here — a trailing Z or
 * offset is rejected (unsupported_value), the clock is kept verbatim.
 */
export function normalizeTimestamp(raw: string): { value: string | null; code: string | null } {
  const s = raw.trim();
  if (s === "") return { value: null, code: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](?:(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?$/.exec(s);
  if (!m) return { value: null, code: "unsupported_value" };
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59) {
    return { value: null, code: "unsupported_value" };
  }
  // Minute-granularity sources (XER's "yyyy-MM-dd HH:MM") gain ":00" seconds —
  // a format completion, not invented data. Fractional seconds (XML) are
  // preserved verbatim.
  const [H, Mi, S, frac] = m.slice(4);
  return { value: `${m[1]}-${m[2]}-${m[3]}T${H ?? "00"}:${Mi ?? "00"}:${S ?? "00"}${frac ?? ""}`, code: null };
}

export function normalizeNumber(raw: string): { value: number | null; code: string | null } {
  const s = raw.trim();
  if (s === "") return { value: null, code: null };
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { value: null, code: "unsupported_value" };
  return { value: Number(s), code: null };
}

/** Stable, deterministic ordering by source id. */
export function bySourceId(a: { id: string }, b: { id: string }): number {
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}
