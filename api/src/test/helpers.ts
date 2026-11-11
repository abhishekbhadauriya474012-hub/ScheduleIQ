// Shared DB-test helpers (Phase 6). Registration no longer grants a workspace:
// company creation is an explicit onboarding step, so tests create one.
import request from "supertest";
import jwt from "jsonwebtoken";

type App = Parameters<typeof request>[0];

export const TEST_PASSWORD = "correct horse battery";
export const auth = (token: string) => ({ authorization: `Bearer ${token}` });

/** Phase 8: login responses no longer contain tokens (HttpOnly cookies only).
 *  Tests that exercise Bearer-auth routes sign their own short-lived HS256
 *  token for the verified user — the exact credential shape the API still
 *  accepts from non-browser clients. Cookie sessions are covered separately
 *  (phase8.test.ts) with supertest agents. */
export function bearer(userId: string): string {
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET!, { algorithm: "HS256", expiresIn: "15m" });
}

export async function loginBearer(app: App, email: string, password = TEST_PASSWORD): Promise<string> {
  const r = await request(app).post("/api/auth/login").send({ email, password });
  return bearer(r.body.userId);
}

/** Registers a user, creates their company (they become its owner), returns
 *  the login token + companyId. The company context middleware defaults to the
 *  first membership, so existing request code needs no X-Company-Id header. */
export async function userWithCompany(app: App, emailPrefix = "t"): Promise<{ token: string; companyId: string }> {
  const email = `${emailPrefix}-${Date.now()}-${Math.random().toString(16).slice(2)}@test.dev`;
  await request(app).post("/api/auth/register").send({ email, password: TEST_PASSWORD });
  const token = await loginBearer(app, email);
  const company = (await request(app).post("/api/companies").set(auth(token)).send({ name: `Test Co ${emailPrefix}` })).body;
  return { token, companyId: company.id };
}

/** Dev-DB cleanup: companies first (owner FK), then users. Cascades remove
 *  memberships, subscriptions, projects, uploads, metrics. */
export async function cleanupTestCompanies(pool: { query: (sql: string) => Promise<unknown> }) {
  await pool.query(`DELETE FROM companies WHERE created_by IN (SELECT id FROM users WHERE email LIKE 't-%@test.dev')`);
  await pool.query(`DELETE FROM users WHERE email LIKE 't-%@test.dev'`);
}
