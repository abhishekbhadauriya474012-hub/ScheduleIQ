import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { XMLValidator } from "fast-xml-parser";
import { parseXml } from "../parsers/xml";
import { parseXer } from "../parsers/xer";
import type { ParseResult } from "../parsers/model";

const FIX = (rel: string) => join(import.meta.dirname, "fixtures", rel);
const mainBytes = readFileSync(FIX("valid/main.xml"));
const mainText = () => readFileSync(FIX("valid/main.xml"), "utf8");
const enc = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
const NS = "http://xmlns.oracle.com/Primavera/P6/V19.12/API/BusinessObjects";
const editBytes = (xml: string) => enc(xml);
/** string surgery on the frozen fixture text (fixtures themselves stay untouched) */
const edited = (re: string | RegExp, to: string): Uint8Array => editBytes(mainText().replace(re, to));

function expectOk(result: ParseResult): Extract<ParseResult, { ok: true }> {
  if (!result.ok) throw new Error(`expected ok, got issues: ${JSON.stringify(result.issues)}`);
  return result;
}
const errorCodes = (r: ParseResult) => r.issues.filter((i) => i.severity === "error").map((i) => i.code);

/* ============ valid fixtures ============ */
describe("XML parser — valid fixtures", () => {
  const main = expectOk(parseXml(mainBytes)).schedule;

  it("main: project fields, UTF-8 + decoded &amp;, timezone-less ISO dates", () => {
    expect(main.project).toEqual({
      id: "1001", code: "SYN-2026-A", name: "Synthetic Bridge & Metro Programme · 桥梁工程",
      plannedStart: "2026-01-05T08:00:00", plannedFinish: "2026-12-20T17:00:00", dataDate: "2026-06-01T08:00:00",
      calendarId: null,
    });
    expect(main.timezone).toBeNull();
    expect(main.parserVersion).toBe("xml/1.0.0");
    expect(main.schemaVersion).toBe(2);
  });

  it("main: 8 WBS nodes — 2008 nameless, 2001 root (no ParentObjectId), codes preserved", () => {
    expect(main.wbs).toHaveLength(8);
    const root = main.wbs.find((w) => w.id === "2001");
    const nameless = main.wbs.find((w) => w.id === "2008");
    expect(root?.isProjectRoot).toBe(true);
    expect(root?.parentId).toBeNull();
    expect(root?.code).toBe("SYN.1");
    expect(nameless?.name).toBeNull();
    expect(main.wbs.filter((w) => w.isProjectRoot)).toHaveLength(1);
    for (const w of main.wbs) {
      if (w.parentId) expect(main.wbs.some((p) => p.id === w.parentId)).toBe(true);
    }
  });

  it("main: 34 activities — 15/8/11 statuses, 30 task + 2 start + 2 finish milestones (XML distinguishes them)", () => {
    expect(main.activities).toHaveLength(34);
    expect(main.activities.filter((a) => a.status === "completed")).toHaveLength(15);
    expect(main.activities.filter((a) => a.status === "in_progress")).toHaveLength(8);
    expect(main.activities.filter((a) => a.status === "not_started")).toHaveLength(11);
    expect(main.activities.filter((a) => a.type === "task")).toHaveLength(30);
    expect(main.activities.filter((a) => a.type === "start_milestone")).toHaveLength(2);
    expect(main.activities.filter((a) => a.type === "finish_milestone")).toHaveLength(2);
  });

  it("main: optional fields — pct present for 23, absent → all-null; milestone duration 0; actuals where present", () => {
    expect(main.activities.filter((a) => a.percentComplete.rawValue !== null)).toHaveLength(23);
    const a3001 = main.activities.find((a) => a.id === "3001")!;
    expect(a3001.percentComplete).toEqual({ value: 100, type: null, rawValue: "100.0" }); // no type attr in fixture — none invented
    const a3007 = main.activities.find((a) => a.id === "3007")!;
    expect(a3007.duration).toEqual({ valueHours: 0, rawValue: "0.0" });
    const a3024 = main.activities.find((a) => a.id === "3024")!;
    expect(a3024.actualStart).toBe("2026-02-08T08:00:00");
    expect(a3024.actualFinish).toBeNull();
    const a3025 = main.activities.find((a) => a.id === "3025")!; // not started
    expect(a3025.percentComplete).toEqual({ value: null, type: null, rawValue: null });
    expect(a3025.actualStart).toBeNull();
    expect(main.activities.every((a) => a.calendarId === null)).toBe(true); // fixture carries no CalendarObjectId
    expect(main.calendars).toEqual([]); // XML calendar definitions not captured (see docs/P6_COMPATIBILITY_SPEC.md §4)
  });

  it("Phase 5: remaining duration captured verbatim when the export carries it", () => {
    expect(main.activities.every((a) => a.remainingDuration.rawValue !== null)).toBe(true); // present for all 34
    expect(main.activities.find((a) => a.id === "3001")!.remainingDuration).toEqual({ valueHours: 0, rawValue: "0.0" });
    const a3024 = main.activities.find((a) => a.id === "3024")!;
    expect(a3024.remainingDuration.valueHours).toBeLessThan(a3024.duration.valueHours!); // active: declared remainder
    // constraints are NOT captured from XML (element structure unverified — no guesswork)
    expect(main.activities.every((a) => a.constraint.typeRaw === null && a.constraint.date === null)).toBe(true);
  });

  it("main: 16 relationships — 8/3/3/2 types, lag unit hours, raw values preserved, integrity holds", () => {
    expect(main.relationships).toHaveLength(16);
    const tally: Record<string, number> = { FS: 0, SS: 0, FF: 0, SF: 0 };
    const lags = new Set<number>();
    for (const r of main.relationships) {
      if (r.type) tally[r.type]++;
      expect(r.lag.unit).toBe("hour");
      if (r.lag.value !== null) lags.add(r.lag.value);
    }
    expect(tally).toEqual({ FS: 8, SS: 3, FF: 3, SF: 2 });
    expect([...lags].sort((a, b) => a - b)).toEqual([-48, -24, 0, 16, 24, 64]);
    for (const r of main.relationships) {
      expect(main.activities.some((a) => a.id === r.predecessorId)).toBe(true);
      expect(main.activities.some((a) => a.id === r.successorId)).toBe(true);
    }
    for (const a of main.activities) expect(main.wbs.some((w) => w.id === a.wbsId)).toBe(true);
  });

  it("default and prefixed namespace fixtures parse to IDENTICAL canonical schedules", () => {
    const prefixed = expectOk(parseXml(readFileSync(FIX("valid/main_ns_prefixed.xml")))).schedule;
    expect(JSON.stringify(prefixed)).toBe(JSON.stringify(main));
  });

  it("cross-format sanity: XML and XER canonical activities agree on dates/durations (full equivalence lands in 4.2.3)", () => {
    const xer = expectOk(parseXer(readFileSync(FIX("valid/main.xer")))).schedule;
    for (const xa of xer.activities) {
      const sa = main.activities.find((a) => a.id === xa.id)!;
      expect(sa.plannedStart).toBe(xa.plannedStart);
      expect(sa.plannedFinish).toBe(xa.plannedFinish);
      expect(sa.actualStart).toBe(xa.actualStart);
      expect(sa.actualFinish).toBe(xa.actualFinish);
      expect(sa.duration.valueHours).toBe(xa.duration.valueHours);
    }
    for (const xr of xer.relationships) {
      const sr = main.relationships.find((r) => r.id === xr.id)!;
      expect(sr.predecessorId).toBe(xr.predecessorId);
      expect(sr.successorId).toBe(xr.successorId);
      expect(sr.type).toBe(xr.type);
      expect(sr.lag.value).toBe(xr.lag.value);
    }
  });

  it("deterministic output: same bytes → identical JSON; ids sorted", () => {
    expect(JSON.stringify(parseXml(mainBytes))).toBe(JSON.stringify(parseXml(mainBytes)));
    for (const list of ["wbs", "activities", "relationships"] as const) {
      const ids = main[list].map((x) => x.id);
      expect([...ids].sort()).toEqual(ids);
    }
  });
});

/* ============ malformed fixtures ============ */
describe("XML parser — malformed fixtures", () => {
  it("xml-not-wellformed: structured malformed_xml error", () => {
    const r = parseXml(readFileSync(FIX("malformed/xml-not-wellformed.xml")));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["malformed_xml"]);
    expect(r.schedule).toBeNull();
  });

  it("xml-missing-required: missing <Status> (3004) + missing <ObjectId> (3016), plus cascade to its relationships", () => {
    const r = parseXml(readFileSync(FIX("malformed/xml-missing-required.xml")));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["missing_required", "missing_required", "unresolved_ref", "unresolved_ref"]);
    expect(r.issues.filter((i) => i.code === "missing_required").map((i) => i.message)).toEqual(
      expect.arrayContaining([expect.stringContaining("3004"), "Activity element has no ObjectId"]),
    );
    // relationships 4006/4007 referenced activity 3016, which no longer resolves
    expect(r.issues.filter((i) => i.code === "unresolved_ref").map((i) => i.message)).toEqual(
      expect.arrayContaining([expect.stringContaining("4006"), expect.stringContaining("4007")]),
    );
  });

  it("xml-duplicate-ids: duplicated activity 3003 is a duplicate_id error", () => {
    const r = parseXml(readFileSync(FIX("malformed/xml-duplicate-ids.xml")));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["duplicate_id"]);
  });
});

/* ============ security (inline; fixture bytes untouched) ============ */
describe("XML parser — security pipeline", () => {
  it("UTF-16 LE BOM rejected", () => {
    const bytes = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(mainText(), "utf16le")]));
    const r = parseXml(bytes);
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["unsupported_encoding"]);
    expect(r.issues[0].message).toContain("UTF-16");
  });

  it("UTF-16 BE BOM rejected", () => {
    const body = Buffer.from(mainText(), "utf16le").swap16();
    const bytes = new Uint8Array(Buffer.concat([Buffer.from([0xfe, 0xff]), body]));
    const r = parseXml(bytes);
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["unsupported_encoding"]);
  });

  it("NUL byte rejected anywhere in the document", () => {
    const r = parseXml(editBytes(mainText().replace("<APM", "<AP\u0000M")));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["unsupported_encoding"]);
  });

  it("DOCTYPE (with external entity payload) rejected before validation", () => {
    const r = parseXml(editBytes(mainText().replace(
      "<APM",
      '<!DOCTYPE APM [<!ENTITY xxe SYSTEM "file:///etc/passwd"><!ENTITY a "&xxe;">]>\n<APM',
    )));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["disallowed_doctype"]);
  });

  it("standalone <!ENTITY without DOCTYPE rejected", () => {
    const r = parseXml(editBytes(mainText().replace("<APM", '<!ENTITY secret "value">\n<APM')));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["entity_policy"]);
  });

  it("external-entity SYSTEM payload without DOCTYPE rejected", () => {
    const r = parseXml(editBytes(mainText().replace("<APM", '<!ENTITY r SYSTEM "http://attacker.example/evil">\n<APM')));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["entity_policy"]);
  });

  it("unsupported declared encoding rejected (file itself stays UTF-8)", () => {
    for (const e of ["UTF-16", "ISO-8859-1", "utf-16"]) {
      const r = parseXml(edited('encoding="UTF-8"', `encoding="${e}"`));
      expect(r.ok).toBe(false);
      expect(errorCodes(r)).toEqual(["unsupported_encoding"]);
    }
  });

  it("non-UTF-8 bytes rejected by fatal decode", () => {
    const r = parseXml(new Uint8Array(Buffer.from("<APM>", "latin1").map((b, i) => (i === 4 ? 0xe9 : b))));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["unsupported_encoding"]);
  });

  it("namespace URI verified, not prefix: wrong URI and missing xmlns both rejected", () => {
    const wrongUri = parseXml(edited(NS, "http://evil.example/p6"));
    expect(wrongUri.ok).toBe(false);
    expect(errorCodes(wrongUri)).toEqual(["wrong_namespace"]);
    const noNs = parseXml(edited(` xmlns="${NS}"`, ""));
    expect(noNs.ok).toBe(false);
    expect(errorCodes(noNs)).toEqual(["wrong_namespace"]);
    // a different prefix bound to the CORRECT URI is accepted (URI is what counts)
    const otherPrefix = editBytes(mainText().replace('<APM xmlns="', '<zz:APM xmlns:zz="').replace("</APM>", "</zz:APM>"));
    expect(parseXml(otherPrefix).ok).toBe(true);
  });

  it("wrong root element → unsupported_element", () => {
    const r = parseXml(editBytes(mainText().replace("<APM", "<NotAPM").replace("</APM>", "</NotAPM>")));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["unsupported_element"]);
  });
});

/* ============ validation edge cases (inline) ============ */
describe("XML parser — validation edge cases", () => {
  it("unresolved WBS reference → error", () => {
    const r = parseXml(edited("<WBSObjectId>2005</WBSObjectId>", "<WBSObjectId>9999</WBSObjectId>"));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["unresolved_ref"]);
    expect(r.issues.find((i) => i.code === "unresolved_ref")?.entity).toBe("Activity.3001");
  });

  it("unresolved relationship references (pred + succ) → two errors", () => {
    const r = parseXml(editBytes(
      mainText()
        .replace("<PredecessorActivityObjectId>3001</PredecessorActivityObjectId>", "<PredecessorActivityObjectId>999999</PredecessorActivityObjectId>")
        .replace("<SuccessorActivityObjectId>3002</SuccessorActivityObjectId>", "<SuccessorActivityObjectId>888888</SuccessorActivityObjectId>"),
    ));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["unresolved_ref", "unresolved_ref"]);
  });

  it("invalid calendar timestamp → warning, value null, parse still ok", () => {
    // 3001's <PlannedStartDate> is "2026-01-06T08:00:00" (first occurrence in document order)
    const r = expectOk(parseXml(edited("<PlannedStartDate>2026-01-06T08:00:00</PlannedStartDate>", "<PlannedStartDate>2026-02-30T10:00:00</PlannedStartDate>")));
    expect(r.schedule.activities.find((a) => a.id === "3001")?.plannedStart).toBeNull();
    expect(r.schedule.issues.some((i) => i.code === "unsupported_value" && i.message.includes("2026-02-30"))).toBe(true);
  });

  it("timestamp with explicit offset or Z → structured warning, value dropped, semantics NOT silently normalized", () => {
    const offset = expectOk(parseXml(edited("<PlannedStartDate>2026-01-06T08:00:00</PlannedStartDate>", "<PlannedStartDate>2026-01-06T08:00:00+02:00</PlannedStartDate>")));
    expect(offset.schedule.activities.find((a) => a.id === "3001")?.plannedStart).toBeNull();
    expect(offset.schedule.issues.some((i) => i.severity === "warning" && i.code === "unsupported_value" && i.message.includes("+02:00"))).toBe(true);
    const zulu = expectOk(parseXml(edited("<PlannedStartDate>2026-01-06T08:00:00</PlannedStartDate>", "<PlannedStartDate>2026-01-06T08:00:00Z</PlannedStartDate>")));
    expect(zulu.schedule.activities.find((a) => a.id === "3001")?.plannedStart).toBeNull();
    expect(zulu.schedule.issues.some((i) => i.severity === "warning" && i.code === "unsupported_value" && i.message.includes("Z"))).toBe(true);
  });

  it("unknown Status → warning + null (missing Status is the fixture-level error); unknown Type → warning + null", () => {
    const r = expectOk(parseXml(edited("<Status>Completed</Status>", "<Status>Cancelled</Status>")));
    expect(r.schedule.activities.find((a) => a.id === "3001")?.status).toBeNull();
    const t = expectOk(parseXml(edited("<Type>Task Type</Type>", "<Type>Weird Type</Type>")));
    expect(t.schedule.activities.find((a) => a.id === "3001")?.type).toBeNull();
  });

  it("PercentComplete type attribute mapped when declared, unknown type warned, absent type stays null", () => {
    const typed = expectOk(parseXml(edited("<PercentComplete>100.0</PercentComplete>", '<PercentComplete type="Physical">100.0</PercentComplete>')));
    expect(typed.schedule.activities.find((a) => a.id === "3001")?.percentComplete.type).toBe("physical");
    const unknown = expectOk(parseXml(edited("<PercentComplete>100.0</PercentComplete>", '<PercentComplete type="Bogus">100.0</PercentComplete>')));
    expect(unknown.schedule.activities.find((a) => a.id === "3001")?.percentComplete.type).toBeNull();
  });

  it("second Project element → multiple_projects warning, first wins; same ObjectId twice → duplicate_id error", () => {
    const projectBlock = mainText().match(/<Project>[\s\S]*?<\/Project>/)![0];
    const twoProjects = editBytes(mainText().replace("</Project>", `</Project>\n${projectBlock.replace("<ObjectId>1001</ObjectId>", "<ObjectId>1002</ObjectId>")}`));
    const warned = expectOk(parseXml(twoProjects));
    expect(warned.schedule.project.id).toBe("1001");
    expect(warned.schedule.issues.some((i) => i.code === "multiple_projects")).toBe(true);
    const dupProject = editBytes(mainText().replace("</Project>", `</Project>\n${projectBlock}`));
    const failed = parseXml(dupProject);
    expect(failed.ok).toBe(false);
    expect(errorCodes(failed)).toEqual(["duplicate_id"]);
  });
});

/* ============ resource limits ============ */
describe("XML parser — resource limits", () => {
  it("GLOBAL entity cap across ALL entity types combined (59 entities in main.xml)", () => {
    expect(parseXml(mainBytes, { maxEntities: 59 }).ok).toBe(true);
    const over = parseXml(mainBytes, { maxEntities: 58 });
    expect(over.ok).toBe(false);
    expect(errorCodes(over)).toEqual(["too_many_entities"]);
    expect(over.issues[0].message).toContain("59 entities");
  });

  it("mixed small file: per-type counts stay below cap, combined count trips it", () => {
    const small =
      `<?xml version="1.0" encoding="UTF-8"?>\n<APM xmlns="${NS}">\n` +
      `<Project><ObjectId>1</ObjectId><Id>P</Id><Name>N</Name></Project>\n` +
      `<WBS><ObjectId>10</ObjectId><Code>C1</Code></WBS>\n<WBS><ObjectId>11</ObjectId><Code>C2</Code><ParentObjectId>10</ParentObjectId></WBS>\n` +
      `<Activity><ObjectId>20</ObjectId><Id>A1</Id><Name>alpha</Name><WBSObjectId>10</WBSObjectId><Status>Not Started</Status><Type>Task Type</Type></Activity>\n` +
      `<Activity><ObjectId>21</ObjectId><Id>A2</Id><Name>beta</Name><WBSObjectId>10</WBSObjectId><Status>Not Started</Status><Type>Task Type</Type></Activity>\n` +
      `<Relationship><ObjectId>30</ObjectId><PredecessorActivityObjectId>20</PredecessorActivityObjectId><SuccessorActivityObjectId>21</SuccessorActivityObjectId><Type>Finish to Start</Type><Lag>0.0</Lag></Relationship>\n` +
      `</APM>\n`;
    expect(parseXml(enc(small), { maxEntities: 6 }).ok).toBe(true); // 1+2+2+1 = 6, exactly at cap
    const over = parseXml(enc(small), { maxEntities: 5 });
    expect(over.ok).toBe(false);
    expect(errorCodes(over)).toEqual(["too_many_entities"]);
    expect(over.issues[0].message).toContain("6 entities");
  });

  it("excessive nesting in unknown elements → too_many_entities (depth scan covers unmodeled structure)", () => {
    const deep = `<?xml version="1.0" encoding="UTF-8"?>\n<APM xmlns="${NS}">${"<x>".repeat(100)}deep${"</x>".repeat(100)}</APM>\n`;
    const r = parseXml(enc(deep));
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["too_many_entities"]);
    expect(r.issues[0].message).toContain("nesting depth");
  });

  it("byte cap → too_large", () => {
    const r = parseXml(mainBytes, { maxBytes: 100 });
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["too_large"]);
  });

  it("pre-parse tag cap: many unmodeled elements fail BEFORE parser.parse allocates", () => {
    // 50k <Foo> elements = 100k tags + document scaffolding — far over the cap.
    const many = `<?xml version="1.0" encoding="UTF-8"?>\n<APM xmlns="${NS}">${"<Foo>bar</Foo>".repeat(50_000)}</APM>\n`;
    const r = parseXml(enc(many), { maxTags: 50_000 });
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["too_many_entities"]);
    expect(r.issues[0].message).toContain("tag limit");
    expect(r.schedule).toBeNull();
    // valid fixture sits well under the default 500k tag budget
    expect(parseXml(mainBytes).ok).toBe(true);
    expect(parseXml(mainBytes, { maxTags: 5 }).ok).toBe(false);
  });

  it("tag cap ignores comments, CDATA and processing instructions (fake tags in noise don't count)", () => {
    const noisy =
      `<?xml version="1.0" encoding="UTF-8"?>\n<APM xmlns="${NS}">\n` +
      `<!-- ${"<fake>stuffed</fake>".repeat(500)} -->\n` +
      `<Project><Name><![CDATA[<also><fake>]]></Name><ObjectId>1</ObjectId><Id>P</Id></Project>\n` +
      `</APM>\n`;
    // real tags ≈ 9; fake ones live only in comment/CDATA noise
    const r = parseXml(enc(noisy), { maxTags: 20 });
    expect(r.ok).toBe(true);
    expect(errorCodes(r)).toEqual([]);
  });

  it("unexpected validator exception → deterministic malformed_xml, no internals leaked", () => {
    const spy = vi.spyOn(XMLValidator, "validate").mockImplementation(() => {
      throw new Error("SECRET-internal-validator-crash /d/e/f.ts:1");
    });
    let r: ReturnType<typeof parseXml>;
    try {
      r = parseXml(mainBytes);
    } finally {
      spy.mockRestore();
    }
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["malformed_xml"]);
    expect(r.issues[0].message).not.toContain("SECRET");
    expect(JSON.stringify(r.issues)).not.toContain("SECRET");
    expect(r.schedule).toBeNull();
  });

  it("unexpected parser exception → deterministic malformed_xml, no internals leaked", async () => {
    const { XMLParser } = await import("fast-xml-parser");
    const spy = vi.spyOn(XMLParser.prototype, "parse").mockImplementation(() => {
      throw new Error("SECRET-internal-parser-crash /g/h.ts:1");
    });
    let r: ReturnType<typeof parseXml>;
    try {
      r = parseXml(mainBytes);
    } finally {
      spy.mockRestore();
    }
    expect(r.ok).toBe(false);
    expect(errorCodes(r)).toEqual(["malformed_xml"]);
    expect(JSON.stringify(r.issues)).not.toContain("SECRET");
    expect(r.schedule).toBeNull();
  });

  describe("actual date column detection & source-field availability", () => {
    const xmlWithActivity = (fields: string) =>
      enc(
        `<?xml version="1.0" encoding="UTF-8"?>\n<APM xmlns="${NS}">\n` +
        `  <Project><ObjectId>1001</ObjectId><Id>P</Id><Name>Test</Name></Project>\n` +
        `  <Activity><ObjectId>2001</ObjectId><Id>A1</Id><Name>Task 1</Name><Status>Not Started</Status>${fields}</Activity>\n` +
        `</APM>\n`,
      );

    it("1. Actual-date XML elements absent", () => {
      const res = parseXml(xmlWithActivity(""));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: false, finishAvailable: false });
        expect(res.schedule.hasActualDateColumns).toBe(false);
        expect(res.schedule.activities[0].actualStart).toBeNull();
        expect(res.schedule.activities[0].actualFinish).toBeNull();
      }
    });

    it("2. Actual-date XML elements present but empty", () => {
      const res = parseXml(xmlWithActivity("<ActualStartDate></ActualStartDate><ActualFinishDate/>"));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: true, finishAvailable: true });
        expect(res.schedule.hasActualDateColumns).toBe(true);
        expect(res.schedule.activities[0].actualStart).toBeNull();
        expect(res.schedule.activities[0].actualFinish).toBeNull();
      }
    });

    it("3. ActualStartDate present with value", () => {
      const res = parseXml(xmlWithActivity("<ActualStartDate>2026-03-01T08:00:00</ActualStartDate>"));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: true, finishAvailable: false });
        expect(res.schedule.hasActualDateColumns).toBe(true);
        expect(res.schedule.activities[0].actualStart).toBe("2026-03-01T08:00:00");
        expect(res.schedule.activities[0].actualFinish).toBeNull();
      }
    });

    it("4. ActualFinishDate present with value", () => {
      const res = parseXml(xmlWithActivity("<ActualFinishDate>2026-03-10T17:00:00</ActualFinishDate>"));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: false, finishAvailable: true });
        expect(res.schedule.hasActualDateColumns).toBe(true);
        expect(res.schedule.activities[0].actualStart).toBeNull();
        expect(res.schedule.activities[0].actualFinish).toBe("2026-03-10T17:00:00");
      }
    });

    it("5. Only one actual-date element available (start only, empty)", () => {
      const res = parseXml(xmlWithActivity("<ActualStartDate/>"));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: true, finishAvailable: false });
        expect(res.schedule.hasActualDateColumns).toBe(true);
        expect(res.schedule.activities[0].actualStart).toBeNull();
        expect(res.schedule.activities[0].actualFinish).toBeNull();
      }
    });

    it("5b. Only one actual-date element available (finish only, empty)", () => {
      const res = parseXml(xmlWithActivity("<ActualFinishDate></ActualFinishDate>"));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.schedule.actualDateColumns).toEqual({ startAvailable: false, finishAvailable: true });
        expect(res.schedule.hasActualDateColumns).toBe(true);
        expect(res.schedule.activities[0].actualStart).toBeNull();
        expect(res.schedule.activities[0].actualFinish).toBeNull();
      }
    });
  });
});
