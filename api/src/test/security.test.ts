import { bearer, loginBearer } from "./helpers";
import "dotenv/config";
import { spawnSync } from "node:child_process";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { clearRateLimits } from "../middleware/rateLimit";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;
const password = "correct horse battery";

const stamp = Date.now();
const email = `sec-${stamp}@test.dev`;
let token = "";
let companyId = "";

async function register(email: string): Promise<string> {
  await request(app).post("/api/auth/register").send({ email, password });
  return loginBearer(app, email, password);
}

describe("hardening (no DB required)", () => {
  it("rejects oversized passwords (bcrypt CPU-cost bound)", { timeout: 15_000 }, async () => {
    const r = await request(app).post("/api/auth/register").send({ email: `long-${stamp}@test.dev`, password: "x".repeat(201) });
    expect(r.status).toBe(400);
  });

  it("rate-limits repeated login attempts for one account", { timeout: 20_000 }, async () => {
    try {
      const target = `rl-${stamp}@test.dev`;
      await register(target);
      let saw429 = false;
      for (let i = 0; i < 12; i++) {
        const r = await request(app).post("/api/auth/login").send({ email: target, password: "wrong wrong wrong!" });
        if (r.status === 429) {
          saw429 = true;
          break; // limiter engaged — that is the behavior under test
        }
        expect([401]).toContain(r.status);
      }
      expect(saw429).toBe(true);
      // a different account on the same IP is not blocked (keyed per IP+email)
      const other = await request(app).post("/api/auth/login").send({ email: `rl2-${stamp}@test.dev`, password });
      expect(other.status).toBe(401);
    } finally {
      clearRateLimits();
    }
  });

  it("proxy trust: direct requests cannot spoof IP via X-Forwarded-For when trust proxy is false or untrusted", async () => {
    const customApp = createServer();
    customApp.set("trust proxy", false);
    const target = `spoof-${Date.now()}@test.dev`;
    try {
      let saw429 = false;
      for (let i = 0; i < 12; i++) {
        const r = await request(customApp)
          .post("/api/auth/login")
          .set("x-forwarded-for", `198.51.100.${i}`)
          .send({ email: target, password: "wrong-password" });
        if (r.status === 429) {
          saw429 = true;
          break;
        }
      }
      expect(saw429).toBe(true);
    } finally {
      clearRateLimits();
    }
  });

  it("proxy trust: trusted proxy correctly extracts client IP from X-Forwarded-For", async () => {
    const customApp = createServer();
    customApp.set("trust proxy", true);
    const target = `trusted-${Date.now()}@test.dev`;
    try {
      const r1 = await request(customApp)
        .post("/api/auth/login")
        .set("x-forwarded-for", "203.0.113.195")
        .send({ email: target, password: "wrong-password" });
      const r2 = await request(customApp)
        .post("/api/auth/login")
        .set("x-forwarded-for", "203.0.113.196")
        .send({ email: target, password: "wrong-password" });
      expect(r1.status).toBe(401);
      expect(r2.status).toBe(401);
    } finally {
      clearRateLimits();
    }
  });

  it("refuses to start without a JWT secret (fail-fast env validation)", () => {
    const r = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/index.ts"], {
      env: { ...process.env, JWT_SECRET: "" }, // dotenv does not override provided vars
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(r.status).not.toBe(0);
    expect(String(r.stderr) + String(r.stdout)).toMatch(/JWT_SECRET/);
  });
});

suite("hardening (DB-backed)", () => {
  it("unknown job types are failed permanently, never silently marked done", async () => {
    const jobId = (
      await pool.query(
        `INSERT INTO jobs (type, payload) VALUES ('definitely_not_a_type', $1) RETURNING id`,
        [{ uploadId: "00000000-0000-0000-0000-000000000000" }],
      )
    ).rows[0].id;
    const { runOnce } = await import("../worker");
    await runOnce();
    const job = (await pool.query(`SELECT status, last_error FROM jobs WHERE id=$1`, [jobId])).rows[0];
    expect(job.status).toBe("failed");
    expect(job.last_error).toMatch(/no handler/);
    await pool.query(`DELETE FROM jobs WHERE id=$1`, [jobId]);
  });

  it("concurrent project creations cannot exceed the plan limit (advisory lock)", async () => {
    token = await register(email);
    companyId = (await request(app).post("/api/companies").set("authorization", `Bearer ${token}`).send({ name: "Race Co" })).body.id;
    await pool.query(
      `INSERT INTO plans (id, name, limits) VALUES ('race_test', 'Race', '{"projects": 2, "users": 10, "monthly_uploads": 10, "storage_mb": 100}')
       ON CONFLICT (id) DO UPDATE SET limits = '{"projects": 2, "users": 10, "monthly_uploads": 10, "storage_mb": 100}'::jsonb`,
    );
    await pool.query(`DELETE FROM projects WHERE company_id=$1`, [companyId]);
    await pool.query(`UPDATE subscriptions SET plan_id='race_test' WHERE company_id=$1`, [companyId]);
    // 5 concurrent creations against a limit of 2 — the lock serializes the
    // count-then-insert sequences, so exactly 2 can succeed
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app).post("/api/projects").set("authorization", `Bearer ${token}`).send({ name: "race" }),
      ),
    );
    const ok = results.filter((r) => r.status === 201).length;
    const blocked = results.filter((r) => r.status === 403).length;
    expect(ok).toBe(2);
    expect(blocked).toBe(3);
    const count = (await pool.query(`SELECT count(*)::int AS n FROM projects WHERE company_id=$1`, [companyId])).rows[0].n;
    expect(count).toBe(2);
    await pool.query(`UPDATE subscriptions SET plan_id='trial' WHERE company_id=$1`, [companyId]);
    await pool.query(`DELETE FROM plans WHERE id='race_test'`);
  });

  it("readiness endpoint reports DB status without leaking data", async () => {
    const r = await request(app).get("/readyz");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, db: "up" });
    expect(typeof r.body.pending_jobs).toBe("number");
    expect(JSON.stringify(r.body)).not.toMatch(/password|secret|token/i);
  });

  it("cookie-only auth endpoints enforce CSRF even if arbitrary Authorization Bearer header is present", async () => {
    const csrfEmail = `csrf-bearer-${Date.now()}@test.dev`;
    await register(csrfEmail);
    const login = await request(app).post("/api/auth/login").send({ email: csrfEmail, password });
    const getCookie = (headers: any, name: string) =>
      (headers["set-cookie"] as string[] | undefined)?.find((c: string) => c.startsWith(`${name}=`))?.split("=")[1]?.split(";")[0];
    const refToken = getCookie(login.headers, "siq_refresh")!;
    const csrfToken = getCookie(login.headers, "siq_csrf")!;

    // 1. Refresh endpoint with cookie + arbitrary Bearer header WITHOUT CSRF token -> 403
    const refBlocked = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfToken}; Path=/api/auth`)
      .set("authorization", "Bearer bogus-bearer-token");
    expect(refBlocked.status).toBe(403);
    expect(refBlocked.body.errors[0].field).toBe("csrf");

    // 2. Refresh endpoint with cookie + arbitrary Bearer header WITH valid CSRF token -> 200
    const refAllowed = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfToken}; Path=/api/auth`)
      .set("authorization", "Bearer bogus-bearer-token")
      .set("x-csrf-token", csrfToken);
    expect(refAllowed.status).toBe(200);
    expect(refAllowed.body.refreshed).toBe(true);

    const newRefToken = getCookie(refAllowed.headers, "siq_refresh")!;
    const newCsrfToken = getCookie(refAllowed.headers, "siq_csrf")!;

    // 3. Logout endpoint with cookie + arbitrary Bearer header WITHOUT CSRF token -> 403
    const logoutBlocked = await request(app)
      .post("/api/auth/logout")
      .set("cookie", `siq_refresh=${newRefToken}; siq_csrf=${newCsrfToken}; Path=/api/auth`)
      .set("authorization", "Bearer bogus-bearer-token");
    expect(logoutBlocked.status).toBe(403);
    expect(logoutBlocked.body.errors[0].field).toBe("csrf");

    // 4. Logout endpoint with cookie + arbitrary Bearer header WITH valid CSRF token -> 204
    const logoutAllowed = await request(app)
      .post("/api/auth/logout")
      .set("cookie", `siq_refresh=${newRefToken}; siq_csrf=${newCsrfToken}; Path=/api/auth`)
      .set("authorization", "Bearer bogus-bearer-token")
      .set("x-csrf-token", newCsrfToken);
    expect(logoutAllowed.status).toBe(204);

    // 5. Supported endpoint (/api/whoami) permits valid Bearer-only authentication without CSRF token
    const validBearerToken = await loginBearer(app, csrfEmail, password);
    const whoamiBearer = await request(app)
      .get("/api/whoami")
      .set("authorization", `Bearer ${validBearerToken}`);
    expect(whoamiBearer.status).toBe(200);
    expect(whoamiBearer.body.userId).toBeTruthy();

    await pool.query(`DELETE FROM users WHERE email=$1`, [csrfEmail]);
  });
});

afterAll(async () => {
  clearRateLimits();
  await pool.query(`DELETE FROM companies WHERE created_by IN (SELECT id FROM users WHERE email=$1)`, [email]);
  await pool.query(`DELETE FROM formula_audit WHERE user_id IN (SELECT id FROM users WHERE email=$1)`, [email]);
  await pool.query(`DELETE FROM users WHERE email=$1`, [email]);
  await pool.end();
});
