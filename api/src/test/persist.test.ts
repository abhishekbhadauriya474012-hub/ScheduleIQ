// Checkpoint 4.2.3 — canonical persistence + worker integration (DB-gated).
import { bearer, loginBearer } from "./helpers";
import "dotenv/config";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { parseSchedule } from "../parsers";
import { handleParseUpload } from "../lib/handleParseUpload";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

const password = "correct horse battery";
// Phase 6: registration no longer implies a workspace — create one (trial).
async function user(): Promise<string> {
  const email = `t-${Date.now()}-${Math.random().toString(16).slice(2)}@test.dev`;
  await request(app).post("/api/auth/register").send({ email, password });
  const token = await loginBearer(app, email, password);
  await request(app).post("/api/companies").set({ authorization: `Bearer ${token}` }).send({ name: "Test Co" });
  return token;
}
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

const tmp = mkdtempSync(path.join(os.tmpdir(), "scheduleiq-persist-"));
const fixtures = path.join(import.meta.dirname, "fixtures");
const xerPath = path.join(tmp, "main.xer");
const xmlPath = path.join(tmp, "main.xml");
const badPath = path.join(tmp, "bad.xml");
writeFileSync(xerPath, readFileSync(path.join(fixtures, "valid/main.xer")));
writeFileSync(xmlPath, readFileSync(path.join(fixtures, "valid/main.xml")));
writeFileSync(badPath, readFileSync(path.join(fixtures, "malformed/xml-not-wellformed.xml")));

let token = "", otherToken = "", projectId = "";
let xerUploadId = "";

beforeAll(async () => {
  // dev DB only: drop artifacts from earlier test runs
  await pool.query(`DELETE FROM jobs`);
  await pool.query(`DELETE FROM companies WHERE created_by IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')`);
  await pool.query(`DELETE FROM users WHERE email LIKE 't-%@test.dev'`);
  token = await user();
  otherToken = await user();
  projectId = (await request(app).post("/api/projects").set(auth(token)).send({ name: "Persist" })).body.id;
});

afterAll(async () => {
  await pool.end();
});

const countOf = async (table: string, uploadId: string) => {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE upload_id=$1`, [uploadId]);
  return rows[0].n;
};

/** Upload a fixture, run the worker once, wait for a terminal status. */
async function uploadAndRun(file: string) {
  const up = await request(app).post(`/api/projects/${projectId}/uploads`).set(auth(token)).attach("file", file);
  expect(up.status).toBe(201);
  const { runOnce } = await import("../worker");
  await runOnce();
  const id = up.body.id;
  for (let i = 0; i < 50; i++) {
    const r = await request(app).get(`/api/uploads/${id}`).set(auth(token));
    if (r.body.status === "parsed" || r.body.status === "parse_failed") return { id, status: r.body.status };
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`upload ${id} never reached a terminal status`);
}

suite("canonical persistence + worker integration", () => {
  it("valid XER end-to-end: worker parses, persists canonical rows matching parser output", async () => {
    const parsed = parseSchedule("main.xer", new Uint8Array(readFileSync(xerPath)));
    if (!parsed.ok) throw new Error("fixture unexpectedly failed to parse");
    const { id, status } = await uploadAndRun(xerPath);
    xerUploadId = id;
    expect(status).toBe("parsed");
    const { rows: sched } = await pool.query(`SELECT * FROM schedules WHERE upload_id=$1`, [id]);
    expect(sched).toHaveLength(1);
    expect(sched[0].source).toBe("xer");
    expect(sched[0].schema_version).toBe(parsed.schedule.schemaVersion);
    expect(sched[0].parser_version).toBe(parsed.schedule.parserVersion);
    expect(sched[0].project_id).toBe(parsed.schedule.project.id);
    expect(sched[0].project_name).toBe(parsed.schedule.project.name);
    expect(await countOf("wbs_nodes", id)).toBe(parsed.schedule.wbs.length);
    expect(await countOf("activities", id)).toBe(parsed.schedule.activities.length);
    expect(await countOf("relationships", id)).toBe(parsed.schedule.relationships.length);
  });

  it("every canonical column round-trips verbatim (timezone-less timestamps as TEXT, raw numerics)", async () => {
    const parsed = parseSchedule("main.xer", new Uint8Array(readFileSync(xerPath)));
    if (!parsed.ok) throw new Error("fixture unexpectedly failed to parse");
    const { rows } = await pool.query(`SELECT * FROM activities WHERE upload_id=$1 ORDER BY source_id`, [xerUploadId]);
    expect(rows.length).toBe(parsed.schedule.activities.length);
    for (const row of rows) {
      const act = parsed.schedule.activities.find((x) => x.id === row.source_id)!;
      expect(row.name).toBe(act.name);
      expect(row.code).toBe(act.code);
      expect(row.wbs_id).toBe(act.wbsId);
      expect(row.calendar_id).toBe(act.calendarId);
      expect(row.type).toBe(act.type);
      expect(row.status).toBe(act.status);
      expect(row.planned_start).toBe(act.plannedStart);
      expect(row.planned_finish).toBe(act.plannedFinish);
      expect(row.actual_start).toBe(act.actualStart);
      expect(row.actual_finish).toBe(act.actualFinish);
      expect(row.duration_hours).toBe(act.duration.valueHours);
      expect(row.duration_raw).toBe(act.duration.rawValue);
      expect(row.remaining_duration_hours).toBe(act.remainingDuration.valueHours);
      expect(row.remaining_duration_raw).toBe(act.remainingDuration.rawValue);
      expect(row.constraint_type_raw).toBe(act.constraint.typeRaw);
      expect(row.constraint_date).toBe(act.constraint.date);
      expect(row.pct_value).toBe(act.percentComplete.value);
      expect(row.pct_type).toBe(act.percentComplete.type);
      expect(row.pct_raw).toBe(act.percentComplete.rawValue);
    }
    // Phase 5: calendar definitions round-trip (data_captured always false)
    const { rows: cals } = await pool.query(`SELECT * FROM calendars WHERE upload_id=$1 ORDER BY source_id`, [xerUploadId]);
    for (const row of cals) {
      const cal = parsed.schedule.calendars.find((x) => x.id === row.source_id)!;
      expect(row.name).toBe(cal.name);
      expect(row.hours_per_day).toBe(cal.hoursPerDay);
      expect(row.is_default).toBe(cal.isDefault);
      expect(row.parent_id).toBe(cal.parentId);
      expect(row.data_captured).toBe(false);
    }
    const { rows: wbs } = await pool.query(`SELECT * FROM wbs_nodes WHERE upload_id=$1 ORDER BY source_id`, [xerUploadId]);
    for (const row of wbs) {
      const node = parsed.schedule.wbs.find((x) => x.id === row.source_id)!;
      expect(row.parent_id).toBe(node.parentId);
      expect(row.is_project_root).toBe(node.isProjectRoot);
    }
    const { rows: rels } = await pool.query(`SELECT * FROM relationships WHERE upload_id=$1 ORDER BY source_id`, [xerUploadId]);
    for (const row of rels) {
      const rel = parsed.schedule.relationships.find((x) => x.id === row.source_id)!;
      expect(row.predecessor_id).toBe(rel.predecessorId);
      expect(row.successor_id).toBe(rel.successorId);
      expect(row.type).toBe(rel.type);
      expect(row.lag_value).toBe(rel.lag.value);
      expect(row.lag_unit).toBe(rel.lag.unit);
    }
    // the XER fixture's single warning is recorded for the audit trail
    const { rows: up } = await pool.query(`SELECT error_log FROM uploads WHERE id=$1`, [xerUploadId]);
    expect(up[0].error_log.warnings).toHaveLength(parsed.issues.length);
    expect(up[0].error_log.warnings[0].code).toBe(parsed.issues[0].code);
  });

  it("valid XML end-to-end: same canonical persistence from the XML parser", async () => {
    const parsed = parseSchedule("main.xml", new Uint8Array(readFileSync(xmlPath)));
    if (!parsed.ok) throw new Error("fixture unexpectedly failed to parse");
    const { id, status } = await uploadAndRun(xmlPath);
    expect(status).toBe("parsed");
    const { rows: sched } = await pool.query(`SELECT source, project_id, project_code FROM schedules WHERE upload_id=$1`, [id]);
    expect(sched[0].source).toBe("xml");
    expect(sched[0].project_id).toBe(parsed.schedule.project.id);
    expect(await countOf("activities", id)).toBe(34);
    expect(await countOf("relationships", id)).toBe(16);
    expect(await countOf("wbs_nodes", id)).toBe(8);
    // XML fixture has no warnings — error_log is clean null
    const { rows: up } = await pool.query(`SELECT error_log FROM uploads WHERE id=$1`, [id]);
    expect(up[0].error_log).toBeNull();
    // ownership holds on persisted schedules too
    expect((await request(app).get(`/api/uploads/${id}/metrics`).set(auth(otherToken))).status).toBe(404);
  });

  it("re-running the handler replaces rows deterministically (never duplicates)", async () => {
    const before = await countOf("activities", xerUploadId);
    await pool.query(`UPDATE uploads SET status='processing' WHERE id=$1`, [xerUploadId]);
    await handleParseUpload({ uploadId: xerUploadId });
    expect(await countOf("activities", xerUploadId)).toBe(before);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM schedules WHERE upload_id=$1`, [xerUploadId]);
    expect(rows[0].n).toBe(1);
    const { rows: up } = await pool.query(`SELECT status FROM uploads WHERE id=$1`, [xerUploadId]);
    expect(up[0].status).toBe("parsed");
  });

  it("malformed XML → parse_failed with structured issues and zero canonical rows", async () => {
    const { id, status } = await uploadAndRun(badPath);
    expect(status).toBe("parse_failed");
    const r = await request(app).get(`/api/uploads/${id}/metrics`).set(auth(token));
    expect(r.status).toBe(422);
    expect(r.body.error_log.errors[0].code).toBe("malformed_xml");
    expect(await countOf("schedules", id)).toBe(0);
    expect(await countOf("activities", id)).toBe(0);
  });

  it("deleting the project cascades canonical rows", async () => {
    const { id } = await uploadAndRun(xmlPath);
    expect(await countOf("schedules", id)).toBe(1);
    await request(app).delete(`/api/projects/${projectId}`).set(auth(token));
    expect(await countOf("schedules", id)).toBe(0);
    expect(await countOf("activities", id)).toBe(0);
  });
});
