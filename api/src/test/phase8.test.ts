// Phase 8 regression: HttpOnly cookie sessions, refresh rotation + replay
// detection, logout/revocation, CSRF, Redis-shared rate limiting, security
// headers/correlation ids, log redaction, CSP-vs-production-build check.
// Each suite uses its OWN account: Redis rate-limit counters persist across
// runs, so per-suite keys keep reruns deterministic.
import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { bearer, loginBearer, TEST_PASSWORD } from "./helpers";
import { createAuthRateLimit, rateLimitKey } from "../middleware/rateLimit";
import { redactFields } from "../lib/logger";
import { cookieOptions, secureCookies, sha256hex } from "../lib/session";
import { redisReady } from "../lib/redis";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

const stamp = Date.now();
const password = TEST_PASSWORD;
const emailFor = (tag: string) => `p8-${tag}-${stamp}@test.dev`;

function setCookieValue(headers: any, name: string): string | undefined {
  const raw = headers["set-cookie"]?.find((c: string) => c.startsWith(`${name}=`));
  return raw?.split("=")[1]?.split(";")[0];
}

function hasFlag(headers: any, name: string, flag: string): boolean {
  const raw = headers["set-cookie"]?.find((c: string) => c.startsWith(`${name}=`));
  return Boolean(raw && raw.toLowerCase().includes(flag.toLowerCase()));
}

suite("cookie session flags", () => {
  it("login sets HttpOnly access+refresh cookies, a JS-readable csrf cookie, and NO token in the body", async () => {
    const email = emailFor("flags");
    await request(app).post("/api/auth/register").send({ email, password });
    const agent = request.agent(app);
    const r = await agent.post("/api/auth/login").send({ email, password });
    expect(r.status).toBe(200);
    expect(r.body.token).toBeUndefined();
    const h = r.headers;
    expect(hasFlag(h, "siq_access", "HttpOnly")).toBe(true);
    expect(hasFlag(h, "siq_refresh", "HttpOnly")).toBe(true);
    expect(hasFlag(h, "siq_refresh", "SameSite=Lax")).toBe(true);
    expect(hasFlag(h, "siq_csrf", "HttpOnly")).toBe(false); // double-submit needs JS access
    expect(setCookieValue(h, "siq_csrf")).toBeTruthy();
  });

  it("cookie options force Secure in production", () => {
    const opts = { ...cookieOptions(60, "/", true), secure: secureCookies("production") };
    expect(opts.secure).toBe(true);
    expect(secureCookies("test")).toBe(false);
  });

  it("whoami authenticates via cookies alone", async () => {
    const email = emailFor("who");
    await request(app).post("/api/auth/register").send({ email, password });
    const agent = request.agent(app);
    await agent.post("/api/auth/login").send({ email, password });
    const r = await agent.get("/api/whoami");
    expect(r.status).toBe(200);
    expect(r.body.userId).toBeTruthy();
  });
});

suite("CSRF protection", () => {
  const email = emailFor("csrf");
  let csrf = "";
  let agent: request.Agent;

  beforeAll(async () => {
    await request(app).post("/api/auth/register").send({ email, password });
    agent = request.agent(app);
    const r = await agent.post("/api/auth/login").send({ email, password });
    csrf = setCookieValue(r.headers, "siq_csrf")!;
  });

  it("blocks cookie-authenticated mutations without the header", async () => {
    const r = await agent.post("/api/companies").send({ name: "No Csrf Co" });
    expect(r.status).toBe(403);
    expect(r.body.errors[0].field).toBe("csrf");
  });

  it("blocks a wrong csrf header (value mismatch)", async () => {
    const r = await agent.post("/api/companies").set("X-CSRF-Token", "wrong-value").send({ name: "Bad Co" });
    expect(r.status).toBe(403);
  });

  it("allows the matching header (double-submit passes)", async () => {
    const r = await agent.post("/api/companies").set("X-CSRF-Token", csrf).send({ name: "Good Co" });
    expect(r.status).toBe(201);
  });

  it("GET requests never need CSRF", async () => {
    expect((await agent.get("/api/companies")).status).toBe(200);
  });

  it("Bearer-token clients are exempt (no cookie auth path)", async () => {
    const other = emailFor("bearer");
    await request(app).post("/api/auth/register").send({ email: other, password });
    const token = await loginBearer(app, other);
    const r = await request(app).post("/api/companies").set("authorization", `Bearer ${token}`).send({ name: "Bearer Co" });
    expect(r.status).toBe(201);
  });

  it("refresh endpoint requires CSRF token when authenticated via refresh cookie", async () => {
    const emailRef = emailFor("csrf-ref");
    await request(app).post("/api/auth/register").send({ email: emailRef, password });
    const loginRes = await request(app).post("/api/auth/login").send({ email: emailRef, password });
    const refToken = setCookieValue(loginRes.headers, "siq_refresh")!;
    const csrfVal = setCookieValue(loginRes.headers, "siq_csrf")!;

    // 1. Refresh cookie without CSRF token -> 403
    const noCsrf = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}`);
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.errors[0].field).toBe("csrf");

    // 2. Expired access cookie + valid refresh cookie without CSRF -> 403
    const expiredAccess = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_access=expired.jwt.token; siq_refresh=${refToken}; siq_csrf=${csrfVal}`);
    expect(expiredAccess.status).toBe(403);

    // 3. Refresh cookie with valid CSRF token -> 200
    const withCsrf = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}`)
      .set("X-CSRF-Token", csrfVal);
    expect(withCsrf.status).toBe(200);
    expect(withCsrf.body.refreshed).toBe(true);
  });
});

suite("refresh rotation, replay detection, logout", () => {
  const email = emailFor("rot");
  let agent: request.Agent;
  let refresh1 = "";
  let refresh2 = "";
  let csrf = "";

  beforeAll(async () => {
    await request(app).post("/api/auth/register").send({ email, password });
    agent = request.agent(app);
    const r = await agent.post("/api/auth/login").send({ email, password });
    refresh1 = setCookieValue(r.headers, "siq_refresh")!;
    csrf = setCookieValue(r.headers, "siq_csrf")!;
  });

  it("refresh rotates: a new refresh token is issued and the old one is revoked", async () => {
    const r = await agent.post("/api/auth/refresh").set("X-CSRF-Token", csrf);
    expect(r.status).toBe(200);
    refresh2 = setCookieValue(r.headers, "siq_refresh")!;
    expect(refresh2).toBeTruthy();
    expect(refresh2).not.toBe(refresh1);
  });

  it("replaying the revoked token revokes ALL sessions of the user", async () => {
    // Expire the leeway window to simulate replay after concurrency window
    await pool.query(
      `UPDATE refresh_tokens SET envelope_expires_at = now() - interval '1 second' WHERE token_hash = $1`,
      [sha256hex(refresh1)],
    );
    // present the ORIGINAL (now revoked) token — theft signature with CSRF satisfied
    const replay = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refresh1}; siq_csrf=${csrf}; Path=/api/auth`)
      .set("X-CSRF-Token", csrf);
    expect(replay.status).toBe(401);
    const live = (
      await pool.query(
        `SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = (SELECT id FROM users WHERE email=$1) AND revoked_at IS NULL`,
        [email],
      )
    ).rows[0].n;
    expect(live).toBe(0);
    // even the newest token is now dead
    const after = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refresh2}; siq_csrf=${csrf}; Path=/api/auth`)
      .set("X-CSRF-Token", csrf);
    expect(after.status).toBe(401);
  });

  it("logout revokes the presented refresh token server-side", async () => {
    const fresh = request.agent(app);
    const r = await fresh.post("/api/auth/login").send({ email, password });
    const refresh = setCookieValue(r.headers, "siq_refresh")!;
    const freshCsrf = setCookieValue(r.headers, "siq_csrf")!;
    await fresh.post("/api/auth/logout").set("X-CSRF-Token", freshCsrf);
    const manual = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refresh}; siq_csrf=${freshCsrf}; Path=/api/auth`)
      .set("X-CSRF-Token", freshCsrf);
    expect(manual.status).toBe(401);
    const clear = (manual.headers["set-cookie"] as unknown as string[] | undefined)?.find((c: string) => c.startsWith("siq_refresh=")) ?? "";
    expect(clear).toMatch(/Expires=Thu, 01 Jan 1970/); // cookie cleared
  });
});

suite("shared rate limiting (Redis, multi-instance)", () => {
  it("two instances share one counter — combined requests are capped", async () => {
    if (!(await redisReady())) return console.log("skipped: Redis unavailable");
    const prev = process.env.RATE_LIMIT_AUTH;
    process.env.RATE_LIMIT_AUTH = "3";
    try {
      const mk = () => {
        const mw = createAuthRateLimit();
        return () =>
          new Promise<number>((resolve) => {
            const req: any = {
              headers: { "x-forwarded-for": `10.9.8.${stamp % 250}` },
              body: { email: `multi-${stamp}@test.dev` },
              socket: { remoteAddress: "10.0.0.1" },
            };
            const res: any = {
              headers: {},
              statusCode: 0,
              setHeader(k: string, v: unknown) { this.headers[k] = v; },
              status(c: number) { this.statusCode = c; return this; },
              json() { resolve(this.statusCode); },
            };
            mw(req, res, () => resolve(200));
          });
      };
      const a = mk();
      const b = mk();
      const results: number[] = [];
      for (let i = 0; i < 5; i++) results.push(await a());
      for (let i = 0; i < 5; i++) results.push(await b());
      expect(results.filter((s) => s === 200).length).toBe(3);
      expect(results.filter((s) => s === 429).length).toBe(7);
    } finally {
      // process.env coerces undefined to "undefined" — delete instead
      if (prev === undefined) delete process.env.RATE_LIMIT_AUTH;
      else process.env.RATE_LIMIT_AUTH = prev;
    }
  });
});

suite("security headers, correlation ids, redaction, CSP-vs-build", () => {
  it("API responses carry helmet security headers and a strict CSP", async () => {
    const r = await request(app).get("/health");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(r.headers["x-frame-options"]).toBe("DENY");
    expect(r.headers["strict-transport-security"]).toBeTruthy();
  });

  it("correlation id: echoes caller x-request-id", async () => {
    const r = await request(app).get("/health").set("x-request-id", "corr-123");
    expect(r.headers["x-request-id"]).toBe("corr-123");
  });

  it("log redaction drops sensitive fields before serialization", () => {
    const out = redactFields({ password: "hunter2", authorization: "Bearer x", cookie: "siq_refresh=1", userId: "u1", error: "boom" });
    expect(out.password).toBe("[redacted]");
    expect(out.authorization).toBe("[redacted]");
    expect(out.cookie).toBe("[redacted]");
    expect(out.userId).toBe("u1");
    expect(out.error).toBe("boom");
  });

  it("the production frontend build satisfies its strict CSP (no inline scripts/handlers)", () => {
    const dist = join(import.meta.dirname, "../../../web/dist/index.html");
    if (!existsSync(dist)) return console.log("skipped: run `vite build` in web/ first");
    const html = readFileSync(dist, "utf8");
    // CSP style: script-src 'self' — no inline executable code may exist
    expect(html).not.toMatch(/<script(?![^>]*src=)[^>]*>[^<]/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    // all assets are same-origin files → allowed by script-src 'self'
    expect(html).toMatch(/<script[^>]*src="\/assets\//);
  });
});

suite("cookie-auth cross-tenant isolation", () => {
  it("company A's agent cannot have company B's data", async () => {
    const emailA = emailFor("iso");
    await request(app).post("/api/auth/register").send({ email: emailA, password });
    const agentA = request.agent(app);
    const loginA = await agentA.post("/api/auth/login").send({ email: emailA, password });
    const csrfA = setCookieValue(loginA.headers, "siq_csrf")!;
    await agentA.post("/api/companies").set("X-CSRF-Token", csrfA).send({ name: "Iso A" });
    const projA = (await agentA.post("/api/projects").set("X-CSRF-Token", csrfA).send({ name: "A secret" })).body;
    expect(projA.id).toBeTruthy();

    const emailB = emailFor("iso-b");
    await request(app).post("/api/auth/register").send({ email: emailB, password });
    const tokenB = await loginBearer(app, emailB);
    const companyB = (await request(app).post("/api/companies").set("authorization", `Bearer ${tokenB}`).send({ name: "Iso B" })).body;

    expect((await agentA.get(`/api/projects/${projA.id}`)).status).toBe(200); // own data: ok
    const cross = await request(app)
      .get(`/api/projects/${projA.id}`)
      .set("authorization", `Bearer ${tokenB}`)
      .set("X-Company-Id", companyB.id); // B tries to read A's project
    expect([403, 404]).toContain(cross.status);
  });
});

suite("refresh token rotation concurrency and session lifecycle", () => {
  it("two simultaneous refresh requests using the same token both succeed without replay lockout", async () => {
    const email = emailFor("conc-dual");
    await request(app).post("/api/auth/register").send({ email, password });
    const login = await request(app).post("/api/auth/login").send({ email, password });
    const refToken = setCookieValue(login.headers, "siq_refresh")!;
    const csrfVal = setCookieValue(login.headers, "siq_csrf")!;

    // Two requests fired in parallel with the exact same initial refresh token
    const [r1, r2] = await Promise.all([
      request(app)
        .post("/api/auth/refresh")
        .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}; Path=/api/auth`)
        .set("X-CSRF-Token", csrfVal),
      request(app)
        .post("/api/auth/refresh")
        .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}; Path=/api/auth`)
        .set("X-CSRF-Token", csrfVal),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r1.body.refreshed).toBe(true);
    expect(r2.body.refreshed).toBe(true);

    // Verify only ONE database replacement was inserted (preventing independent duplicate branches)
    const newRef1 = setCookieValue(r1.headers, "siq_refresh");
    const newRef2 = setCookieValue(r2.headers, "siq_refresh");
    expect(newRef1).toBeTruthy();
    expect(newRef1).toBe(newRef2);

    // Tokens belonging to the user: exactly 1 revoked (the original) and 1 active (the replacement)
    const { rows } = await pool.query(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE revoked_at IS NULL)::int AS active
       FROM refresh_tokens WHERE user_id = (SELECT id FROM users WHERE email=$1)`,
      [email],
    );
    expect(rows[0].total).toBe(2);
    expect(rows[0].active).toBe(1);
  });

  it("legitimate multi-tab behavior: concurrent tab refreshes preserve subsequent authenticated access", async () => {
    const email = emailFor("conc-tabs");
    await request(app).post("/api/auth/register").send({ email, password });
    const login = await request(app).post("/api/auth/login").send({ email, password });
    const refToken = setCookieValue(login.headers, "siq_refresh")!;
    const csrfVal = setCookieValue(login.headers, "siq_csrf")!;

    // Tab 1 and Tab 2 fire refresh concurrently
    const [tab1Res, tab2Res] = await Promise.all([
      request(app)
        .post("/api/auth/refresh")
        .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}; Path=/api/auth`)
        .set("X-CSRF-Token", csrfVal),
      request(app)
        .post("/api/auth/refresh")
        .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}; Path=/api/auth`)
        .set("X-CSRF-Token", csrfVal),
    ]);

    expect(tab1Res.status).toBe(200);
    expect(tab2Res.status).toBe(200);

    const accessCookie1 = setCookieValue(tab1Res.headers, "siq_access");
    const accessCookie2 = setCookieValue(tab2Res.headers, "siq_access");

    // Both tabs can access whoami using their issued session cookies without lockout
    const who1 = await request(app)
      .get("/api/whoami")
      .set("cookie", `siq_access=${accessCookie1}`);
    expect(who1.status).toBe(200);

    const who2 = await request(app)
      .get("/api/whoami")
      .set("cookie", `siq_access=${accessCookie2}`);
    expect(who2.status).toBe(200);
  });

  it("genuine replay after successful rotation revokes all sessions", async () => {
    const email = emailFor("conc-replay");
    await request(app).post("/api/auth/register").send({ email, password });
    const login = await request(app).post("/api/auth/login").send({ email, password });
    const originalRef = setCookieValue(login.headers, "siq_refresh")!;
    const csrfVal = setCookieValue(login.headers, "siq_csrf")!;

    // 1. Legitimate rotation finishes completely
    const rot = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${originalRef}; siq_csrf=${csrfVal}; Path=/api/auth`)
      .set("X-CSRF-Token", csrfVal);
    expect(rot.status).toBe(200);
    const rotatedRef = setCookieValue(rot.headers, "siq_refresh")!;
    const rotatedCsrf = setCookieValue(rot.headers, "siq_csrf")!;

    // 2. Attacker later replays the original token (expire leeway window to simulate later replay)
    await pool.query(
      `UPDATE refresh_tokens SET envelope_expires_at = now() - interval '1 second' WHERE token_hash = $1`,
      [sha256hex(originalRef)],
    );
    const replay = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${originalRef}; siq_csrf=${csrfVal}; Path=/api/auth`)
      .set("X-CSRF-Token", csrfVal);
    expect(replay.status).toBe(401);
    expect(replay.body.errors[0].message).toContain("session revoked");

    // 3. User is logged out: even the newly rotated token is now revoked
    const postReplay = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${rotatedRef}; siq_csrf=${rotatedCsrf}; Path=/api/auth`)
      .set("X-CSRF-Token", rotatedCsrf);
    expect(postReplay.status).toBe(401);
  });

  it("expired refresh tokens fail with 401 without revoking user sessions", async () => {
    const email = emailFor("conc-exp");
    await request(app).post("/api/auth/register").send({ email, password });
    const login = await request(app).post("/api/auth/login").send({ email, password });
    const refToken = setCookieValue(login.headers, "siq_refresh")!;
    const csrfVal = setCookieValue(login.headers, "siq_csrf")!;

    // Artificially expire the token in database
    await pool.query(
      `UPDATE refresh_tokens SET expires_at = now() - interval '1 hour'
       WHERE user_id = (SELECT id FROM users WHERE email=$1)`,
      [email],
    );

    const r = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}; Path=/api/auth`)
      .set("X-CSRF-Token", csrfVal);
    expect(r.status).toBe(401);
    expect(r.body.errors[0].message).toContain("invalid refresh token");
  });

  it("revoked refresh tokens from logout return 401", async () => {
    const email = emailFor("conc-logout");
    await request(app).post("/api/auth/register").send({ email, password });
    const login = await request(app).post("/api/auth/login").send({ email, password });
    const refToken = setCookieValue(login.headers, "siq_refresh")!;
    const csrfVal = setCookieValue(login.headers, "siq_csrf")!;

    // Logout revokes this token
    const logoutRes = await request(app)
      .post("/api/auth/logout")
      .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}; Path=/api/auth`)
      .set("X-CSRF-Token", csrfVal);
    expect(logoutRes.status).toBe(204);

    // Presenting logged-out token returns 401
    const r = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${refToken}; siq_csrf=${csrfVal}; Path=/api/auth`)
      .set("X-CSRF-Token", csrfVal);
    expect(r.status).toBe(401);
  });

  it("independent sessions on other devices remain valid when one device refreshes", async () => {
    const email = emailFor("conc-devices");
    await request(app).post("/api/auth/register").send({ email, password });

    // Device 1 logs in
    const dev1Login = await request(app).post("/api/auth/login").send({ email, password });
    const dev1Ref = setCookieValue(dev1Login.headers, "siq_refresh")!;
    const dev1Csrf = setCookieValue(dev1Login.headers, "siq_csrf")!;

    // Device 2 logs in
    const dev2Login = await request(app).post("/api/auth/login").send({ email, password });
    const dev2Ref = setCookieValue(dev2Login.headers, "siq_refresh")!;
    const dev2Csrf = setCookieValue(dev2Login.headers, "siq_csrf")!;
    expect(dev1Ref).not.toBe(dev2Ref);

    // Device 1 refreshes twice
    const dev1Rot1 = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${dev1Ref}; siq_csrf=${dev1Csrf}; Path=/api/auth`)
      .set("X-CSRF-Token", dev1Csrf);
    expect(dev1Rot1.status).toBe(200);
    const dev1NextRef = setCookieValue(dev1Rot1.headers, "siq_refresh")!;
    const dev1NextCsrf = setCookieValue(dev1Rot1.headers, "siq_csrf")!;

    const dev1Rot2 = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${dev1NextRef}; siq_csrf=${dev1NextCsrf}; Path=/api/auth`)
      .set("X-CSRF-Token", dev1NextCsrf);
    expect(dev1Rot2.status).toBe(200);

    // Device 2 refreshes independently and succeeds!
    const dev2Rot = await request(app)
      .post("/api/auth/refresh")
      .set("cookie", `siq_refresh=${dev2Ref}; siq_csrf=${dev2Csrf}; Path=/api/auth`)
      .set("X-CSRF-Token", dev2Csrf);
    expect(dev2Rot.status).toBe(200);
    expect(dev2Rot.body.refreshed).toBe(true);

    const dev2Access = setCookieValue(dev2Rot.headers, "siq_access");
    const who = await request(app).get("/api/whoami").set("cookie", `siq_access=${dev2Access}`);
    expect(who.status).toBe(200);
  });
});

afterAll(async () => {
  await pool.query(`DELETE FROM companies WHERE created_by IN (SELECT id FROM users WHERE email LIKE 'p8-%@test.dev')`);
  await pool.query(`DELETE FROM users WHERE email LIKE 'p8-%@test.dev'`);
  await pool.end();
});
