import "dotenv/config";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { getCookieNames } from "../lib/session";
import { rateLimitKey } from "../middleware/rateLimit";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

suite("Authentication Reliability & Normalization (Bugfix Regression)", () => {
  const stamp = Date.now();
  const testPassword = "ReliablePassword!123";

  it("1. Normalizes email on registration (trims leading/trailing whitespace and lowercases)", async () => {
    const rawEmail = `  Reliability.Reg-${stamp}@TestDomain.DEV  `;
    const normalizedEmail = rawEmail.trim().toLowerCase();

    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: rawEmail, password: testPassword });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.email).toBe(normalizedEmail);

    // Verify directly in the database
    const dbRes = await pool.query("SELECT id, email, password_hash FROM users WHERE id = $1", [
      res.body.id,
    ]);
    expect(dbRes.rows.length).toBe(1);
    expect(dbRes.rows[0].email).toBe(normalizedEmail);
    // Ensure password is not stored plaintext and is a valid bcrypt hash
    expect(dbRes.rows[0].password_hash).not.toBe(testPassword);
    expect(dbRes.rows[0].password_hash.startsWith("$2")).toBe(true);
    expect(await bcrypt.compare(testPassword, dbRes.rows[0].password_hash)).toBe(true);
  });

  it("2. Rejects duplicate registration even with different casing or surrounding whitespace", async () => {
    const baseEmail = `duptest-${stamp}@testdomain.dev`;
    await request(app)
      .post("/api/auth/register")
      .send({ email: baseEmail, password: testPassword });

    const variants = [
      baseEmail,
      baseEmail.toUpperCase(),
      `   ${baseEmail}  `,
      `\t${baseEmail.toUpperCase()}\n`,
    ];

    for (const variant of variants) {
      const res = await request(app)
        .post("/api/auth/register")
        .send({ email: variant, password: testPassword });
      expect(res.status).toBe(409);
      expect(res.body.errors?.[0]?.message).toBe("email already registered");
    }
  });

  it("3. Logs in successfully with exact, uppercase, and untrimmed email variants", async () => {
    const rawEmail = `  VariantUser-${stamp}@TestDomain.DEV  `;
    const normalizedEmail = rawEmail.trim().toLowerCase();

    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email: rawEmail, password: testPassword });
    expect(reg.status).toBe(201);

    const testInputs = [
      normalizedEmail,
      rawEmail,
      rawEmail.toUpperCase(),
      `  ${normalizedEmail} `,
      `\t${rawEmail.toLowerCase()} \n`,
    ];

    for (const input of testInputs) {
      const res = await request(app)
        .post("/api/auth/login")
        .send({ email: input, password: testPassword });

      expect(res.status).toBe(200);
      expect(res.body.userId).toBe(reg.body.id);
      expect(res.body.token).toBeUndefined(); // HttpOnly cookie session
    }
  });

  it("4. Supports repeated logins and logouts without requiring re-registration", async () => {
    const email = `repeat-${stamp}@testdomain.dev`;
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email, password: testPassword });
    expect(reg.status).toBe(201);

    const agent = request.agent(app);

    for (let cycle = 1; cycle <= 2; cycle++) {
      // Login
      const loginRes = await agent
        .post("/api/auth/login")
        .send({ email, password: testPassword });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.userId).toBe(reg.body.id);

      // Verify authenticated session
      const whoamiRes = await agent.get("/api/whoami");
      expect(whoamiRes.status).toBe(200);
      expect(whoamiRes.body.userId).toBe(reg.body.id);

      // Logout
      const setCookies = loginRes.headers["set-cookie"];
      const cookieList = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
      const csrfCookie = cookieList
        .find((c: string) => c.startsWith("siq_csrf="))
        ?.split("=")[1]
        ?.split(";")[0];

      const logoutRes = await agent
        .post("/api/auth/logout")
        .set("x-csrf-token", csrfCookie || "");
      expect(logoutRes.status).toBe(204);
    }
  });

  it("5. Rejects incorrect password with generic error without invalidating the account", async () => {
    const email = `badpass-${stamp}@testdomain.dev`;
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email, password: testPassword });
    expect(reg.status).toBe(201);

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "wrong-password-here" });

    expect(res.status).toBe(401);
    expect(res.body.errors?.[0]?.message).toBe("invalid email or password");

    // Account remains valid and accessible with correct credentials
    const validRes = await request(app)
      .post("/api/auth/login")
      .send({ email, password: testPassword });
    expect(validRes.status).toBe(200);
  });

  it("6. Rejects non-existent email with identical generic error (prevents enumeration)", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: `nonexistent-${stamp}@testdomain.dev`, password: testPassword });

    expect(res.status).toBe(401);
    expect(res.body.errors?.[0]?.message).toBe("invalid email or password");
  });

  it("7. Ensures rateLimitKey normalizes email so case/whitespace variations share quota", () => {
    const req1 = { ip: "127.0.0.1", body: { email: "  User@Domain.COM " } } as any;
    const req2 = { ip: "127.0.0.1", body: { email: "user@domain.com" } } as any;
    expect(rateLimitKey(req1)).toBe(rateLimitKey(req2));
    expect(rateLimitKey(req1)).toBe("127.0.0.1|user@domain.com");
  });

  it("8. Supports configurable cookie prefixing to isolate environments (e.g., staging vs dev)", () => {
    const defaultCookies = getCookieNames();
    expect(defaultCookies.ACCESS_COOKIE).toBe("siq_access");
    expect(defaultCookies.REFRESH_COOKIE).toBe("siq_refresh");
    expect(defaultCookies.CSRF_COOKIE).toBe("siq_csrf");

    const stagingCookies = getCookieNames("siq_staging");
    expect(stagingCookies.ACCESS_COOKIE).toBe("siq_staging_access");
    expect(stagingCookies.REFRESH_COOKIE).toBe("siq_staging_refresh");
    expect(stagingCookies.CSRF_COOKIE).toBe("siq_staging_csrf");
  });
});

afterAll(async () => {
  // Clean up reliability test users
  await pool.query("DELETE FROM users WHERE email LIKE '%@testdomain.dev'");
  await pool.end();
});
