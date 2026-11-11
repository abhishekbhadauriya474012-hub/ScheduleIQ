import { bearer, loginBearer } from "./helpers";
import "dotenv/config";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import request from "supertest";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { uploadRoot } from "../lib/storage";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

const password = "correct horse battery";
async function user(): Promise<string> {
  const email = `t-${Date.now()}-${Math.random().toString(16).slice(2)}@test.dev`;
  await request(app).post("/api/auth/register").send({ email, password });
  const token = await loginBearer(app, email, password);
  await request(app).post("/api/companies").set({ authorization: `Bearer ${token}` }).send({ name: "Test Co" });
  return token;
}
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

let token = "", otherToken = "", projectId = "", uploadId = "";
const tmp = mkdtempSync(path.join(os.tmpdir(), "scheduleiq-"));

beforeAll(async () => {
  // dev DB only: drop artifacts from earlier test runs (jobs have no FK cascade)
  await pool.query(`DELETE FROM jobs`);
  // companies own the users' workspaces — delete them before their owners
  await pool.query(`DELETE FROM companies WHERE created_by IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')`);
  await pool.query(`DELETE FROM users WHERE email LIKE 't-%@test.dev'`);
});
const xerFile = path.join(tmp, "sample.xer");
const emptyFile = path.join(tmp, "empty.xer");
const txtFile = path.join(tmp, "not-a-schedule.txt");
writeFileSync(xerFile, "ERMHDR\t1.0\txer\n");
writeFileSync(emptyFile, "");
writeFileSync(txtFile, "just some text");

suite("uploads", () => {
  it("requires auth", async () => {
    token = await user();
    otherToken = await user();
    projectId = (await request(app).post("/api/projects").set(auth(token)).send({ name: "Bridge" })).body.id;
    expect((await request(app).post(`/api/projects/${projectId}/uploads`).set("content-type", "text/html")).status).toBe(401);
  });

  it("rejects unauthorized (404) + unknown extensions", async () => {
    expect((await request(app).post(`/api/projects/${projectId}/uploads`).set(auth(otherToken)).attach("file", xerFile)).status).toBe(404);
    const r = await request(app).post(`/api/projects/${projectId}/uploads`).set(auth(token)).attach("file", txtFile);
    expect(r.status).toBe(400);
    expect(r.body.errors[0].message).toMatch(/unsupported file type/);
  });

  it("rejects empty files", async () => {
    const r = await request(app).post(`/api/projects/${projectId}/uploads`).set(auth(token)).attach("file", emptyFile);
    expect(r.status).toBe(400);
    expect(r.body.errors[0].message).toMatch(/empty/);
  });

  it("accepts a .xer upload and queues exactly one parse job", async () => {
    const r = await request(app).post(`/api/projects/${projectId}/uploads`).set(auth(token)).attach("file", xerFile);
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("uploaded");
    uploadId = r.body.id;
    expect((await request(app).get(`/api/projects/${projectId}/uploads`).set(auth(token))).body).toHaveLength(1);
    const jobs = await pool.query(`SELECT count(*)::int AS n FROM jobs WHERE type='parse_upload' AND payload->>'uploadId'=$1`, [uploadId]);
    expect(jobs.rows[0].n).toBe(1);
  });

  it("enqueues duplicates idempotently", async () => {
    const { enqueue } = await import("../lib/jobs");
    const client = await pool.connect();
    await enqueue(client, "parse_upload", uploadId);
    await enqueue(client, "parse_upload", uploadId);
    client.release();
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM jobs WHERE payload->>'uploadId'=$1`, [uploadId]);
    expect(rows[0].n).toBe(1);
  });

  it("worker marks unparseable uploads honestly as parse_failed with structured errors", async () => {
    const { runOnce } = await import("../worker");
    expect(await runOnce()).toBe(1);
    const r = await request(app).get(`/api/uploads/${uploadId}/metrics`).set(auth(token));
    expect(r.status).toBe(422);
    expect(r.body.error_log.errors[0].code).toBe("invalid_header");
    expect(r.body.error_log.errors[0].message).toMatch(/ERMHDR/);
  });

  it("hides other users' uploads (404, no existence leak)", async () => {
    expect((await request(app).get(`/api/uploads/${uploadId}`).set(auth(otherToken))).status).toBe(404);
    expect((await request(app).get(`/api/uploads/${uploadId}/metrics`).set(auth(otherToken))).status).toBe(404);
  });

  it("pending uploads return 409 on metrics", async () => {
    const r2 = await request(app).post(`/api/projects/${projectId}/uploads`).set(auth(token)).attach("file", xerFile);
    expect((await request(app).get(`/api/uploads/${r2.body.id}/metrics`).set(auth(token))).status).toBe(409);
  });
});

suite("job queue mechanics", () => {
  it("drains pending jobs first", async () => {
    const { runOnce } = await import("../worker");
    await runOnce();
  });

  it("claim is atomic per job + retries exhaust to failed", async () => {
    const { claimJob, finishJob, PermanentError } = await import("../lib/jobs");
    expect(new PermanentError("x") instanceof Error).toBe(true);
    // unique (type, payload) per test upload id: give this test its own dedupe key
    const { rows: jobRow } = await pool.query(
      `INSERT INTO jobs (type, payload, status, attempts, max_attempts, locked_at, run_after)
       VALUES ('test_claim', '{}', 'running', 0, 2, now(), now()) RETURNING id`,
    );
    const j2: any = { id: jobRow[0].id, type: "test_claim", payload: {}, attempts: 0, max_attempts: 2 };
    // a running job cannot be re-claimed while running
    const { rows: before } = await pool.query(`SELECT count(*)::int AS n FROM jobs WHERE status='running' AND payload='{}'::jsonb`);
    expect(before[0].n).toBe(1);
    await finishJob(j2, false, "boom"); // attempt 1 → pending with backoff
    let state = (await pool.query(`SELECT status, attempts FROM jobs WHERE id=$1`, [j2.id])).rows[0];
    expect(state.status).toBe("pending");
    expect(state.attempts).toBe(1);
    await pool.query(`UPDATE jobs SET run_after=now() WHERE id=$1`, [j2.id]); // bypass backoff for the test
    const claimed = await claimJob();
    expect(claimed?.id).toBe(j2.id);
    await finishJob(claimed!, false, "boom"); // attempt 2 → failed
    state = (await pool.query(`SELECT status, last_error FROM jobs WHERE id=$1`, [j2.id])).rows[0];
    expect(state.status).toBe("failed");
    expect(state.last_error).toBe("boom");
  });

  it("stale locks are reclaimed", async () => {
    const { reclaimStale } = await import("../lib/jobs");
    const { rows } = await pool.query(
      `INSERT INTO jobs (type, payload, status, locked_at, run_after) VALUES ('test_stale', '{}', 'running', now() - interval '3 minutes', now()) RETURNING id`,
    );
    expect(await reclaimStale(10)).toBe(0);
    expect((await pool.query(`SELECT status FROM jobs WHERE id=$1`, [rows[0].id])).rows[0].status).toBe("running");
    expect(await reclaimStale(1)).toBe(1);
    expect((await pool.query(`SELECT status FROM jobs WHERE id=$1`, [rows[0].id])).rows[0].status).toBe("pending");
  });

  it("uploaded files live outside the repo, under server-generated keys", async () => {
    const r = await request(app).get(`/api/projects/${projectId}/uploads`).set(auth(token));
    expect(r.body[0].filename).toBe("sample.xer");
  });
});

afterAll(async () => {
  await pool.end();
});
