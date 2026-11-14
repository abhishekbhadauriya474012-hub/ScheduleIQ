import "dotenv/config";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createServer } from "../app";
import { pool } from "../db/pool";
import { loginBearer } from "./helpers";

const app = createServer();
const suite = process.env.RUN_DB_TESTS ? describe : describe.skip;

const password = "correct horse battery 123";
const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;

suite("Workspace onboarding & project loading lifecycle", () => {
  const newEmail = `onboarding-${stamp}@test.dev`;
  let userToken = "";
  let userId = "";
  let companyId = "";

  // 1. New user registration
  it("Scenario 1: New user registration creates an account without automatic company membership", async () => {
    const regRes = await request(app).post("/api/auth/register").send({ email: newEmail, password });
    expect(regRes.status).toBe(201);
    expect(regRes.body).toHaveProperty("id");
    expect(regRes.body.email).toBe(newEmail);
    userId = regRes.body.id;

    // Verify user has zero company memberships in DB
    const { rows: memberships } = await pool.query(
      `SELECT company_id, role FROM company_memberships WHERE user_id = $1`,
      [userId],
    );
    expect(memberships.length).toBe(0);
  });

  // 2. Login with an existing user
  it("Scenario 2: Login with existing user succeeds and reports empty company list", async () => {
    userToken = await loginBearer(app, newEmail, password);
    expect(userToken).toBeTruthy();

    const whoRes = await request(app).get("/api/whoami").set("authorization", `Bearer ${userToken}`);
    expect(whoRes.status).toBe(200);
    expect(whoRes.body.userId).toBe(userId);

    // GET /api/companies returns empty list for this user
    const compRes = await request(app).get("/api/companies").set("authorization", `Bearer ${userToken}`);
    expect(compRes.status).toBe(200);
    expect(Array.isArray(compRes.body)).toBe(true);
    expect(compRes.body.length).toBe(0);
  });

  // 3. User without a company membership attempting to access projects
  it("Scenario 3: User without company membership receives actionable 403 on project endpoints", async () => {
    const projRes = await request(app).get("/api/projects").set("authorization", `Bearer ${userToken}`);
    expect(projRes.status).toBe(403);
    expect(projRes.body.errors[0].field).toBe("company");
    expect(projRes.body.errors[0].message).toBe("no company membership — create a workspace first");

    const detailRes = await request(app)
      .get("/api/projects/00000000-0000-0000-0000-000000000000")
      .set("authorization", `Bearer ${userToken}`);
    expect(detailRes.status).toBe(403);
    expect(detailRes.body.errors[0].message).toBe("no company membership — create a workspace first");
  });

  // 4. Workspace creation & 5. Creator receives owner membership
  it("Scenario 4 & 5: Workspace creation succeeds and creator automatically receives owner role", async () => {
    const createRes = await request(app)
      .post("/api/companies")
      .set("authorization", `Bearer ${userToken}`)
      .send({ name: "Apex Construction" });

    expect(createRes.status).toBe(201);
    expect(createRes.body.name).toBe("Apex Construction");
    expect(createRes.body.role).toBe("owner");
    companyId = createRes.body.id;

    // Verify creator is listed as owner in company_memberships
    const { rows: memRows } = await pool.query(
      `SELECT company_id, role FROM company_memberships WHERE company_id = $1 AND user_id = $2`,
      [companyId, userId],
    );
    expect(memRows.length).toBe(1);
    expect(memRows[0].role).toBe("owner");

    // Verify trial subscription was created
    const { rows: subRows } = await pool.query(
      `SELECT status, trial_ends_at FROM subscriptions WHERE company_id = $1`,
      [companyId],
    );
    expect(subRows.length).toBe(1);
    expect(subRows[0].status).toBe("trialing");
    expect(subRows[0].trial_ends_at).toBeTruthy();
  });

  // 6. Projects loading & empty/proper handling
  it("Scenario 6: Once workspace is established, projects endpoint returns empty list and supports creation", async () => {
    // Calling /api/projects now resolves the new workspace
    const listRes = await request(app)
      .get("/api/projects")
      .set("authorization", `Bearer ${userToken}`)
      .set("x-company-id", companyId);
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body)).toBe(true);
    expect(listRes.body.length).toBe(0); // Empty list handled cleanly

    // Create a new project in this workspace
    const createP = await request(app)
      .post("/api/projects")
      .set("authorization", `Bearer ${userToken}`)
      .set("x-company-id", companyId)
      .send({ name: "Tower C" });
    expect(createP.status).toBe(201);
    expect(createP.body.name).toBe("Tower C");

    // List now returns the project
    const listAfter = await request(app)
      .get("/api/projects")
      .set("authorization", `Bearer ${userToken}`)
      .set("x-company-id", companyId);
    expect(listAfter.status).toBe(200);
    expect(listAfter.body.length).toBe(1);
    expect(listAfter.body[0].name).toBe("Tower C");
  });
});

afterAll(async () => {
  await pool.end();
});
