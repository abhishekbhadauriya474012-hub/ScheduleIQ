import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeTimestamp } from "../parsers/model";
import { parseXer } from "../parsers/xer";
import type { ParseResult, Schedule } from "../parsers/model";

const FIX = (rel: string) => join(import.meta.dirname, "fixtures", rel);
const parse = (bytes: Uint8Array, opts?: Parameters<typeof parseXer>[1]): ParseResult => parseXer(bytes, opts);
const enc = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));

function expectOk(result: ParseResult): Extract<ParseResult, { ok: true }> {
  if (!result.ok) throw new Error(`expected ok, got issues: ${JSON.stringify(result.issues)}`);
  return result;
}
function errorCodes(result: ParseResult): string[] {
  return result.issues.filter((i) => i.severity === "error").map((i) => i.code);
}

/* ============ the four valid fixtures ============ */
describe("XER parser — valid fixtures", () => {
  const mainSchedule: Schedule = expectOk(parseXer(readFileSync(FIX("valid/main.xer")))).schedule;

  it("regression: main.xer contains no %E markers and still parses — EOF is a normal boundary", () => {
    expect(readFileSync(FIX("valid/main.xer"), "utf8").includes("\t%E")).toBe(false);
    expect(mainSchedule.issues.some((i) => i.code === "eof_without_marker" && i.severity === "warning")).toBe(true);
  });

  it("main: project, UTF-8 names, timezone-less dates (no Z appended)", () => {
    expect(mainSchedule.project).toEqual({
      id: "1001", code: "SYN-2026-A", name: "Synthetic Bridge & Metro Programme · 桥梁工程",
      plannedStart: "2026-01-05T08:00:00", plannedFinish: null, dataDate: "2026-06-01T08:00:00", calendarId: null,
    });
    expect(mainSchedule.timezone).toBeNull();
    expect(mainSchedule.schemaVersion).toBe(2);
    const pierPour = mainSchedule.activities.find((a) => a.id === "3005");
    expect(pierPour?.name).toBe("Pier pour zone A · 浇筑 A 区");
    expect(pierPour?.plannedStart).toBe("2026-01-06T08:00:00");
    expect(pierPour?.plannedFinish).toBe("2026-01-06T10:00:00");
    expect(pierPour?.plannedStart?.includes("Z")).toBe(false);
  });

  it("main: 34 activities, 15/8/11 statuses, 30 tasks + 4 NEUTRAL milestones (TT_Mile cannot tell start/finish)", () => {
    expect(mainSchedule.activities).toHaveLength(34);
    expect(mainSchedule.activities.filter((a) => a.status === "completed")).toHaveLength(15);
    expect(mainSchedule.activities.filter((a) => a.status === "in_progress")).toHaveLength(8);
    expect(mainSchedule.activities.filter((a) => a.status === "not_started")).toHaveLength(11);
    expect(mainSchedule.activities.filter((a) => a.type === "task")).toHaveLength(30);
    expect(mainSchedule.activities.filter((a) => a.type === "milestone")).toHaveLength(4);
    expect(mainSchedule.wbs).toHaveLength(8);
    expect(mainSchedule.relationships).toHaveLength(16);
  });

  it("main: relationship mix 8/3/3/2, lag units = hours, referential integrity holds", () => {
    const tally: Record<string, number> = { FS: 0, SS: 0, FF: 0, SF: 0 };
    const lags = new Set<number>();
    for (const r of mainSchedule.relationships) {
      if (r.type) tally[r.type]++;
      expect(r.lag.unit).toBe("hour");
      if (r.lag.value !== null) lags.add(r.lag.value);
    }
    expect(tally).toEqual({ FS: 8, SS: 3, FF: 3, SF: 2 });
    expect([...lags].sort((a, b) => a - b)).toEqual([-48, -24, 0, 16, 24, 64]);
    for (const r of mainSchedule.relationships) {
      expect(mainSchedule.activities.some((a) => a.id === r.predecessorId)).toBe(true);
      expect(mainSchedule.activities.some((a) => a.id === r.successorId)).toBe(true);
    }
    for (const a of mainSchedule.activities) expect(mainSchedule.wbs.some((w) => w.id === a.wbsId)).toBe(true);
  });

  it("main: dynamic %F honored — optional columns absent in this file become null, present ones keep raw values", () => {
    const a3010 = mainSchedule.activities.find((a) => a.id === "3010");
    expect(a3010?.calendarId).toBeNull(); // empty clndr_id value
    expect(a3010?.percentComplete).toEqual({ value: null, type: null, rawValue: null }); // column absent in main %F
    const a3005 = mainSchedule.activities.find((a) => a.id === "3005");
    expect(a3005?.percentComplete.rawValue).toBeNull();
    expect(a3005?.duration.rawValue).not.toBeNull();
    const a3024 = mainSchedule.activities.find((a) => a.id === "3024");
    expect(a3024?.plannedStart).toBe("2026-02-08T08:00:00");
    expect(a3024?.plannedFinish).toBe("2026-02-08T13:00:00");
    expect(a3024?.actualStart).toBe("2026-02-08T08:00:00"); // in-progress → actuals present
    expect(a3024?.actualFinish).toBeNull();
    expect(a3024?.calendarId).toBeNull();
  });

  it("LF variant parses to the exact same schedule as CRLF main (EOL-only difference)", () => {
    const lf = expectOk(parseXer(readFileSync(FIX("valid/main_eol_lf.xer")))).schedule;
    expect(JSON.stringify(lf)).toBe(JSON.stringify(mainSchedule));
  });

  it("%E marker variant: optional-by-contract; parses identically apart from the EOF warning", () => {
    const marker = expectOk(parseXer(readFileSync(FIX("valid/main_eol_marker.xer")))).schedule;
    const markerCore = { ...marker, issues: null };
    const mainCore = { ...mainSchedule, issues: null };
    expect(markerCore).toEqual(mainCore);
    expect(marker.issues.some((i) => i.code === "eof_without_marker")).toBe(false);
  });

  it("minimal.xer: dynamic %F with reordered columns (task_code right after task_id), incl. phys_complete_pct", () => {
    const mini = expectOk(parseXer(readFileSync(FIX("valid/minimal.xer")))).schedule;
    expect(mini.project.code).toBe("SYN-MINI");
    expect(mini.project.name).toBe("Minimal Synthetic · 最小合成样例");
    expect(mini.wbs).toHaveLength(1);
    expect(mini.activities).toHaveLength(2);
    expect(mini.relationships).toHaveLength(1);
    expect(mini.activities.find((a) => a.id === "3101")?.code).toBe("MI101");
    expect(mini.activities.find((a) => a.id === "3101")?.percentComplete).toEqual({ value: 100, type: "physical", rawValue: "100.0" });
    expect(mini.activities.find((a) => a.id === "3102")?.percentComplete.value).toBeNull();
    // minimal %F carries no optional calendar columns → nulls, never defaults
    expect(mini.calendars).toEqual([{ id: "1", name: "Standard 5×8h · 标准日历", hoursPerDay: null, isDefault: null, parentId: null, dataCaptured: false }]);
  });

  it("deterministic output: same bytes → deep-equal JSON; arrays sorted by source id", () => {
    const bytes = readFileSync(FIX("valid/main.xer"));
    expect(JSON.stringify(parseXer(bytes))).toBe(JSON.stringify(parseXer(bytes)));
    for (const list of ["wbs", "calendars", "activities", "relationships"] as const) {
      const ids = mainSchedule[list].map((x) => x.id);
      expect([...ids].sort()).toEqual(ids);
    }
  });

  it("Phase 5: calendar definitions captured raw — clndr_data never parsed (dataCaptured always false)", () => {
    expect(mainSchedule.calendars).toEqual([
      { id: "1", name: "Standard 5×8h · 标准日历", hoursPerDay: 8, isDefault: true, parentId: null, dataCaptured: false },
    ]);
    expect(mainSchedule.issues.some((i) => i.code === "calendar_data_not_parsed" && i.severity === "warning")).toBe(true);
    // no fake calendar refs invented: activities keep source clndr_id verbatim
    expect(mainSchedule.activities.filter((a) => a.calendarId === "1")).toHaveLength(32);
    expect(mainSchedule.activities.filter((a) => a.calendarId === null)).toHaveLength(2);
  });

  it("Phase 5: constraints and remaining duration captured VERBATIM (no interpretation)", () => {
    const a3022 = mainSchedule.activities.find((a) => a.id === "3022")!;
    expect(a3022.constraint).toEqual({ typeRaw: "CS_MSO", date: "2026-02-14T08:00:00" });
    const a3025 = mainSchedule.activities.find((a) => a.id === "3025")!;
    expect(a3025.constraint.typeRaw).toBe("CS_Mandatory");
    expect(mainSchedule.activities.filter((a) => a.constraint.typeRaw !== null)).toHaveLength(2);
    // declared remaining durations: completed → 0, active → less than planned, not-started → = planned
    expect(mainSchedule.activities.find((a) => a.id === "3001")!.remainingDuration).toEqual({ valueHours: 0, rawValue: "0" });
    const a3024 = mainSchedule.activities.find((a) => a.id === "3024")!;
    expect(a3024.remainingDuration.valueHours).toBeLessThan(a3024.duration.valueHours!);
    expect(mainSchedule.activities.find((a) => a.id === "3022")!.remainingDuration.valueHours).toBe(0); // not-started milestone (3022)
  });

  it("UTF-8 BOM-prefixed file parses to the identical schedule (BOM stripped, names intact)", () => {
    const bommed = new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), readFileSync(FIX("valid/main.xer"))]));
    expect(JSON.stringify(expectOk(parseXer(bommed)).schedule)).toBe(JSON.stringify(mainSchedule));
  });

  it("schemaVersion/parserVersion stamping", () => {
    expect(mainSchedule.parserVersion).toBe("xer/1.0.0");
  });
});

/* ============ malformed fixtures (separate suite per approved plan) ============ */
describe("XER parser — malformed fixtures", () => {
  it("short-row: one structured error, ok=false, no silently shifted fields", () => {
    const r = parseXer(readFileSync(FIX("malformed/xer-short-row.xer")));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["short_row"]);
    expect(r.issues.some((i) => i.severity === "warning")).toBe(true);
    expect(r.schedule).toBeNull();
  });

  it("bad-refs: unresolved successors/predecessors are structured errors", () => {
    const r = parseXer(readFileSync(FIX("malformed/xer-bad-refs.xer")));
    expect(r.ok).toBe(false);
    const refErrs = r.issues.filter((i) => i.code === "unresolved_ref");
    expect(refErrs).toHaveLength(2);
    expect(refErrs.map((i) => i.entity).sort()).toEqual(["888888", "999999"]);
  });

  it("duplicate-ids: duplicate task id is a structured error", () => {
    const r = parseXer(readFileSync(FIX("malformed/xer-duplicate-ids.xer")));
    expect(r.ok).toBe(false);
    expect(r.issues.filter((i) => i.code === "duplicate_id")).toHaveLength(1);
  });

  // Corrected-plan consequence (checkpoint §1): complete rows + no %E is
  // structurally identical to main.xer's ending — warning, not error.
  it("xer-truncated: parses OK with 10 activities, 0 relationships and two warnings", () => {
    const r = parseXer(readFileSync(FIX("malformed/xer-truncated.xer")));
    expect(r.ok).toBe(true);
    expect(r.issues.map((i) => [i.severity, i.code]).sort()).toEqual([
      ["warning", "calendar_data_not_parsed"], // Phase 5: CALENDAR row's clndr_data reported as unparsed
      ["warning", "eof_without_marker"],
      ["warning", "missing_table"], // TASKPRED table absent (file cut before it)
    ]);
    expect(r.schedule?.activities).toHaveLength(10);
    expect(r.schedule?.relationships).toHaveLength(0);
  });
});

/* ============ normalizeTimestamp calendar validation (shared model) ============ */
describe("normalizeTimestamp — calendar validation", () => {
  it("valid leap dates accepted (incl. century rules)", () => {
    expect(normalizeTimestamp("2024-02-29 10:00")).toEqual({ value: "2024-02-29T10:00:00", code: null });
    expect(normalizeTimestamp("2000-02-29T08:00:30")).toEqual({ value: "2000-02-29T08:00:30", code: null }); // 2000 = leap (÷400)
  });

  it("invalid leap dates rejected (incl. century non-leap 1900)", () => {
    expect(normalizeTimestamp("2026-02-29 08:00")).toEqual({ value: null, code: "unsupported_value" });
    expect(normalizeTimestamp("1900-02-29 08:00")).toEqual({ value: null, code: "unsupported_value" }); // 1900 = not leap (÷100, not ÷400)
  });

  it("impossible dates rejected (month, day, month-00)", () => {
    for (const bad of ["2026-04-31 10:00", "2026-13-01 08:00", "2026-00-10 08:00", "2026-01-00 08:00", "2026-06-32 08:00"]) {
      expect(normalizeTimestamp(bad)).toEqual({ value: null, code: "unsupported_value" });
    }
  });

  it("invalid time ranges rejected (hour/minute/second bounds)", () => {
    for (const bad of ["2026-01-05 24:00", "2026-01-05 23:60", "2026-01-05 12:00:60", "2026-01-05 99:99", "2026-01-05 12:60:00"]) {
      expect(normalizeTimestamp(bad)).toEqual({ value: null, code: "unsupported_value" });
    }
    expect(normalizeTimestamp("2026-01-05 23:59:59")).toEqual({ value: "2026-01-05T23:59:59", code: null });
    expect(normalizeTimestamp("2026-01-05 00:00:00")).toEqual({ value: "2026-01-05T00:00:00", code: null });
  });

  it("seconds preserved exactly when present; minute-granularity gains :00", () => {
    expect(normalizeTimestamp("2026-01-05 08:00:30")).toEqual({ value: "2026-01-05T08:00:30", code: null });
    expect(normalizeTimestamp("2026-01-05 08:00")).toEqual({ value: "2026-01-05T08:00:00", code: null });
  });

  it("timezone-less contract preserved: Z/offset rejected, never converted", () => {
    expect(normalizeTimestamp("2026-01-05T08:00:00Z")).toEqual({ value: null, code: "unsupported_value" });
    expect(normalizeTimestamp("2026-01-05T08:00:00+02:00")).toEqual({ value: null, code: "unsupported_value" });
  });

  it("empty stays empty (no code); garbage stays unsupported_value", () => {
    expect(normalizeTimestamp("")).toEqual({ value: null, code: null });
    expect(normalizeTimestamp("not a date")).toEqual({ value: null, code: "unsupported_value" });
  });
});

/* ============ inline edge cases (in-memory strings; fixtures stay frozen) ============ */
describe("XER parser — inline edge cases", () => {
  it("header-only file: structured missing_table errors, never a throw", () => {
    const r = parseXer(enc("ERMHDR\t19.12\t2026-01-01\tProject\tfixture\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish\r\n"));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["missing_table"]);
  });

  it("non-ERMHDR first line → invalid_header", () => {
    const r = parseXer(enc("NOTAHDR\t19.12\r\n\t%T\tPROJECT\r\n"));
    expect(r.ok).toBe(false);
    expect(r.issues[0].code).toBe("invalid_header");
  });

  it("unparseable ERMHDR version → invalid_header; other major (8.x) → warning unsupported_version", () => {
    const bad = parseXer(enc("ERMHDR\tx.y\t2026-01-01\tProject\tfixture\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish\r\n"));
    expect(bad.ok).toBe(false);
    expect(bad.issues[0].code).toBe("invalid_header");
    const old = parseXer(enc("ERMHDR\t8.2\t2026-01-01\tProject\tfixture\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish\r\n"));
    expect(old.ok).toBe(false); // table absence still fails it, but the version warning is recorded
    expect(old.issues.some((i) => i.code === "unsupported_version" && i.severity === "warning")).toBe(true);
  });

  it("row interrupted mid-line → structured error (short/long row), never a crash", () => {
    const raw = readFileSync(FIX("valid/main.xer"), "utf8");
    const cut = raw.slice(0, raw.lastIndexOf("\t%R\t4") + 24); // rip half of a TASKPRED row off
    const r = parseXer(enc(cut));
    expect(r.ok).toBe(false);
    expect(["short_row", "long_row", "truncated"]).toContain(r.issues.filter((i) => i.severity === "error").at(-1)?.code);
  });

  it("%T opened but %F never arrives → truncated error", () => {
    const r = parseXer(enc("ERMHDR\t19.12\t2026-01-01\tProject\tf\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish\r\n\t%T\tTASK\r\n"));
    expect(r.ok).toBe(false);
    expect(r.issues.some((i) => i.code === "truncated" && i.severity === "error")).toBe(true);
  });

  it("declared-but-empty table is a warning — except PROJECT, which must have rows", () => {
    const base = "ERMHDR\t19.12\t2026-01-01\tProject\tf\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish\n";
    const emptyProject = parseXer(enc(`${base}\t%T\tPROJECT\n\t%F\tproj_id\n\t%E\n`));
    expect(emptyProject.ok).toBe(false);
    expect(emptyProject.issues.some((i) => i.code === "missing_table" && i.message.includes("no rows"))).toBe(true);
    const emptyTask = parseXer(enc(
      `${base}\t%T\tPROJECT\n\t%F\tproj_id\n\t%R\t1001\n\t%E\n\t%T\tTASK\n\t%F\ttask_id\n\t%E\n\t%T\tPROJWBS\n\t%F\twbs_id\tproj_node_flag\n\t%R\t2001\tY\n\t%E\n`,
    ));
    expect(emptyTask.ok).toBe(true);
    if (emptyTask.ok) expect(emptyTask.schedule.activities).toHaveLength(0);
  });

  it("too_many_entities (GLOBAL record cap) and too_large (byte cap) are structured errors", () => {
    const bytes = readFileSync(FIX("valid/main.xer")); // 61 records total: 1+1+1+8+34+16
    // Every table is individually below the cap, but the combined count exceeds it.
    const globallyCapped = parse(bytes, { maxRows: 50 });
    expect(globallyCapped.ok).toBe(false);
    expect(globallyCapped.issues.some((i) => i.code === "too_many_entities" && i.message.includes("50-record limit"))).toBe(true);
    const rowCapped = parse(bytes, { maxRows: 10 });
    expect(rowCapped.ok).toBe(false);
    expect(rowCapped.issues.some((i) => i.code === "too_many_entities")).toBe(true);
    const byteCapped = parse(bytes, { maxBytes: 10 });
    expect(byteCapped.ok).toBe(false);
    expect(byteCapped.issues[0].code).toBe("too_large");
  });

  it("GLOBAL cap counts records from unknown/unmodeled tables too (cannot bypass by spreading rows)", () => {
    const base = "ERMHDR\t19.12\t2026-01-01\tProject\tf\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish\n";
    const file =
      `${base}\t%T\tPROJECT\n\t%F\tproj_id\tproj_short_name\n\t%R\t1001\tSYN\n\t%E\n` +
      `\t%T\tTASK\n\t%F\ttask_id\ttask_name\n\t%R\t3001\tT\n\t%E\n` +
      `\t%T\tPROJWBS\n\t%F\twbs_id\tproj_node_flag\n\t%R\t2001\tY\n\t%E\n` +
      `\t%T\tWEIRD_EXTRA\n\t%F\ta\tb\n\t%R\t1\t1\n\t%R\t2\t2\n\t%E\n`;
    // Known tables hold only 3 records; total is 5 (2 unknown rows included).
    expect(parseXer(enc(file), { maxRows: 5 }).ok).toBe(true); // exactly at cap → allowed
    const over = parseXer(enc(file), { maxRows: 4 });
    expect(over.ok).toBe(false); // fails even though every known table fits in 4
    expect(over.issues.filter((i) => i.severity === "error").map((i) => i.code)).toEqual(["too_many_entities"]);
    expect(over.issues.find((i) => i.code === "too_many_entities")?.entity).toBe("WEIRD_EXTRA");
  });

  it("second PROJECT row → multiple_projects warning, first row wins (no silent drop of the signal)", () => {
    const raw = readFileSync(FIX("valid/main.xer"), "utf8");
    const row = raw.match(/\t%R\t1001\tSYN-2026-A[^\n]*\n/);
    expect(row).toBeTruthy();
    const doubled = raw.replace(row![0], row![0] + row![0].replace("1001", "1002"));
    const r = parseXer(enc(doubled));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.schedule.issues.some((i) => i.code === "multiple_projects")).toBe(true);
      expect(r.schedule.project.id).toBe("1001");
    }
  });

  it("Phase 5: activity referencing an unknown calendar id → warning (not error), calendarId kept verbatim", () => {
    const base = "ERMHDR\t19.12\t2026-01-01\tProject\tf\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish\n";
    const file =
      `${base}\t%T\tPROJECT\n\t%F\tproj_id\n\t%R\t1001\n\t%E\n` +
      `\t%T\tCALENDAR\n\t%F\tclndr_id\tclndr_name\tday_hr_cnt\tdefault_flag\n\t%R\t1\tStandard\t8\tY\n\t%E\n` +
      `\t%T\tPROJWBS\n\t%F\twbs_id\tproj_node_flag\n\t%R\t2001\tY\n\t%E\n` +
      `\t%T\tTASK\n\t%F\ttask_id\tclndr_id\ttask_name\ttarget_drtn_hr_cnt\n\t%R\t3001\t9\tT\t8\n\t%E\n` +
      `\t%T\tTASKPRED\n\t%F\ttask_pred_id\ttask_id\tpred_task_id\tpred_type\tlag_hr_cnt\n\t%E\n`;
    const r = parseXer(enc(file));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.schedule.activities[0].calendarId).toBe("9"); // verbatim, not nulled
      expect(r.schedule.issues.some((i) => i.code === "unresolved_ref" && i.severity === "warning" && i.message.includes("calendar 9"))).toBe(true);
    }
  });

  it("unparseable PROJECT-level date → structured warning, plannedStart null, parse still ok", () => {
    const raw = readFileSync(FIX("valid/main.xer"), "utf8");
    const bad = raw.replace(/\t%R\t1001\tSYN-2026-A[^\n]*\n/, (m) => m.replace(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/, "garbage-date"));
    const r = parseXer(enc(bad));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.schedule.project.plannedStart).toBeNull();
      expect(r.schedule.issues.some((i) => i.severity === "warning" && i.code === "unsupported_value" && i.message.includes("plan_start_date"))).toBe(true);
    }
  });

  describe("Phase 13 P6 XER Compatibility: actual date columns (act_start_date / act_end_date)", () => {
    const baseP6 =
      "ERMHDR\t19.12\t2026-01-01\tProject\tf\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish\n" +
      "\t%T\tPROJECT\n\t%F\tproj_id\tproj_short_name\n\t%R\t1001\tSYN\n\t%E\n" +
      "\t%T\tPROJWBS\n\t%F\twbs_id\tproj_node_flag\n\t%R\t2001\tY\n\t%E\n";

    it("parses standard Primavera P6 columns act_start_date and act_end_date", () => {
      const file =
        `${baseP6}\t%T\tTASK\n` +
        `\t%F\ttask_id\ttask_name\tact_start_date\tact_end_date\n` +
        `\t%R\t3001\tActivity 1\t2026-01-10 08:00\t2026-01-20 17:00\n` +
        `\t%E\n`;
      const res = parseXer(enc(file));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.hasActualDateColumns).toBe(true);
        const act = res.schedule.activities[0];
        expect(act.actualStart).toBe("2026-01-10T08:00:00");
        expect(act.actualFinish).toBe("2026-01-20T17:00:00");
      }
    });

    it("parses legacy synthetic fixture columns actual_start_date and actual_end_date", () => {
      const file =
        `${baseP6}\t%T\tTASK\n` +
        `\t%F\ttask_id\ttask_name\tactual_start_date\tactual_end_date\n` +
        `\t%R\t3001\tActivity 1\t2026-02-01 08:00\t2026-02-15 17:00\n` +
        `\t%E\n`;
      const res = parseXer(enc(file));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.hasActualDateColumns).toBe(true);
        const act = res.schedule.activities[0];
        expect(act.actualStart).toBe("2026-02-01T08:00:00");
        expect(act.actualFinish).toBe("2026-02-15T17:00:00");
      }
    });

    it("prefers standard P6 act_start_date / act_end_date over legacy columns when both present", () => {
      const file =
        `${baseP6}\t%T\tTASK\n` +
        `\t%F\ttask_id\ttask_name\tact_start_date\tact_end_date\tactual_start_date\tactual_end_date\n` +
        `\t%R\t3001\tActivity 1\t2026-03-01 08:00\t2026-03-10 17:00\t2026-04-01 08:00\t2026-04-10 17:00\n` +
        `\t%E\n`;
      const res = parseXer(enc(file));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.hasActualDateColumns).toBe(true);
        const act = res.schedule.activities[0];
        expect(act.actualStart).toBe("2026-03-01T08:00:00");
        expect(act.actualFinish).toBe("2026-03-10T17:00:00");
      }
    });

    it("falls back to legacy actual_start_date when act_start_date is empty string", () => {
      const file =
        `${baseP6}\t%T\tTASK\n` +
        `\t%F\ttask_id\ttask_name\tact_start_date\tact_end_date\tactual_start_date\tactual_end_date\n` +
        `\t%R\t3001\tActivity 1\t\t\t2026-05-01 08:00\t2026-05-10 17:00\n` +
        `\t%E\n`;
      const res = parseXer(enc(file));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.hasActualDateColumns).toBe(true);
        const act = res.schedule.activities[0];
        expect(act.actualStart).toBe("2026-05-01T08:00:00");
        expect(act.actualFinish).toBe("2026-05-10T17:00:00");
      }
    });

    it("returns null and flags hasActualDateColumns=false when actual date columns are absent or empty", () => {
      const file =
        `${baseP6}\t%T\tTASK\n` +
        `\t%F\ttask_id\ttask_name\n` +
        `\t%R\t3001\tActivity 1\n` +
        `\t%E\n`;
      const res = parseXer(enc(file));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.hasActualDateColumns).toBe(false);
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: false, finishAvailable: false });
        const act = res.schedule.activities[0];
        expect(act.actualStart).toBeNull();
        expect(act.actualFinish).toBeNull();
      }
    });

    it("tracks start column only available when XER TASK table declares only act_start_date", () => {
      const file =
        `${baseP6}\t%T\tTASK\n` +
        `\t%F\ttask_id\ttask_name\tact_start_date\n` +
        `\t%R\t3001\tActivity 1\t2026-04-01 08:00\n` +
        `\t%E\n`;
      const res = parseXer(enc(file));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.hasActualDateColumns).toBe(true);
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: true, finishAvailable: false });
        const act = res.schedule.activities[0];
        expect(act.actualStart).toBe("2026-04-01T08:00:00");
        expect(act.actualFinish).toBeNull();
      }
    });

    it("tracks finish column only available when XER TASK table declares only act_end_date", () => {
      const file =
        `${baseP6}\t%T\tTASK\n` +
        `\t%F\ttask_id\ttask_name\tact_end_date\n` +
        `\t%R\t3001\tActivity 1\t2026-04-10 17:00\n` +
        `\t%E\n`;
      const res = parseXer(enc(file));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.hasActualDateColumns).toBe(true);
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: false, finishAvailable: true });
        const act = res.schedule.activities[0];
        expect(act.actualStart).toBeNull();
        expect(act.actualFinish).toBe("2026-04-10T17:00:00");
      }
    });

    it("detects columns available even when row values are completely blank", () => {
      const file =
        `${baseP6}\t%T\tTASK\n` +
        `\t%F\ttask_id\ttask_name\tact_start_date\tact_end_date\n` +
        `\t%R\t3001\tActivity 1\t\t\n` +
        `\t%E\n`;
      const res = parseXer(enc(file));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.hasActualDateColumns).toBe(true);
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: true, finishAvailable: true });
        const act = res.schedule.activities[0];
        expect(act.actualStart).toBeNull();
        expect(act.actualFinish).toBeNull();
      }
    });
  });
});
