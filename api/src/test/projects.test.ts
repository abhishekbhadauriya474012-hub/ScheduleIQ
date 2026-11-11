import { bearer, loginBearer } from "./helpers";
import "dotenv/config";
import { existsSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { uploadRoot } from "../lib/storage";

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
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

let aToken = "", bToken = "", projectId = "";

suite("project CRUD", () => {
  it("requires auth", async () => {
    expect((await request(app).get("/api/projects")).status).toBe(401);
  });

  it("rejects empty names", async () => {
    aToken = await user();
    expect((await request(app).post("/api/projects").set(auth(aToken)).send({ name: "  " })).status).toBe(400);
  });

  it("creates and lists a project", async () => {
    const r = await request(app).post("/api/projects").set(auth(aToken)).send({ name: "Tower A" });
    expect(r.status).toBe(201);
    projectId = r.body.id;
    expect(((await request(app).get("/api/projects").set(auth(aToken))) as any).body.length).toBe(1);
  });

  it("hides other users' projects (404, no existence leak)", async () => {
    bToken = await user();
    expect((await request(app).get(`/api/projects/${projectId}`).set(auth(bToken))).status).toBe(404);
    expect((await request(app).delete(`/api/projects/${projectId}`).set(auth(bToken))).status).toBe(404);
  });

  it("owner can read and delete", async () => {
    expect((await request(app).get(`/api/projects/${projectId}`).set(auth(aToken))).status).toBe(200);
    expect((await request(app).delete(`/api/projects/${projectId}`).set(auth(aToken))).status).toBe(204);
    expect((await request(app).get(`/api/projects/${projectId}`).set(auth(aToken))).status).toBe(404);
  });

  it("project file cleanup: removes physical files on successful deletion and preserves on failed/unauthorized", async () => {
    // 1. Create a project under User A and upload a file
    const p = await request(app).post("/api/projects").set(auth(aToken)).send({ name: "File Cleanup Test" });
    expect(p.status).toBe(201);
    const pid = p.body.id;

    // Attach an upload
    const up = await request(app)
      .post(`/api/projects/${pid}/uploads`)
      .set(auth(aToken))
      .attach("file", Buffer.from("ERMHDR\tx"), { filename: "cleanup.xer" });
    expect(up.status).toBe(201);
    const uploadId = up.body.id;

    // Get stored_key from DB
    const { rows } = await pool.query(`SELECT stored_key FROM uploads WHERE id = $1`, [uploadId]);
    const storedKey = rows[0]?.stored_key;
    expect(storedKey).toBeTruthy();
    const filePath = join(uploadRoot(), storedKey);
    expect(existsSync(filePath)).toBe(true);

    // 2. Unauthorized attempt by User B must fail with 404 and NOT delete physical file
    const failDel = await request(app).delete(`/api/projects/${pid}`).set(auth(bToken));
    expect(failDel.status).toBe(404);
    expect(existsSync(filePath)).toBe(true);

    // 3. Failed deletion on non-existent project does not crash or delete files
    const nonExistent = await request(app).delete(`/api/projects/00000000-0000-0000-0000-000000000000`).set(auth(aToken));
    expect(nonExistent.status).toBe(404);
    expect(existsSync(filePath)).toBe(true);

    // 4. Authorized deletion by User A succeeds and removes physical file
    const okDel = await request(app).delete(`/api/projects/${pid}`).set(auth(aToken));
    expect(okDel.status).toBe(204);
    expect(existsSync(filePath)).toBe(false);
  });
});

afterAll(async () => {
  await pool.end();
});
