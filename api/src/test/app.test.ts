import request from "supertest";
import { describe, expect, it } from "vitest";
import { createServer } from "../app";

const app = createServer();

describe("smoke", () => {
  it("GET /health and GET /api/health", async () => {
    expect((await request(app).get("/health")).body).toEqual({ ok: true });
    expect((await request(app).get("/api/health")).body).toEqual({ ok: true });
  });

  it("rejects malformed register bodies before touching the DB", async () => {
    expect((await request(app).post("/api/auth/register").send({ email: "nope" })).status).toBe(400);
    expect((await request(app).post("/api/auth/register").send({ email: "a@b.co", password: "short" })).status).toBe(400);
  });

  it("rejects malformed login bodies", async () => {
    expect((await request(app).post("/api/auth/login").send({})).status).toBe(400);
  });
});
