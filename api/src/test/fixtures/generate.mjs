// Synthetic P6-style fixture generator — original data, NOT derived from any
// third-party sample. Regenerate: node generate.mjs ; verify: node generate.mjs --check
// The --check mode runs structural text self-checks only (it is not a parser).
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NS = "http://xmlns.oracle.com/Primavera/P6/V19.12/API/BusinessObjects";
const CHECK_ONLY = process.argv.includes("--check");

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pad = (n) => String(n).padStart(2, "0");
const DAY = 86400000;
const BASE = Date.UTC(2026, 0, 5, 8, 0);
const xerD = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:00`;
};
const isoD = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:00:00`;
};

/* ---------- canonical dataset (single source for XER and XML) ---------- */
const PROJECT = {
  id: "1001", short: "SYN-2026-A", name: "Synthetic Bridge & Metro Programme · 桥梁工程",
  planStart: BASE, lastRecalc: Date.UTC(2026, 5, 1, 8, 0), plannedFinish: Date.UTC(2026, 11, 20, 17, 0),
};
const WBS = [
  { id: "2001", parent: "", name: "Synthetic Programme · 综合项目", code: "SYN.1" },
  { id: "2002", parent: "2001", name: "Civil works · 土建工程", code: "SYN.1.1" },
  { id: "2003", parent: "2001", name: "Systems · 系统集成", code: "SYN.1.2" },
  { id: "2004", parent: "2001", name: "Commissioning · 调试", code: "SYN.1.3" },
  { id: "2005", parent: "2002", name: "Foundations · 基础", code: "SYN.1.1.1" },
  { id: "2006", parent: "2002", name: "Superstructure · 上部结构", code: "SYN.1.1.2" },
  { id: "2007", parent: "2003", name: "Traction power · 牵引供电", code: "SYN.1.2.1" },
  { id: "2008", parent: "2003", name: "", code: "SYN.1.2.2" }, // Name intentionally missing (optional field)
];
const NAMES = [
  "Piling start survey · 放线", "Excavation · 开挖", "Foundation concrete · 基础混凝土", "Pier reinforcement · 桥墩钢筋",
  "Pier pour zone A · 浇筑 A 区", "Deck falsework · 支架搭设", "Notice to proceed · 开工令", "Bearing installation · 支座安装",
  "Deck girder delivery · 运梁到位", "Girder erection · 架梁", "Cable ducting · 电缆预埋", "Track survey · 轨道测量",
  "Rail fixing · 扣件安装", "Railway handover · 铁路移交", "Traction substation · 牵引变电所", "Overhead line · 架空线",
  "SCADA wiring · 综合监控接线", "Signalling racks · 信号机柜", "Point machine · 转辙机", "Signal bench test · 测试台测试",
  "System integration · 系统联调", "Power-up authorisation · 送电授权", "Train simulation · 模拟运行", "Commissioning manual · 调试手册",
  "Static test plan · 静态调试", "Dynamic test run · 动态调试", "Witness test · 见证测试", "Punch walkdown · 尾项巡检",
  "Punch closeout · 销项管理", "Operator training · 操作培训", "Spare catalogue · 备件目录", "Trial operation · 试运营",
  "Performance test · 性能考核", "Project completion · 竣工",
];
// 34 activities: 15 completed (i <= 14), 8 active (i: 15–20, 22, 23), 11 not-started (i: 21, 24–33)
const MILESTONE = { 6: "Start Milestone", 13: "Finish Milestone", 21: "Start Milestone", 33: "Finish Milestone" };
const ACTIVE_LIST = [15, 16, 17, 18, 19, 20, 22, 23];
const ACTIVE_PCT = ["20.0", "35.0", "50.0", "65.0", "40.0", "55.0", "25.0", "70.0"];
const statusOf = (i) => (i <= 14 ? "completed" : i === 21 || i >= 24 ? "not-started" : "active");
const STATUS_XER = { completed: "TK_Complete", active: "TK_Active", "not-started": "TK_NotStart" };
const STATUS_XML = { completed: "Completed", active: "In Progress", "not-started": "Not Started" };

// Raw P6-style constraint type codes (captured verbatim by the parser; semantics unverified — see docs/P6_COMPATIBILITY_SPEC.md)
const CSTR = { 21: "CS_MSO", 24: "CS_Mandatory" };
const TASKS = NAMES.map((name, i) => {
  const id = String(3001 + i);
  const ms = MILESTONE[i] ?? null;
  const status = statusOf(i);
  const start =
    status === "completed" ? BASE + (1 + (i % 4)) * DAY
    : status === "active" ? BASE + (18 + (i - 15) * 2) * DAY
    : BASE + (40 + (i - 21) * 4) * DAY;
  const durH = ms ? "0" : String((2 + (i % 4)) * 8);
  const finish = ms ? start : start + Number(durH) * DAY / 24 / 8;
  const wbs = i <= 4 ? "2005" : i <= 10 ? "2006" : i <= 16 ? "2007" : i <= 22 ? "2008" : "2004";
  return {
    id, code: `SYNT${id}`, name, wbs, ms, status, durH, finish, startDate: start, clndr: id === "3010" || id === "3024" ? "" : "1",
    pct: status === "completed" ? "100.0" : status === "active" ? ACTIVE_PCT[ACTIVE_LIST.indexOf(i)] : "",
    actualStart: status === "not-started" ? null : start,
    actualFinish: status === "completed" && ms !== "Start Milestone" ? finish : null,
    // Phase 5 raw-capture fields: remaining duration is DECLARED source data
    // (completed 0 / active durH-8 / not-started = planned), constraints are
    // raw type codes on two tasks — the parser captures both verbatim.
    remainH: status === "completed" ? "0" : status === "active" ? String(Number(durH) - 8) : durH,
    cstr: CSTR[i] ?? "",
    cstrDate: CSTR[i] ? start : null,
  };
});

// [predecessorId, successorId, code, lagHours] — 16 rows: FS×8, SS×3, FF×3, SF×2
const PREDS = [
  ["3001", "3002", "PR_FS", "0"], ["3002", "3003", "PR_FS", "0"], ["3003", "3004", "PR_FS", "64"],
  ["3004", "3005", "PR_FS", "-48"], ["3005", "3006", "PR_FS", "0"], ["3015", "3016", "PR_FS", "0"],
  ["3016", "3017", "PR_FS", "0"], ["3019", "3020", "PR_FS", "0"], ["3006", "3007", "PR_SS", "0"],
  ["3009", "3011", "PR_SS", "16"], ["3020", "3021", "PR_SS", "0"], ["3002", "3008", "PR_FF", "0"],
  ["3013", "3015", "PR_FF", "24"], ["3024", "3026", "PR_FF", "0"], ["3009", "3012", "PR_SF", "0"],
  ["3018", "3021", "PR_SF", "-24"],
];

/* ---------- minimal dataset (separate small fixture) ---------- */
const MINI_PROJECT = { ...PROJECT, short: "SYN-MINI", name: "Minimal Synthetic · 最小合成样例" };
const MINI_WBS = [{ id: "2100", parent: "", name: "Minimal node", code: "MI.1" }];
const MINI_TASKS = [
  { id: "3101", code: "MI101", name: "Minimal task · 最小任务", wbs: "2100", ms: null, status: "completed",
    durH: "16", pct: "100.0", startDate: BASE, finish: BASE + DAY, actualStart: BASE, actualFinish: BASE + DAY, clndr: "1" },
  { id: "3102", code: "MI102", name: "Minimal finish milestone", wbs: "2100", ms: "Finish Milestone", status: "not-started",
    durH: "0", pct: "", startDate: BASE + DAY, finish: BASE + DAY, actualStart: null, actualFinish: null, clndr: "1" },
];
const MINI_PREDS = [["3101", "3102", "PR_FS", "0"]];

/* ---------- XER serialization ---------- */
const TASK_FIELDS = {
  main: ["task_id", "proj_id", "wbs_id", "clndr_id", "task_code", "task_name", "task_type", "status_code",
    "target_start_date", "target_end_date", "actual_start_date", "actual_end_date", "target_drtn_hr_cnt",
    "cstr_type", "cstr_date", "remain_drtn_hr_cnt"], // Phase 5: constraint + remaining duration captured raw
  mini: ["task_id", "task_code", "task_name", "task_type", "status_code", "phys_complete_pct", "wbs_id",
    "proj_id", "target_start_date", "target_end_date", "target_drtn_hr_cnt"], // reordered; phys column present
};
const WBS_FIELDS = {
  main: ["wbs_id", "proj_id", "obs_id", "parent_wbs_id", "wbs_name", "proj_node_flag"],
  mini: ["wbs_id", "parent_wbs_id", "wbs_name", "proj_id", "obs_id", "proj_node_flag"], // reordered (dynamic-map exercise)
};
const wbsRows = (wbs, projId) => wbs.map((w) => ({
  wbs_id: w.id, proj_id: projId, obs_id: "", parent_wbs_id: w.parent, wbs_name: w.name,
  proj_node_flag: w.parent === "" ? "Y" : "N",
}));

// Per-table rows pick their fields by name at serialization time → dynamic %F
// mapping is exercised both here (different order/columns per variant) and by
// the reader side of future parser tests.
const xerDataset = (kind, ds) => {
  const pick = (fields, rows) => ({ fields, rows: rows.map((r) => fields.map((f) => r[f] ?? "")) });
  const tables = [
    pick(["curr_id", "curr_symbol"], [["1", "USD"]]),
    ds.p6fields
      ? pick(["clndr_id", "clndr_type", "clndr_name", "day_hr_cnt", "default_flag", "base_clndr_id", "clndr_data"],
          [{ clndr_id: "1", clndr_type: "Normal", clndr_name: "Standard 5×8h · 标准日历", day_hr_cnt: "8", default_flag: "Y", base_clndr_id: "", clndr_data: "ENCODED:BLOB:NOT:PARSED" }])
      : pick(["clndr_id", "clndr_type", "clndr_name"], [{ clndr_id: "1", clndr_type: "Normal", clndr_name: "Standard 5×8h · 标准日历" }]),
    pick(
      ["proj_id", "proj_short_name", "proj_name", "plan_start_date", "last_recalc_date"],
      [{ proj_id: ds.project.id, proj_short_name: ds.project.short, proj_name: ds.project.name,
        plan_start_date: xerD(ds.project.planStart), last_recalc_date: xerD(ds.project.lastRecalc) }],
    ),
    pick(WBS_FIELDS[kind], wbsRows(ds.wbs, ds.project.id)),
    pick(TASK_FIELDS[kind], taskRows(ds.tasks, ds.project.id)),
    pick(
      ["task_pred_id", "task_id", "pred_task_id", "pred_type", "lag_hr_cnt"],
      ds.preds.map((p, i) => ({ task_pred_id: String(4001 + i), task_id: p[1], pred_task_id: p[0], pred_type: p[2], lag_hr_cnt: p[3] })),
    ),
  ];
  const names = ["CURRTYPE", "CALENDAR", "PROJECT", "PROJWBS", "TASK", "TASKPRED"];
  return names.map((name, i) => ({ name, ...tables[i] }));
};

// Row serialization: fields are picked by NAME from the dataset — the column
// order comes from TASK_FIELDS, so both generator variants exercise dynamic %F.
function taskRows(tasks, projId) {
  return tasks.map((t) => ({
    task_id: t.id,
    proj_id: projId,
    wbs_id: t.wbs, clndr_id: t.clndr, task_code: t.code, task_name: t.name,
    task_type: t.ms ? "TT_Mile" : "TT_Task", status_code: STATUS_XER[t.status], phys_complete_pct: t.pct,
    target_start_date: xerD(t.startDate), target_end_date: xerD(t.finish),
    actual_start_date: t.actualStart != null ? xerD(t.actualStart) : "",
    actual_end_date: t.actualFinish != null ? xerD(t.actualFinish) : "",
    target_drtn_hr_cnt: t.durH,
    cstr_type: t.cstr ?? "",
    cstr_date: t.cstrDate != null ? xerD(t.cstrDate) : "",
    remain_drtn_hr_cnt: t.remainH ?? t.durH,
  }));
}

const TABLE_BLOCK = (name, fields, rows, marker) => {
  const lines = [`\t%T\t${name}`, `\t%F\t${fields.join("\t")}`];
  for (const r of rows) lines.push(`\t%R\t${r.join("\t")}`);
  if (marker) lines.push("\t%E");
  return lines;
};
const ERMHDR = "ERMHDR\t19.12\t2026-01-01\tProject\tfixture\tScheduleIQ\tSyntheticFixture\t19.12\tUSD\tEnglish";
const xerFile = (tables, { eol, markers }) => [ERMHDR, ...tables.flatMap((t) => TABLE_BLOCK(t.name, t.fields, t.rows, markers))].join(eol) + eol;

/* ---------- XML serialization ---------- */
const TYPE_XML = { PR_FS: "Finish to Start", PR_SS: "Start to Start", PR_FF: "Finish to Finish", PR_SF: "Start to Finish" };
const xmlDoc = (ds, prefix) => {
  const p = (t) => (prefix ? `p:${t}` : t);
  const L = ["<?xml version=\"1.0\" encoding=\"UTF-8\"?>"];
  L.push(prefix ? `<p:APM xmlns:p="${NS}">` : `<APM xmlns="${NS}">`);
  L.push(`    <${p("Project")}>`);
  L.push(`        <ObjectId>${ds.project.id}</ObjectId>`);
  L.push(`        <Id>${esc(ds.project.short)}</Id>`);
  L.push(`        <Name>${esc(ds.project.name)}</Name>`);
  L.push(`        <PlannedStartDate>${isoD(ds.project.planStart)}</PlannedStartDate>`);
  if (!ds.mini) L.push(`        <PlannedFinishDate>${isoD(ds.project.plannedFinish)}</PlannedFinishDate>`);
  L.push(`        <DataDate>${isoD(ds.project.lastRecalc)}</DataDate>`);
  L.push(`    </${p("Project")}>`);
  for (const w of ds.wbs) {
    L.push(`    <${p("WBS")}>`);
    L.push(`        <ObjectId>${w.id}</ObjectId>`);
    L.push(`        <Code>${w.code}</Code>`);
    if (w.name) L.push(`        <Name>${esc(w.name)}</Name>`); // optional: intentionally absent on 2008
    if (w.parent) L.push(`        <ParentObjectId>${w.parent}</ParentObjectId>`);
    L.push(`    </${p("WBS")}>`);
  }
  for (const t of ds.tasks) {
    L.push(`    <${p("Activity")}>`);
    L.push(`        <ObjectId>${t.id}</ObjectId>`);
    L.push(`        <Id>${t.code}</Id>`);
    L.push(`        <Name>${esc(t.name)}</Name>`);
    L.push(`        <WBSObjectId>${t.wbs}</WBSObjectId>`);
    L.push(`        <Status>${STATUS_XML[t.status]}</Status>`);
    L.push(`        <Type>${t.ms ?? "Task Type"}</Type>`);
    L.push(`        <PlannedStartDate>${isoD(t.startDate)}</PlannedStartDate>`);
    L.push(`        <PlannedFinishDate>${isoD(t.finish)}</PlannedFinishDate>`);
    L.push(`        <PlannedDuration>${t.durH}.0</PlannedDuration>`);
    if (t.remainH != null) L.push(`        <RemainingDuration>${t.remainH}.0</RemainingDuration>`);
    if (t.pct) L.push(`        <PercentComplete>${t.pct}</PercentComplete>`); // optional: absent for not-started
    if (t.actualStart != null) L.push(`        <ActualStartDate>${isoD(t.actualStart)}</ActualStartDate>`);
    if (t.actualFinish != null) L.push(`        <ActualFinishDate>${isoD(t.actualFinish)}</ActualFinishDate>`);
    L.push(`    </${p("Activity")}>`);
  }
  ds.preds.forEach((pred, i) => {
    L.push(`    <${p("Relationship")}>`);
    L.push(`        <ObjectId>${4001 + i}</ObjectId>`);
    L.push(`        <PredecessorActivityObjectId>${pred[0]}</PredecessorActivityObjectId>`);
    L.push(`        <SuccessorActivityObjectId>${pred[1]}</SuccessorActivityObjectId>`);
    L.push(`        <Type>${TYPE_XML[pred[2]]}</Type>`);
    L.push(`        <Lag>${pred[3]}.0</Lag>`);
    L.push(`    </${p("Relationship")}>`);
  });
  L.push(`</${p("APM")}>`);
  return L.join("\n") + "\n";
};

/* ---------- assemble all 13 fixtures ---------- */
const MAIN = { project: PROJECT, wbs: WBS, tasks: TASKS, preds: PREDS, p6fields: true };
const MINI = { project: MINI_PROJECT, wbs: MINI_WBS, tasks: MINI_TASKS, preds: MINI_PREDS, mini: true };

const mainXer = xerFile(xerDataset("main", MAIN), { eol: "\r\n", markers: false });
const lfXer = xerFile(xerDataset("main", MAIN), { eol: "\n", markers: false });
const markerXer = xerFile(xerDataset("main", MAIN), { eol: "\r\n", markers: true });
const miniXer = xerFile(xerDataset("mini", MINI), { eol: "\n", markers: false });
const mainXml = xmlDoc(MAIN, false);
const prefixedXml = xmlDoc(MAIN, true);

// Malformed variants (each file contains exactly ONE defect, over the valid content):
const mainLines = mainXer.split("\r\n");
const truncated = (() => {
  const tIdx = mainLines.indexOf("\t%T\tTASK");
  let cnt = 0;
  for (let i = tIdx + 2; i < mainLines.length; i++) {
    if (mainLines[i].startsWith("\t%R") && ++cnt === 10) return mainLines.slice(0, i + 1).join("\r\n");
  }
})();
const shortRow = (() => {
  const lines = [...mainLines];
  const idx = lines.findIndex((l) => l.startsWith("\t%R\t3006\t"));
  lines[idx] = lines[idx].split("\t").slice(0, -3).join("\t"); // TASK %F declares 13 fields; row has 10
  return lines.join("\r\n");
})();
const badRefs = mainLines
  .map((l) => l.startsWith("\t%R\t4003\t") ? "\t%R\t4003\t3006\t999999\tPR_FS\t0" : l)
  .map((l) => l.startsWith("\t%R\t4016\t") ? "\t%R\t4016\t3006\t888888\tPR_SF\t-24" : l)
  .join("\r\n");
const dupTask = (() => {
  const lines = [...mainLines];
  const idx = lines.findIndex((l) => l.startsWith("\t%R\t3002\t"));
  lines.splice(idx + 1, 0, lines[idx]);
  return lines.join("\r\n");
})();
const notWellformed = mainXml.replace("    </Activity>", ""); // first Activity never closes
const cutLine = (xml, at) => xml.slice(0, at) + xml.slice(xml.indexOf("\n", at) + 1);
const missingReq = (() => {
  let xml = mainXml;
  // Activity 3004 loses Status; Activity 3016 loses ObjectId (two separate required-field defects)
  const a3004 = xml.indexOf("        <ObjectId>3004</ObjectId>");
  const s3004 = xml.indexOf("        <Status>", a3004);
  xml = cutLine(xml, s3004);
  return xml.replace("        <ObjectId>3016</ObjectId>\n", "");
})();
const dupIds = (() => {
  const at = mainXml.indexOf("        <ObjectId>3003</ObjectId>");
  const blockStart = mainXml.lastIndexOf("    <Activity>", at);
  const blockEnd = mainXml.indexOf("    </Activity>", at) + "    </Activity>".length;
  return mainXml.slice(0, blockEnd) + "\n" + mainXml.slice(blockStart, blockEnd) + mainXml.slice(blockEnd);
})();

const OUT = {
  "valid/main.xer": mainXer,
  "valid/main_eol_lf.xer": lfXer,
  "valid/main_eol_marker.xer": markerXer,
  "valid/minimal.xer": miniXer,
  "valid/main.xml": mainXml,
  "valid/main_ns_prefixed.xml": prefixedXml,
  "malformed/xer-truncated.xer": truncated,
  "malformed/xer-short-row.xer": shortRow,
  "malformed/xer-bad-refs.xer": badRefs,
  "malformed/xer-duplicate-ids.xer": dupTask,
  "malformed/xml-not-wellformed.xml": notWellformed,
  "malformed/xml-missing-required.xml": missingReq,
  "malformed/xml-duplicate-ids.xml": dupIds,
};

const MANIFEST_DEFECTS = {
  "malformed/xer-truncated.xer": "valid header + 10 of 34 TASK rows, then EOF mid-table (no TASKPRED, no trailing newline) — under the approved EOF semantics this parses OK with warnings (eof_without_marker + missing TASKPRED), it is NOT an error",
  "malformed/xer-short-row.xer": "TASK row 3006 has 13 tab-separated fields while its own %F line declares 16",
  "malformed/xer-bad-refs.xer": "TASKPRED rows 4003/4016 reference non-existent task_ids 999999 / 888888",
  "malformed/xer-duplicate-ids.xer": "TASK row 3002 appears twice (35 rows, 34 unique task_ids)",
  "malformed/xml-not-wellformed.xml": "first <Activity> block never closed (<Activity> count 34 vs </Activity> count 33)",
  "malformed/xml-missing-required.xml": "Activity 3004 has no <Status>; Activity 3016 has no <ObjectId>",
  "malformed/xml-duplicate-ids.xml": "Activity block for ObjectId 3003 duplicated (two Activities share one ObjectId)",
};

/* ---------- emit + README ---------- */
if (!CHECK_ONLY) {
  for (const [rel, content] of Object.entries(OUT)) {
    mkdirSync(path.dirname(path.join(HERE, rel)), { recursive: true });
    writeFileSync(path.join(HERE, rel), content, "utf8");
  }
  const manifest = Object.entries(OUT).map(([rel, content]) => {
    const buf = Buffer.from(content, "utf8");
    return { file: rel, bytes: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
  });
  const rows = manifest
    .map((m) => `| \`${m.file}\` | ${m.bytes} | \`${m.sha256}\` |`)
    .join("\n");
  const defectRows = Object.entries(MANIFEST_DEFECTS).map(([f, d]) => `| \`${f}\` | ${d} |`).join("\n");
  writeFileSync(
    path.join(HERE, "README.md"),
    `# Synthetic test fixtures

These fixtures are **synthetic data generated by \`generate.mjs\` in this repository**.
They are P6-*style* for exercising our own parser tests only.

> **They do NOT establish, verify, or imply compatibility with Oracle Primavera P6.**

No content was copied or derived from any third-party sample file. Third-party
sources inspected during planning were not used as inputs (see PROJECT_STATUS.md).

## Regenerate & verify

\`\`\`
node generate.mjs          # writes every fixture below + this README's manifest
node generate.mjs --check  # structural self-checks only (not a parser)
\`\`\`

## Valid fixtures

| File | Summary |
|---|---|
| \`valid/main.xer\` | canonical dataset, CRLF, no \`%E\`, TASK \`%F\` has 16 cols (no \`phys_complete_pct\`; Phase 5 adds cstr_type/cstr_date/remain_drtn_hr_cnt), CALENDAR \`%F\` has 7 cols incl. never-parsed \`clndr_data\` |
| \`valid/main_eol_lf.xer\` | identical content with LF line endings (EOL-compat variant) |
| \`valid/main_eol_marker.xer\` | identical content with \`%E\` after every table (marker-compat variant) |
| \`valid/minimal.xer\` | 1 project / 1 WBS / 2 tasks / 1 relationship, LF, no \`%E\`, reordered \`%F\` incl. \`phys_complete_pct\` |
| \`valid/main.xml\` | same logical dataset as \`main.xer\`, default P6 V19.12 namespace |
| \`valid/main_ns_prefixed.xml\` | same XML with \`p:\` prefixed namespace (namespace-aware parsing variant) |

Dataset coverage: 34 activities (15 completed / 8 in progress / 11 not started),
2 start + 2 finish milestones (UTF-8 names), WBS 3 levels / 8 nodes (2008 has no
name, root \`2001\` has no tasks), 16 relationships (FS×8, SS×3, FF×3, SF×2, lags
+64 h / +24 h / +16 h / 0 h / −48 h / −24 h), planned + actual dates, optional
fields missing (\`clndr_id\` empty on 3010/3024, \`PercentComplete\` absent for
not-started activities, \`WBS 2008\` name absent). XER: tasks map to leaf WBS
2005/2006/2007/2008/2004. XML relationships: \`task_id\` in XER = successor,
\`pred_task_id\` = predecessor (mirrors P6); lag unit = hours (synthetic choice).

ID scheme: project \`1001\`, WBS \`2001–2008\` (mini: \`2100\`), tasks \`3001–3034\`
(mini: \`3101–3102\`), relationships \`4001–4016\`. Dates are synthetic and NOT
CPM-coherent with the relationships — parsers must not infer logic from them.

## Malformed fixtures (one defect each)

| File | Single intended defect |
|---|---|
${defectRows}

## SHA-256 manifest (auto-generated; do not edit by hand)

| File | Bytes | SHA-256 |
|---|---|---|
${rows}
`,
    "utf8",
  );
}

/* ---------- structural self-checks (no parser logic lives here) ---------- */
const ok = [];
const assert = (cond, label) => {
  ok.push({ label, pass: !!cond });
};
const parseXer = (rel) => {
  const raw = readFileSync(path.join(HERE, rel), "utf8");
  const lines = raw.split(/(?:\r\n|\r|\n)/);
  let cur = null;
  const tables = {};
  for (const line of lines) {
    const s = line.replace(/^\t/, "");
    if (s.startsWith("%T")) {
      cur = s.split("\t")[1];
      tables[cur] = { fields: [], rows: [], endMarker: false };
    } else if (s.startsWith("%F")) tables[cur].fields = s.split("\t").slice(1);
    else if (s.startsWith("%R")) tables[cur].rows.push(s.split("\t").slice(1));
    else if (s.startsWith("%E")) tables[cur].endMarker = true;
  }
  const eol =
    (raw.match(/\r\n/g) || []).length > 0 && (raw.match(/(?<!\r)\n/g) || []).length === 0 && (raw.match(/\r(?!\n)/g) || []).length === 0
      ? "CRLF" : (raw.match(/(?<!\r)\n/g) || []).length > 0 && (raw.match(/\r/g) || []).length === 0 ? "LF" : "mixed";
  return { raw, tables, eol, hdr: lines[0].split("\t") };
};
const tally = (values) => {
  const t = {};
  for (const v of values) t[v] = (t[v] ?? 0) + 1;
  return t;
};
const NO_THIRD_PARTY = ["Meridian", "sketchdule", "BatraKrishal", "ScheduleManager", "Tunnel Boring", "METRO-EXP", "Ballast"];

function checkValidXer(rel, { eol, markers, fieldsLen, fieldFirst, wbsFieldSecond, sizes, names, rootId, probeTask, noClndrIds = [], statusMix, relMix, lagVals }) {
  const p = parseXer(rel);
  assert(p.eol === eol, `${rel}: line endings ${eol}`);
  assert(p.hdr.length === 10 && p.hdr[1] === "19.12" && p.hdr[8] === "USD" && p.hdr[9] === "English", `${rel}: ERMHDR shape`);
  assert(Object.keys(p.tables).join() === "CURRTYPE,CALENDAR,PROJECT,PROJWBS,TASK,TASKPRED", `${rel}: table set`);
  for (const [name, n] of Object.entries(sizes)) assert(p.tables[name].rows.length === n, `${rel}: ${name} rows = ${n}`);
  assert(p.tables.TASK.fields.length === fieldsLen, `${rel}: TASK %F has ${fieldsLen} fields (dynamic mapping)`);
  assert(p.tables.TASK.fields[0] === fieldFirst, `${rel}: TASK %F first field = ${fieldFirst}`);
  assert(wbsFieldSecond === null || p.tables.PROJWBS.fields[1] === wbsFieldSecond, `${rel}: PROJWBS %F order variant`);
  assert(!!p.tables.TASK.endMarker === markers, `${rel}: TASK %E marker ${markers ? "present" : "absent"}`);
  const fm = Object.fromEntries(p.tables.TASK.fields.map((f, i) => [f, i]));
  const byId = new Map(p.tables.TASK.rows.map((r) => [r[fm.task_id], r]));
  const namesSeen = tally(p.tables.TASK.rows.map((r) => r[fm.task_type]));
  assert(namesSeen.TT_Task === names.task && namesSeen.TT_Mile === names.mile, `${rel}: milestone/task split`);
  assert(JSON.stringify(tally(p.tables.TASK.rows.map((r) => r[fm.status_code]))) === JSON.stringify(statusMix), `${rel}: status mix ${JSON.stringify(statusMix)}`);
  const wfm = Object.fromEntries(p.tables.PROJWBS.fields.map((f, i) => [f, i]));
  const wbsById = new Map(p.tables.PROJWBS.rows.map((r) => [r[wfm.wbs_id], r]));
  assert(wbsById.get(rootId)[wfm.proj_node_flag] === "Y", `${rel}: WBS root flag`);
  const leaves = new Set(p.tables.PROJWBS.rows.map((r) => r[wfm.wbs_id]));
  let orphans = 0;
  for (const r of p.tables.TASK.rows) if (!leaves.has(r[fm.wbs_id])) orphans++;
  assert(orphans === 0, `${rel}: every task maps to an existing WBS node`);
  const pfm = Object.fromEntries(p.tables.TASKPRED.fields.map((f, i) => [f, i]));
  assert(JSON.stringify(tally(p.tables.TASKPRED.rows.map((r) => r[pfm.pred_type]))) === JSON.stringify(relMix), `${rel}: relationship mix ${JSON.stringify(relMix)}`);
  const lags = p.tables.TASKPRED.rows.map((r) => r[pfm.lag_hr_cnt]);
  for (const v of lagVals) assert(lags.includes(v), `${rel}: lag value ${v}`);
  for (const r of p.tables.TASKPRED.rows) {
    assert(byId.has(r[pfm.task_id]) && byId.has(r[pfm.pred_task_id]), `${rel}: TASKPRED ids resolve (4001+)`);
  }
  const projFm = Object.fromEntries(p.tables.PROJECT.fields.map((f, i) => [f, i]));
  assert(p.tables.PROJECT.rows[0][projFm.proj_name] === names.projectName, `${rel}: UTF-8 project name roundtrip`);
  assert(byId.get(probeTask[0])[fm.task_name] === probeTask[1], `${rel}: UTF-8 task name roundtrip`);
  for (const id of noClndrIds) assert(byId.get(id)[fm.clndr_id] === "", `${rel}: optional clndr_id missing on ${id}`);
  if (noClndrIds.length > 0 && fieldsLen === 16) assert(!p.tables.TASK.fields.includes("phys_complete_pct"), `${rel}: main TASK %F drops phys_complete_pct`);
  return p;
}

function run() {
  if (CHECK_ONLY) ok.push({ label: "check-only mode (fixtures read from disk)", pass: true });
  const main = checkValidXer("valid/main.xer", {
    eol: "CRLF", markers: false, fieldsLen: 16, fieldFirst: "task_id", wbsFieldSecond: "proj_id",
    sizes: { CURRTYPE: 1, CALENDAR: 1, PROJECT: 1, PROJWBS: 8, TASK: 34, TASKPRED: 16 },
    names: { task: 30, mile: 4, projectName: PROJECT.name }, rootId: "2001", probeTask: ["3005", "Pier pour zone A · 浇筑 A 区"], noClndrIds: ["3010"],
    statusMix: { TK_Complete: 15, TK_Active: 8, TK_NotStart: 11 },
    relMix: { PR_FS: 8, PR_SS: 3, PR_FF: 3, PR_SF: 2 },
    lagVals: ["64", "24", "16", "0", "-48", "-24"],
  });
  const lf = checkValidXer("valid/main_eol_lf.xer", {
    eol: "LF", markers: false, fieldsLen: 16, fieldFirst: "task_id", wbsFieldSecond: "proj_id",
    sizes: { CURRTYPE: 1, CALENDAR: 1, PROJECT: 1, PROJWBS: 8, TASK: 34, TASKPRED: 16 },
    names: { task: 30, mile: 4, projectName: PROJECT.name }, rootId: "2001", probeTask: ["3005", "Pier pour zone A · 浇筑 A 区"],
    statusMix: { TK_Complete: 15, TK_Active: 8, TK_NotStart: 11 },
    relMix: { PR_FS: 8, PR_SS: 3, PR_FF: 3, PR_SF: 2 },
    lagVals: ["64", "24", "16", "0", "-48", "-24"],
  });
  assert(lf.raw.replace(/\r\n/g, "\n") === main.raw.replace(/\r\n/g, "\n"), "LF variant content equals CRLF main (EOL-only difference)");
  const marker = checkValidXer("valid/main_eol_marker.xer", {
    eol: "CRLF", markers: true, fieldsLen: 16, fieldFirst: "task_id", wbsFieldSecond: "proj_id",
    sizes: { CURRTYPE: 1, CALENDAR: 1, PROJECT: 1, PROJWBS: 8, TASK: 34, TASKPRED: 16 },
    names: { task: 30, mile: 4, projectName: PROJECT.name }, rootId: "2001", probeTask: ["3005", "Pier pour zone A · 浇筑 A 区"],
    statusMix: { TK_Complete: 15, TK_Active: 8, TK_NotStart: 11 },
    relMix: { PR_FS: 8, PR_SS: 3, PR_FF: 3, PR_SF: 2 },
    lagVals: ["64", "24", "16", "0", "-48", "-24"],
  });
  const stripMarker = (t) => JSON.stringify(t, (k, v) => (k === "endMarker" ? undefined : v));
  assert(stripMarker(marker.tables) === stripMarker(main.tables), "marker variant parses to identical tables");
  const mini = checkValidXer("valid/minimal.xer", {
    eol: "LF", markers: false, fieldsLen: 11, fieldFirst: "task_id", wbsFieldSecond: "parent_wbs_id",
    sizes: { CURRTYPE: 1, CALENDAR: 1, PROJECT: 1, PROJWBS: 1, TASK: 2, TASKPRED: 1 },
    names: { task: 1, mile: 1, projectName: MINI_PROJECT.name }, rootId: "2100", probeTask: ["3101", "Minimal task · 最小任务"],
    statusMix: { TK_Complete: 1, TK_NotStart: 1 },
    relMix: { PR_FS: 1 },
    lagVals: ["0"],
  });
  assert(mini.tables.TASK.fields.includes("phys_complete_pct"), "minimal TASK %F keeps phys_complete_pct (reordered columns)");
  const cf = Object.fromEntries(main.tables.CALENDAR.fields.map((f, i) => [f, i]));
  assert(main.tables.CALENDAR.fields.length === 7 && main.tables.CALENDAR.rows[0][cf.clndr_data] !== "", "main CALENDAR %F has 7 cols with non-empty clndr_data (proprietory blob, never parsed)");
  assert(main.tables.CALENDAR.rows[0][cf.day_hr_cnt] === "8" && main.tables.CALENDAR.rows[0][cf.default_flag] === "Y", "main CALENDAR day_hr_cnt/default_flag");
  const tf5 = Object.fromEntries(main.tables.TASK.fields.map((f, i) => [f, i]));
  const t3022 = main.tables.TASK.rows.find((r) => r[tf5.task_id] === "3022");
  const t3025 = main.tables.TASK.rows.find((r) => r[tf5.task_id] === "3025");
  assert(t3022[tf5.cstr_type] === "CS_MSO" && t3025[tf5.cstr_type] === "CS_Mandatory" && t3022[tf5.cstr_date] !== "" && t3025[tf5.cstr_date] !== "", "main TASK: raw constraint codes + dates on 3022/3025");
  const activeRem = main.tables.TASK.rows.filter((r) => r[tf5.status_code] === "TK_Active").map((r) => r[tf5.remain_drtn_hr_cnt]);
  assert(activeRem.length === 8 && activeRem.every((v) => v !== "" && Number(v) > 0), "main TASK: 8 active rows carry declared remaining durations");

  /* XML */
  const xml = readFileSync(path.join(HERE, "valid/main.xml"), "utf8");
  const count = (re) => (xml.match(re) || []).length;
  assert(count(/<APM xmlns="/g) === 1 && xml.includes(`xmlns="${NS}"`), "main.xml: APM root with default P6 V19.12 namespace");
  assert(count(/<Project>/g) === 1 && count(/<WBS>/g) === 8 && count(/<Activity>/g) === 34 && count(/<Relationship>/g) === 16, "main.xml: element counts 1/8/34/16");
  const stTally = tally(xml.match(/<Status>[^<]*<\/Status>/g) ?? []);
  assert(stTally["<Status>Completed</Status>"] === 15 && stTally["<Status>In Progress</Status>"] === 8
    && stTally["<Status>Not Started</Status>"] === 11, "main.xml: 15/8/11 status mix");
  const typeTally = tally(xml.match(/<Type>[^<]*<\/Type>/g) ?? []);
  assert(typeTally["<Type>Start Milestone</Type>"] === 2 && typeTally["<Type>Finish Milestone</Type>"] === 2
    && typeTally["<Type>Task Type</Type>"] === 30, "main.xml: 2 start + 2 finish milestones");
  assert((xml.match(/<Lag>/g) || []).length === 16, "main.xml: 16 relationship lags");
  assert(xml.includes("<Lag>64.0</Lag>") && xml.includes("<Lag>-48.0</Lag>") && xml.includes("<Lag>-24.0</Lag>") && xml.includes("<Lag>0.0</Lag>"), "main.xml: positive/zero/negative lags");
  assert(count(/<Relationship>[\s\S]*?Finish to Start[\s\S]*?<\/Relationship>/g) === 8
    && count(/<Relationship>[\s\S]*?Start to Start[\s\S]*?<\/Relationship>/g) === 3
    && count(/<Relationship>[\s\S]*?Finish to Finish[\s\S]*?<\/Relationship>/g) === 3
    && count(/<Relationship>[\s\S]*?Start to Finish[\s\S]*?<\/Relationship>/g) === 2, "main.xml: relationship types 8/3/3/2");
  assert(count(/<PercentComplete>/g) === 23, "main.xml: PercentComplete missing for 11 not-started (optional field)");
  assert(count(/<RemainingDuration>/g) === 34, "main.xml: RemainingDuration present for all 34 activities (Phase 5 raw capture)");
  const w2008 = xml.slice(xml.indexOf("<ObjectId>2008</ObjectId>"), xml.indexOf("</WBS>", xml.indexOf("<ObjectId>2008</ObjectId>")));
  assert(!w2008.includes("<Name>"), "main.xml: WBS 2008 Name absent (optional field)");
  assert(!xml.includes(" & ") && xml.includes("&amp;"), "main.xml: XML-escaped ampersand, UTF-8 intact");
  assert(xml.includes("浇筑 A 区"), "main.xml: CJK activity name intact");
  for (const token of NO_THIRD_PARTY) assert(!xml.toLowerCase().includes(token.toLowerCase()), `main.xml: free of third-party marker "${token}"`);
  const prefixed = readFileSync(path.join(HERE, "valid/main_ns_prefixed.xml"), "utf8");
  assert(prefixed.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<p:APM xmlns:p="'), "prefixed XML: p: prefix declared");
  assert(prefixed.replace(/ xmlns:p="/, ' xmlns="').replaceAll("<p:", "<").replaceAll("</p:", "</") === xml, "prefixed XML resolves to identical document");

  /* malformed */
  const trunc = parseXer("malformed/xer-truncated.xer");
  assert(trunc.eol === "CRLF" && trunc.tables.TASK.rows.length === 10 && !trunc.tables.TASKPRED && !trunc.raw.endsWith("\r\n"), "truncated: header + 10 TASK rows, EOF mid-table");
  const shortRowP = parseXer("malformed/xer-short-row.xer");
  assert(shortRowP.tables.TASK.rows.length === 34 && shortRowP.tables.TASK.rows.filter((r) => r.length !== 16).length === 1, "short-row: exactly one TASK row with wrong field count");
  const badP = parseXer("malformed/xer-bad-refs.xer");
  const pfmB = Object.fromEntries(badP.tables.TASKPRED.fields.map((f, i) => [f, i]));
  assert(badP.tables.TASKPRED.rows.length === 16 && badP.tables.TASKPRED.rows.some((r) => r[pfmB.pred_task_id] === "999999") && badP.tables.TASKPRED.rows.some((r) => r[pfmB.pred_task_id] === "888888"), "bad-refs: 2 unresolved references kept");
  const dupP = parseXer("malformed/xer-duplicate-ids.xer");
  assert(dupP.tables.TASK.rows.length === 35 && new Set(dupP.tables.TASK.rows.map((r) => r[0])).size === 34, "dup-ids xer: 35 rows / 34 unique ids");
  const nw = readFileSync(path.join(HERE, "malformed/xml-not-wellformed.xml"), "utf8");
  assert((nw.match(/<Activity>/g) || []).length === 34 && (nw.match(/<\/Activity>/g) || []).length === 33, "not-wellformed: unbalanced Activity tags");
  const mr = readFileSync(path.join(HERE, "malformed/xml-missing-required.xml"), "utf8");
  assert((mr.match(/<ObjectId>/g) || []).length === 58 && (mr.match(/<Status>/g) || []).length === 33, "missing-required: one ObjectId + one Status removed (59 base: project+8 WBS+34 activities+16 relationships)");
  const di = readFileSync(path.join(HERE, "malformed/xml-duplicate-ids.xml"), "utf8");
  assert((di.match(/<Activity>/g) || []).length === 35 && (di.match(/<ObjectId>3003<\/ObjectId>/g) || []).length === 2, "dup-ids xml: ObjectId 3003 twice");

  let pass = 0, fail = 0;
  for (const { label, pass: p } of ok) {
    if (p) pass++;
    else { fail++; console.error(`FAIL ${label}`); }
  }
  console.log(`fixture self-check: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
}

run();


