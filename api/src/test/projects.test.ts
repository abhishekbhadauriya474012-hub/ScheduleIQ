import "dotenv/config";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

const password = "correct horse battery";
async function user(): Promise<string> {
  const email = `t-${Date.now()}-${Math.random().toString(16).slice(2)}@test.dev`;
  await request(app).post("/api/auth/register").send({ email, password });
  return (await request(app).post("/api/auth/login").send({ email, password })).body.token;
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
});

afterAll(async () => {
  await pool.end();
});
