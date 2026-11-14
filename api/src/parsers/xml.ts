// Primavera P6 XML parser (Checkpoint 4.2.2), on the same canonical model as
// the XER parser (see model.ts contract: timezone-less timestamps, null for
// absent values, raw numeric strings preserved).
//
// Security pipeline (ordered, all before any DTD/entity semantics can apply):
//  1. byte cap                         → too_large
//  2. UTF-16/UTF-32 BOM rejection      → unsupported_encoding
//  3. fatal UTF-8 decode               → unsupported_encoding
//  4. NUL-byte scan                    → unsupported_encoding
//  5. DOCTYPE rejection (pre-validate) → disallowed_doctype
//  6. ENTITY rejection incl. standalone→ entity_policy
//  7. <?xml encoding?> must be UTF-8   → unsupported_encoding
//  8. root namespace URI verification  → wrong_namespace (URI, not prefix)
//  9. XMLValidator (validate-then-parse)→ malformed_xml
// 10. tag-depth pre-scan               → too_many_entities
// 11. XMLParser with processEntities:false, removeNSPrefix:true — external
//     entity resolution is impossible (no DTD reaches the parser) and entity
//     expansion cannot occur. The five predefined character entities + numeric
//     character references are decoded by hand afterwards (decodeCharRefs) so
//     "&amp;" values round-trip while no entity machinery is ever enabled.
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { normalizeNumber, normalizeTimestamp, bySourceId, ParseIssue, ParseResult, Schedule, SCHEMA_VERSION } from "./model";

const P6_NS = "http://xmlns.oracle.com/Primavera/P6/V19.12/API/BusinessObjects";
const MB = 1024 * 1024;
const MAX_BYTES_DEFAULT = Number(process.env.UPLOAD_MAX_MB ?? 50) * MB;
// Same record budget scale as the XER parser (100k). Counts modeled entities
// only (projects + WBS + activities + relationships); unmodeled elements are
// bounded separately by the byte cap and the nesting-depth scan below.
const MAX_ENTITIES_DEFAULT = 100_000;
// P6 exports nest ~3 deep (APM > Project > fields); 64 is generous headroom.
const MAX_DEPTH_DEFAULT = 64;
// Total element tags: ~6 tags per modeled entity in practice, so 500k covers
// the 100k-entity budget with headroom while failing BEFORE parser.parse()
// allocates the object graph for unmodeled element-heavy input.
const MAX_TAGS_DEFAULT = 500_000;

const STATUS_MAP: Record<string, "completed" | "in_progress" | "not_started"> = {
  "Completed": "completed",
  "In Progress": "in_progress",
  "Not Started": "not_started",
};
const TYPE_MAP: Record<string, "task" | "start_milestone" | "finish_milestone"> = {
  "Task Type": "task",
  "Start Milestone": "start_milestone",
  "Finish Milestone": "finish_milestone",
};
const REL_TYPE_MAP: Record<string, "FS" | "SS" | "FF" | "SF"> = {
  "Finish to Start": "FS", "Start to Start": "SS", "Finish to Finish": "FF", "Start to Finish": "SF",
};
const PCT_TYPE_MAP: Record<string, "physical" | "duration" | "units"> = {
  physical: "physical", duration: "duration", units: "units",
};

export type XmlParseOptions = { maxBytes?: number; maxEntities?: number; maxDepth?: number; maxTags?: number };

// fast-xml-parser runs with processEntities:false, so character references
// arrive literally. Decode ONLY the five predefined XML entities and numeric
// character references — no named/external entities exist at this point
// (DOCTYPE and ENTITY are already rejected, so nothing here can resolve I/O).
function decodeCharRefs(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos|#x[0-9A-Fa-f]+|#\d+);/g, (raw, name: string) => {
    if (name === "amp") return "&";
    if (name === "lt") return "<";
    if (name === "gt") return ">";
    if (name === "quot") return '"';
    if (name === "apos") return "'";
    const cp = name[1] === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return raw;
    return String.fromCodePoint(cp);
  });
}

// Leaf nodes come back as strings, or as attribute objects with "#text" when
// the source element carries attributes (e.g. <PercentComplete type="...">).
function textOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && typeof (v as Record<string, unknown>)["#text"] === "string") {
    return (v as Record<string, unknown>)["#text"] as string;
  }
  return "";
}

// Strips comments, CDATA and processing instructions so the tag scans below
// see only real element markup.
function scrubXmlNoise(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "");
}
// Matches any element tag (open/close/self-close). The name charset is
// intentionally broad (XML names may be non-ASCII) so unusual-but-valid
// markup cannot bypass the depth or tag-count limits.
const TAG_RE = /<(\/?)([^<>/!\s]+)(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/g;

// Max tag nesting depth of the document. Runs AFTER XMLValidator, so the tag
// stream is well-formed and the stack math is reliable even for structures we
// do not model.
function maxTagDepth(text: string): number {
  let depth = 0;
  let max = 0;
  for (const m of scrubXmlNoise(text).matchAll(TAG_RE)) {
    if (m[1]) depth--;
    else if (!m[3] && ++depth > max) max = depth;
  }
  return max;
}

// Total element tags in the document — bounds unmodeled structures (and their
// parsed-object memory) BEFORE parser.parse() allocates anything.
function countTags(text: string): number {
  return [...scrubXmlNoise(text).matchAll(TAG_RE)].length;
}

export function parseXml(input: Uint8Array, opts: XmlParseOptions = {}): ParseResult {
  const maxBytes = opts.maxBytes ?? MAX_BYTES_DEFAULT;
  const maxEntities = opts.maxEntities ?? MAX_ENTITIES_DEFAULT;
  const maxDepth = opts.maxDepth ?? MAX_DEPTH_DEFAULT;
  const maxTags = opts.maxTags ?? MAX_TAGS_DEFAULT;
  const issues: ParseIssue[] = [];
  const error = (code: string, message: string, entity: string | null = null, line: number | null = null) =>
    issues.push({ severity: "error", code, message, entity, line });
  const warn = (code: string, message: string, entity: string | null = null, line: number | null = null) =>
    issues.push({ severity: "warning", code, message, entity, line });

  let bytes = input;
  if (bytes.length > maxBytes) {
    error("too_large", `XML exceeds the ${Math.round(maxBytes / MB)} MB limit (${bytes.length} bytes)`, null, null);
    return { ok: false, schedule: null, issues };
  }
  // BOM: UTF-8 is stripped; UTF-16/UTF-32 byte-order marks are rejected — the
  // format contract is UTF-8 only.
  const bom32le = bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0x00 && bytes[3] === 0x00;
  const bom32be = bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0xfe && bytes[3] === 0xff;
  const bom16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  if (bom16 && !bom32le) {
    error("unsupported_encoding", "UTF-16 byte-order mark detected; XML imports are UTF-8 only", null, null);
    return { ok: false, schedule: null, issues };
  }
  if (bom32be || bom32le) {
    error("unsupported_encoding", "UTF-32 byte-order mark detected; XML imports are UTF-8 only", null, null);
    return { ok: false, schedule: null, issues };
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    error("unsupported_encoding", "file is not valid UTF-8; XML imports are UTF-8 only", null, null);
    return { ok: false, schedule: null, issues };
  }
  if (text.includes("\u0000")) {
    error("unsupported_encoding", "NUL byte detected in input — binary content is not accepted", null, null);
    return { ok: false, schedule: null, issues };
  }
  // DTD and entity machinery are rejected before validation or parsing, on the
  // raw text — standalone <!ENTITY (no DOCTYPE) is caught here too.
  if (/<!DOCTYPE/i.test(text)) {
    error("disallowed_doctype", "DOCTYPE declarations are not accepted", null, null);
    return { ok: false, schedule: null, issues };
  }
  if (/<!ENTITY/i.test(text)) {
    error("entity_policy", "ENTITY declarations are not accepted", null, null);
    return { ok: false, schedule: null, issues };
  }
  // Declared encoding, if any, must be UTF-8. This check is on the declared
  // value only — actual byte decoding already happened strictly as UTF-8 above.
  const encDecl = /<\?xml[^>]*?encoding\s*=\s*("([^"]*)"|'([^']*)')/i.exec(text);
  const declaredEnc = encDecl?.[2] ?? encDecl?.[3];
  if (declaredEnc !== undefined && declaredEnc.toLowerCase() !== "utf-8") {
    error("unsupported_encoding", `declared XML encoding "${declaredEnc}" is not supported; UTF-8 only`, null, null);
    return { ok: false, schedule: null, issues };
  }
  // Namespace URI verification on the RAW root tag — prefixes are never
  // trusted (a "p:" prefix could bind to any URI).
  const strippedHead = text.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const rootTag = /<([A-Za-z_][\w.-]*(?::[\w.-]+)?)((?:"[^"]*"|'[^']*'|[^>"'])*?)>/.exec(strippedHead);
  if (!rootTag) {
    error("malformed_xml", "no root element found", null, null);
    return { ok: false, schedule: null, issues };
  }
  const rootPrefix = rootTag[1].includes(":") ? rootTag[1].slice(0, rootTag[1].indexOf(":")) : null;
  let boundUri: string | null = null;
  for (const m of rootTag[2].matchAll(/xmlns(?::([A-Za-z_][\w.-]*))?\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    const declPrefix = m[1] ?? null;
    const uri = m[3] ?? m[4];
    if (declPrefix === rootPrefix) boundUri = uri;
  }
  if (boundUri === null) {
    error("wrong_namespace", `root element <${rootTag[1]}> has no namespace declaration; expected the P6 V19.12 namespace`, rootTag[1], null);
    return { ok: false, schedule: null, issues };
  }
  if (boundUri !== P6_NS) {
    error("wrong_namespace", `namespace "${boundUri}" is not supported; expected "${P6_NS}"`, rootTag[1], null);
    return { ok: false, schedule: null, issues };
  }
  // Validate before parsing (validate-then-parse). The library call is wrapped:
  // any unexpected exception becomes a deterministic structured result — never
  // a throw, and never internal error details (message or stack) leaked out.
  let validated: true | { err: { msg: string; line?: number } };
  try {
    validated = XMLValidator.validate(text) as true | { err: { msg: string; line?: number } };
  } catch {
    error("malformed_xml", "XML could not be validated", null, null);
    return { ok: false, schedule: null, issues };
  }
  if (validated !== true) {
    const err = validated.err;
    error("malformed_xml", `XML is not well-formed: ${err.msg}`, null, err.line ?? null);
    return { ok: false, schedule: null, issues };
  }
  // Nesting protection for structures we do not model.
  const depth = maxTagDepth(text);
  if (depth > maxDepth) {
    error("too_many_entities", `nesting depth ${depth} exceeds the ${maxDepth} limit`, null, null);
    return { ok: false, schedule: null, issues };
  }
  // Pre-parse tag budget: fail BEFORE parser.parse() allocates the object
  // graph, so unmodeled element-heavy input cannot amplify memory.
  const tagCount = countTags(text);
  if (tagCount > maxTags) {
    error("too_many_entities", `file exceeds the ${maxTags}-tag limit (${tagCount} tags)`, null, null);
    return { ok: false, schedule: null, issues };
  }

  const parser = new XMLParser({
    removeNSPrefix: true, // default and prefixed namespace variants parse identically
    processEntities: false, // entity machinery disabled; decodeCharRefs handles safe char refs
    ignoreDeclaration: true,
    ignoreAttributes: false,
    attributeNamePrefix: "",
    parseTagValue: false, // keep raw strings ("16.0") for rawValue preservation
    parseAttributeValue: false,
    isArray: (name) => name === "Project" || name === "WBS" || name === "Activity" || name === "Relationship",
  });
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(text) as Record<string, unknown>;
  } catch {
    // Defensive: validator+parse are empirically non-throwing on tested hostile
    // inputs; if the library ever throws, fail deterministically without
    // leaking exception internals.
    error("malformed_xml", "XML could not be parsed", null, null);
    return { ok: false, schedule: null, issues };
  }
  if (!doc || typeof doc !== "object" || !("APM" in doc) || typeof doc.APM !== "object") {
    error("unsupported_element", `root element must be <APM> in the P6 V19.12 namespace`, rootTag[1], null);
    return { ok: false, schedule: null, issues };
  }
  const apm = doc.APM as Record<string, unknown>;
  const childrenOf = (name: string): Record<string, unknown>[] => {
    const v = apm[name];
    return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
  };

  /* ---------- Project ---------- */
  const projectEls = childrenOf("Project");
  if (projectEls.length === 0) {
    error("missing_required", "document contains no <Project> element", "Project", null);
    return { ok: false, schedule: null, issues };
  }
  if (projectEls.length > 1) {
    warn("multiple_projects", `document contains ${projectEls.length} <Project> elements; only the first forms this schedule`, "Project", null);
  }
  const projectsSeen = new Set<string>();
  let projectEl: Record<string, unknown> | null = null;
  for (const el of projectEls) {
    const id = textOf(el["ObjectId"]).trim();
    if (id === "") {
      error("missing_required", "Project element has no ObjectId", "Project.ObjectId", null);
      continue;
    }
    if (projectsSeen.has(id)) {
      error("duplicate_id", `duplicate project id ${id}`, `Project.${id}`, null);
      continue;
    }
    projectsSeen.add(id);
    if (projectEl === null) projectEl = el;
  }
  if (projectEl === null) return { ok: false, schedule: null, issues };
  const pText = (name: string): string => decodeCharRefs(textOf(projectEl![name]).trim());
  const projectId = pText("ObjectId");
  if (projectId === "") {
    error("missing_required", "Project element has no ObjectId", "Project.ObjectId", null);
    return { ok: false, schedule: null, issues };
  }
  const pNorm = (name: string): string | null => {
    const raw = pText(name);
    if (raw === "") return null;
    const n = normalizeTimestamp(raw);
    if (n.code) warn(n.code, `project: unparseable timestamp '${raw}' in <${name}>`, `Project.${projectId}`, null);
    return n.value;
  };

  /* ---------- WBS ---------- */
  const wbsNodes: Schedule["wbs"] = [];
  const wbsIds = new Set<string>();
  for (const el of childrenOf("WBS")) {
    const id = textOf(el["ObjectId"]).trim();
    if (id === "") {
      error("missing_required", "WBS element has no ObjectId", "WBS.ObjectId", null);
      continue;
    }
    if (wbsIds.has(id)) {
      error("duplicate_id", `duplicate WBS id ${id}`, `WBS.${id}`, null);
      continue;
    }
    wbsIds.add(id);
    const parent = textOf(el["ParentObjectId"]).trim();
    // P6 XML has no explicit root flag; a WBS element without a parent IS the
    // project root node.
    const isRoot = parent === "";
    wbsNodes.push({
      id,
      parentId: isRoot ? null : parent,
      name: decodeCharRefs(textOf(el["Name"]).trim()) || null,
      code: textOf(el["Code"]).trim() || null,
      isProjectRoot: isRoot,
    });
  }
  const wbsById = new Map(wbsNodes.map((n) => [n.id, n]));
  for (const node of wbsNodes) {
    if (node.parentId && !wbsById.has(node.parentId)) {
      error("unresolved_ref", `WBS ${node.id} references missing parent ${node.parentId}`, `WBS.${node.id}`, null);
    }
  }

  /* ---------- Activity ---------- */
  const activities: Schedule["activities"] = [];
  const activityIds = new Set<string>();
  for (const el of childrenOf("Activity")) {
    const id = textOf(el["ObjectId"]).trim();
    if (id === "") {
      error("missing_required", "Activity element has no ObjectId", "Activity.ObjectId", null);
      continue;
    }
    if (activityIds.has(id)) {
      error("duplicate_id", `duplicate activity id ${id}`, `Activity.${id}`, null);
      continue;
    }
    activityIds.add(id);
    const name = decodeCharRefs(textOf(el["Name"]).trim());
    if (name === "") error("missing_required", `activity ${id} has no <Name>`, "Activity.Name", null);
    const status = textOf(el["Status"]).trim();
    const mappedStatus = STATUS_MAP[status] ?? null;
    if (status === "") error("missing_required", `activity ${id} has no <Status>`, "Activity.Status", null);
    else if (!mappedStatus) warn("unsupported_value", `activity ${id}: unknown <Status> '${status}' — preserved as null`, `Activity.${id}`, null);
    const xmlType = textOf(el["Type"]).trim();
    const mappedType = TYPE_MAP[xmlType] ?? null;
    if (xmlType === "" || !mappedType) warn("unsupported_value", `activity ${id}: <Type> '${xmlType}' is missing or unsupported — preserved as null`, `Activity.${id}`, null);
    const wbsId = textOf(el["WBSObjectId"]).trim();
    if (wbsId !== "" && !wbsById.has(wbsId)) {
      error("unresolved_ref", `activity ${id} references missing WBS ${wbsId}`, `Activity.${id}`, null);
    }
    const durRaw = textOf(el["PlannedDuration"]).trim();
    const dur = normalizeNumber(durRaw);
    if (dur.code) warn(dur.code, `activity ${id}: unparseable <PlannedDuration> '${durRaw}'`, `Activity.${id}`, null);
    const pctNode = el["PercentComplete"];
    let pctValue: number | null = null;
    let pctType: "physical" | "duration" | "units" | null = null;
    let pctRaw: string | null = null;
    if (pctNode !== undefined) {
      pctRaw = textOf(pctNode).trim();
      const pct = normalizeNumber(pctRaw);
      if (pct.code) warn(pct.code, `activity ${id}: unparseable <PercentComplete> '${pctRaw}'`, `Activity.${id}`, null);
      else pctValue = pct.value;
      if (pctRaw !== "") {
        const declared = (typeof pctNode === "object" && pctNode !== null ? String((pctNode as Record<string, unknown>)["type"] ?? "") : "").toLowerCase();
        if (declared === "") pctType = null; // source declares no type — none is invented
        else if (PCT_TYPE_MAP[declared]) pctType = PCT_TYPE_MAP[declared];
        else warn("unsupported_value", `activity ${id}: unknown PercentComplete type '${declared}'`, `Activity.${id}`, null);
      }
    }
    const norm = (elem: string): string | null => {
      const raw = textOf(el[elem]).trim();
      if (raw === "") return null;
      const n = normalizeTimestamp(raw);
      if (n.code) warn(n.code, `activity ${id}: unparseable timestamp '${raw}' in <${elem}>`, `Activity.${id}`, null);
      return n.value;
    };
    // Phase 5 raw captures (optional elements; absent -> null). Same
    // plain-number treatment as <PlannedDuration>. Remaining duration is
    // never derived from other fields. Constraint elements are NOT captured:
    // the element names/structure in real P6 XML are unverified (see
    // docs/P6_COMPATIBILITY_SPEC.md) and would be guesswork.
    const remRaw = textOf(el["RemainingDuration"]).trim();
    const rem = remRaw === "" ? { value: null, code: null } : normalizeNumber(remRaw);
    if (rem.code) warn(rem.code, `activity ${id}: unparseable <RemainingDuration> '${remRaw}'`, `Activity.${id}`, null);
    activities.push({
      id,
      code: textOf(el["Id"]).trim() || null,
      name,
      wbsId: wbsId || null,
      calendarId: textOf(el["CalendarObjectId"]).trim() || null,
      type: mappedType,
      status: mappedStatus,
      plannedStart: norm("PlannedStartDate"),
      plannedFinish: norm("PlannedFinishDate"),
      actualStart: norm("ActualStartDate"),
      actualFinish: norm("ActualFinishDate"),
      duration: { valueHours: dur.value, rawValue: durRaw === "" ? null : durRaw },
      remainingDuration: { valueHours: rem.value, rawValue: remRaw === "" ? null : remRaw },
      constraint: { typeRaw: null, date: null },
      percentComplete: pctRaw ? { value: pctValue, type: pctType, rawValue: pctRaw } : { value: null, type: null, rawValue: null },
    });
  }

  /* ---------- Relationship ---------- */
  const relationships: Schedule["relationships"] = [];
  const relationshipIds = new Set<string>();
  for (const el of childrenOf("Relationship")) {
    const id = textOf(el["ObjectId"]).trim();
    if (id === "") {
      error("missing_required", "Relationship element has no ObjectId", "Relationship.ObjectId", null);
      continue;
    }
    if (relationshipIds.has(id)) {
      error("duplicate_id", `duplicate relationship id ${id}`, `Relationship.${id}`, null);
      continue;
    }
    relationshipIds.add(id);
    const predecessorId = textOf(el["PredecessorActivityObjectId"]).trim();
    const successorId = textOf(el["SuccessorActivityObjectId"]).trim();
    if (!activityIds.has(predecessorId)) error("unresolved_ref", `relationship ${id} references missing predecessor activity ${predecessorId}`, predecessorId, null);
    if (!activityIds.has(successorId)) error("unresolved_ref", `relationship ${id} references missing successor activity ${successorId}`, successorId, null);
    const rawType = textOf(el["Type"]).trim();
    const type = REL_TYPE_MAP[rawType] ?? null;
    if (rawType !== "" && !type) warn("unsupported_value", `relationship ${id}: unknown <Type> '${rawType}'`, rawType, null);
    else if (rawType === "") warn("unsupported_value", `relationship ${id}: <Type> missing — preserved as null`, `Relationship.${id}`, null);
    const lagRaw = textOf(el["Lag"]).trim();
    const lag = normalizeNumber(lagRaw);
    if (lag.code) warn(lag.code, `relationship ${id}: unparseable <Lag> '${lagRaw}'`, `Relationship.${id}`, null);
    // The P6 XML API defines <Lag> in hours (format contract, like XER's
    // lag_hr_cnt column name) — not inferred from values.
    relationships.push({
      id,
      predecessorId,
      successorId,
      type,
      lag: { value: lag.value, unit: lagRaw !== "" && lag.value !== null ? "hour" : null, rawValue: lagRaw === "" ? null : lagRaw },
    });
  }

  /* ---------- GLOBAL entity budget (projects + WBS + activities + relationships) ---------- */
  const entityCount = projectEls.length + wbsNodes.length + activities.length + relationships.length;
  if (entityCount > maxEntities) {
    error("too_many_entities", `file exceeds the ${maxEntities}-entity limit (${entityCount} entities: ${projectEls.length} projects, ${wbsNodes.length} WBS, ${activities.length} activities, ${relationships.length} relationships)`, null, null);
    return { ok: false, schedule: null, issues };
  }
  if (issues.some((x) => x.severity === "error")) return { ok: false, schedule: null, issues };

  const activityElements = childrenOf("Activity");
  const startAvailable = activityElements.some((el) => "ActualStartDate" in el);
  const finishAvailable = activityElements.some((el) => "ActualFinishDate" in el);
  const actualDateColumns = {
    startAvailable,
    finishAvailable,
  };
  const hasActualDateColumns = startAvailable || finishAvailable;

  /* ---------- assemble (deterministic: fixed field order + stable sort) ---------- */
  const schedule: Schedule = {
    source: "xml",
    schemaVersion: SCHEMA_VERSION,
    parserVersion: "xml/1.0.0",
    timezone: null,
    project: {
      id: projectId,
      code: pText("Id") || null,
      name: pText("Name") || null,
      plannedStart: pNorm("PlannedStartDate"),
      plannedFinish: pNorm("PlannedFinishDate"),
      dataDate: pNorm("DataDate"),
      calendarId: null,
    },
    wbs: wbsNodes.sort(bySourceId),
    // XML calendar DEFINITIONS are not captured: the fixture set carries no
    // <Calendar> elements and real P6 XML calendar structure is unverified —
    // the CalendarObjectId activity reference is preserved (see spec §4).
    calendars: [],
    activities: activities.sort(bySourceId),
    relationships: relationships.sort(bySourceId),
    issues,
    hasActualDateColumns,
    actualDateColumns,
  };
  return { ok: true, schedule, issues };
}
