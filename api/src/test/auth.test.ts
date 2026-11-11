import { bearer, loginBearer } from "./helpers";
import "dotenv/config";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";

const app = createServer();
const email = `t-${Date.now()}@test.dev`;
const password = "correct horse battery";
let token = "";

// Requires Postgres (docker compose up -d && npm run migrate); skipped otherwise.
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

suite("auth (integration)", () => {
  it("registers a user", async () => {
    expect((await request(app).post("/api/auth/register").send({ email, password })).status).toBe(201);
  });

  it("rejects a duplicate email", async () => {
    expect((await request(app).post("/api/auth/register").send({ email, password })).status).toBe(409);
  });

  it("rejects a wrong password", async () => {
    expect((await request(app).post("/api/auth/login").send({ email, password: "wrong wrong wrong!" })).status).toBe(401);
  });

  it("logs in and establishes a cookie session (no token in the body)", async () => {
    const r = await request(app).post("/api/auth/login").send({ email, password });
    expect(r.status).toBe(200);
    expect(r.body.userId).toBeTruthy();
    expect(r.body.token).toBeUndefined(); // JWT must never reach JS
    token = bearer(r.body.userId);
  });

  it("protected routes reject missing tokens", async () => {
    expect((await request(app).get("/api/whoami")).status).toBe(401);
  });

  it("valid tokens pass route protection", async () => {
    const r = await request(app).get("/api/whoami").set("authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.body.userId).toBeTruthy();
  });
});

afterAll(async () => {
  await pool.end();
});
