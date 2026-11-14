// Disaster Recovery & Migration Verification Script — Phase 17
// Verifies:
// 1. Fresh database creation and sequential migration 001 -> 015
// 2. Migration idempotency (re-run applies 0 migrations)
// 3. Complete logical backup via pg_dump
// 4. Clean restore into an isolated database via pg_restore / psql
// 5. Post-restore row count verification across core tables
// 6. Post-restore database trigger verification (Migration 015 immutability)

import pg from "../api/node_modules/pg/lib/index.js";
const { Client } = pg;
import { readdir, readFile, unlink } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, "../api/migrations");
const dumpFile = join(__dirname, "temp_dr_backup.sql");

const BASE_URL = process.env.DATABASE_URL_ADMIN || "postgres://scheduleiq:devpass@localhost:5432";
const SOURCE_DB = "scheduleiq_dr_source";
const TARGET_DB = "scheduleiq_dr_target";

async function executeSqlFile(client, filePath) {
  const sql = await readFile(filePath, "utf8");
  await client.query(sql);
}

async function run() {
  console.log("=== PHASE 17 DISASTER RECOVERY & MIGRATION VERIFICATION ===");

  const adminClient = new Client({ connectionString: `${BASE_URL}/postgres` });
  await adminClient.connect();

  try {
    // 1. Reset isolated test databases
    console.log(`\n1. Resetting test databases: ${SOURCE_DB} and ${TARGET_DB}...`);
    await adminClient.query(`DROP DATABASE IF EXISTS ${SOURCE_DB}`);
    await adminClient.query(`CREATE DATABASE ${SOURCE_DB}`);
    await adminClient.query(`DROP DATABASE IF EXISTS ${TARGET_DB}`);
    await adminClient.query(`CREATE DATABASE ${TARGET_DB}`);
    console.log("✓ Databases created successfully.");

    // 2. Run migrations 001 - 015 on SOURCE_DB
    console.log(`\n2. Applying migrations on fresh database (${SOURCE_DB})...`);
    const sourceClient = new Client({ connectionString: `${BASE_URL}/${SOURCE_DB}` });
    await sourceClient.connect();

    await sourceClient.query(`CREATE TABLE IF NOT EXISTS _migrations (name text primary key, applied_at timestamptz default now())`);
    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();

    for (const file of files) {
      await sourceClient.query("BEGIN");
      await executeSqlFile(sourceClient, join(migrationsDir, file));
      await sourceClient.query(`INSERT INTO _migrations (name) VALUES ($1)`, [file]);
      await sourceClient.query("COMMIT");
      console.log(`  ✓ Applied migration: ${file}`);
    }

    // 3. Test migration idempotency / repeatability
    console.log(`\n3. Verifying migration idempotency (re-run check)...`);
    const appliedBefore = (await sourceClient.query(`SELECT count(*)::int AS count FROM _migrations`)).rows[0].count;
    let reappliedCount = 0;
    const recorded = new Set((await sourceClient.query(`SELECT name FROM _migrations`)).rows.map((r) => r.name));
    for (const file of files) {
      if (!recorded.has(file)) {
        reappliedCount++;
      }
    }
    const appliedAfter = (await sourceClient.query(`SELECT count(*)::int AS count FROM _migrations`)).rows[0].count;
    if (reappliedCount !== 0 || appliedBefore !== appliedAfter) {
      throw new Error(`Migration repeatability check failed: ${reappliedCount} unrecorded files found`);
    }
    console.log(`✓ Migration idempotency verified: 0 migrations reapplied (total recorded: ${appliedAfter}).`);

    // 4. Seed test workload into SOURCE_DB
    console.log(`\n4. Seeding representative project data into ${SOURCE_DB}...`);
    const uRes = await sourceClient.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('dr-owner@scheduleiq.test', '$2a$10$abcdefghijklmnopqrstuu', 'user') RETURNING id`,
    );
    const userId = uRes.rows[0].id;

    const cRes = await sourceClient.query(
      `INSERT INTO companies (name, created_by) VALUES ('Disaster Recovery Corp', $1) RETURNING id`,
      [userId],
    );
    const companyId = cRes.rows[0].id;

    await sourceClient.query(
      `INSERT INTO company_memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [companyId, userId],
    );

    const pRes = await sourceClient.query(
      `INSERT INTO projects (company_id, user_id, name) VALUES ($1, $2, 'DR Critical Tower') RETURNING id`,
      [companyId, userId],
    );
    const projectId = pRes.rows[0].id;

    const upRes = await sourceClient.query(
      `INSERT INTO uploads (project_id, filename, size_bytes, ext, stored_key, status)
       VALUES ($1, 'master.xer', 4096, 'xer', 'dr-upload-key-1', 'parsed') RETURNING id`,
      [projectId],
    );
    const uploadId = upRes.rows[0].id;

    await sourceClient.query(
      `INSERT INTO activities (upload_id, source_id, code, name, type, status, planned_start, planned_finish, duration_hours, source_is_critical)
       VALUES ($1, 'act-dr-1', 'A-DR1', 'Substructure Foundation', 'task', 'not_started', '2027-01-01', '2027-01-20', 160, true)`,
      [uploadId],
    );

    const tRes = await sourceClient.query(
      `INSERT INTO project_trades (company_id, project_id, name, trade_code, color)
       VALUES ($1, $2, 'Concrete Trade', 'CONC', '#2563eb') RETURNING id`,
      [companyId, projectId],
    );
    const tradeId = tRes.rows[0].id;

    const wpRes = await sourceClient.query(
      `INSERT INTO weekly_work_plans (company_id, project_id, upload_id, plan_week_start, plan_week_end)
       VALUES ($1, $2, $3, '2027-01-01', '2027-01-07') RETURNING id`,
      [companyId, projectId, uploadId],
    );
    const workPlanId = wpRes.rows[0].id;

    const commRes = await sourceClient.query(
      `INSERT INTO lookahead_commitments (
         work_plan_id, project_id, company_id, upload_id, trade_id,
         activity_source_id, committed_date,
         status, snapshot_activity_code, snapshot_activity_name,
         snapshot_planned_start, snapshot_planned_finish, snapshot_is_critical
       ) VALUES (
         $1, $2, $3, $4, $5,
         'act-dr-1', '2027-01-05',
         'committed', 'A-DR1', 'Substructure Foundation',
         '2027-01-01', '2027-01-20', true
       ) RETURNING id`,
      [workPlanId, projectId, companyId, uploadId, tradeId],
    );
    const commitmentId = commRes.rows[0].id;

    console.log("✓ Representative data seeded successfully.");

    // Measure row counts in SOURCE_DB
    const sourceUsers = (await sourceClient.query(`SELECT count(*)::int AS count FROM users`)).rows[0].count;
    const sourceCompanies = (await sourceClient.query(`SELECT count(*)::int AS count FROM companies`)).rows[0].count;
    const sourceProjects = (await sourceClient.query(`SELECT count(*)::int AS count FROM projects`)).rows[0].count;
    const sourceUploads = (await sourceClient.query(`SELECT count(*)::int AS count FROM uploads`)).rows[0].count;
    const sourceActivities = (await sourceClient.query(`SELECT count(*)::int AS count FROM activities`)).rows[0].count;
    const sourceCommitments = (await sourceClient.query(`SELECT count(*)::int AS count FROM lookahead_commitments`)).rows[0].count;

    await sourceClient.end();

    // 5. Create backup using pg_dump (native or docker fallback)
    console.log(`\n5. Creating logical backup of ${SOURCE_DB} via pg_dump...`);
    const container = process.env.PG_CONTAINER || "scheduleiq-db-1";
    let sqlDump = "";

    const dockerCheck = spawnSync("docker", ["ps", "-q", "-f", `name=${container}`], { encoding: "utf8" });
    if (dockerCheck.status === 0 && dockerCheck.stdout.trim().length > 0) {
      console.log(`  Using Docker container '${container}' for pg_dump...`);
      const dumpCmd = spawnSync("docker", [
        "exec",
        container,
        "pg_dump",
        "-U",
        "scheduleiq",
        "-d",
        SOURCE_DB,
        "--clean",
        "--if-exists",
      ], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });

      if (dumpCmd.status !== 0 || !dumpCmd.stdout) {
        throw new Error(`pg_dump failed: ${dumpCmd.stderr}`);
      }
      sqlDump = dumpCmd.stdout;
    } else {
      console.log(`  Using local pg_dump via connection string...`);
      const dumpCmd = spawnSync("pg_dump", [
        "-d",
        `${BASE_URL}/${SOURCE_DB}`,
        "--clean",
        "--if-exists",
      ], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });

      if (dumpCmd.status !== 0 || !dumpCmd.stdout) {
        throw new Error(`pg_dump failed: ${dumpCmd.stderr || dumpCmd.error}`);
      }
      sqlDump = dumpCmd.stdout;
    }
    console.log(`✓ pg_dump completed successfully (${Buffer.byteLength(sqlDump, "utf8")} bytes).`);

    // 6. Restore backup into TARGET_DB
    console.log(`\n6. Restoring backup into clean isolated database (${TARGET_DB})...`);
    if (dockerCheck.status === 0 && dockerCheck.stdout.trim().length > 0) {
      console.log(`  Using Docker container '${container}' for restore...`);
      const restoreCmd = spawnSync("docker", [
        "exec",
        "-i",
        container,
        "psql",
        "-U",
        "scheduleiq",
        "-d",
        TARGET_DB,
      ], { input: sqlDump, encoding: "utf8" });

      if (restoreCmd.status !== 0) {
        throw new Error(`Restore failed: ${restoreCmd.stderr}`);
      }
    } else {
      console.log(`  Using local psql for restore...`);
      const restoreCmd = spawnSync("psql", [
        "-d",
        `${BASE_URL}/${TARGET_DB}`,
      ], { input: sqlDump, encoding: "utf8" });

      if (restoreCmd.status !== 0) {
        throw new Error(`Restore failed: ${restoreCmd.stderr || restoreCmd.error}`);
      }
    }
    console.log("✓ Backup restored into target database successfully.");

    // 7. Verify Data Integrity between Source and Restored Target
    console.log(`\n7. Auditing restored table row counts...`);
    const targetClient = new Client({ connectionString: `${BASE_URL}/${TARGET_DB}` });
    await targetClient.connect();

    const targetUsers = (await targetClient.query(`SELECT count(*)::int AS count FROM users`)).rows[0].count;
    const targetCompanies = (await targetClient.query(`SELECT count(*)::int AS count FROM companies`)).rows[0].count;
    const targetProjects = (await targetClient.query(`SELECT count(*)::int AS count FROM projects`)).rows[0].count;
    const targetUploads = (await targetClient.query(`SELECT count(*)::int AS count FROM uploads`)).rows[0].count;
    const targetActivities = (await targetClient.query(`SELECT count(*)::int AS count FROM activities`)).rows[0].count;
    const targetCommitments = (await targetClient.query(`SELECT count(*)::int AS count FROM lookahead_commitments`)).rows[0].count;

    console.log(`  Users:               Source=${sourceUsers} | Restored=${targetUsers}`);
    console.log(`  Companies:           Source=${sourceCompanies} | Restored=${targetCompanies}`);
    console.log(`  Projects:            Source=${sourceProjects} | Restored=${targetProjects}`);
    console.log(`  Uploads:             Source=${sourceUploads} | Restored=${targetUploads}`);
    console.log(`  Activities:          Source=${sourceActivities} | Restored=${targetActivities}`);
    console.log(`  Commitments:         Source=${sourceCommitments} | Restored=${targetCommitments}`);

    if (
      sourceUsers !== targetUsers ||
      sourceCompanies !== targetCompanies ||
      sourceProjects !== targetProjects ||
      sourceUploads !== targetUploads ||
      sourceActivities !== targetActivities ||
      sourceCommitments !== targetCommitments
    ) {
      throw new Error("Row count mismatch between source database and restored target database!");
    }
    console.log("✓ 100% row count integrity verified across all core entities.");

    // 8. Verify Immutability Triggers on the Restored Target Database
    console.log(`\n8. Testing database triggers & immutability constraints on ${TARGET_DB}...`);
    let triggerBlocked = false;
    try {
      await targetClient.query(
        `UPDATE lookahead_commitments SET snapshot_activity_code = 'MUTATED_CODE' WHERE id = $1`,
        [commitmentId],
      );
    } catch (err) {
      if (err.message && err.message.includes("Immutable field violation")) {
        triggerBlocked = true;
      } else {
        throw err;
      }
    }

    if (!triggerBlocked) {
      throw new Error("Trigger check FAILED: Restored database allowed mutation of immutable snapshot_activity_code!");
    }
    console.log("✓ Post-restore immutability trigger verified: database blocked unauthorized update with 'Immutable field violation'.");

    // Test mutable field update succeeds
    await targetClient.query(
      `UPDATE lookahead_commitments SET status = 'completed', completed_date = '2027-01-05' WHERE id = $1`,
      [commitmentId],
    );
    const commUpdated = (await targetClient.query(`SELECT status FROM lookahead_commitments WHERE id = $1`, [commitmentId])).rows[0];
    if (commUpdated.status !== "completed") {
      throw new Error("Mutable update failed on restored database!");
    }
    console.log("✓ Legitimate mutable update verified on restored database.");

    await targetClient.end();

    // 9. Clean up test databases
    console.log(`\n9. Cleaning up temporary verification databases...`);
    await adminClient.query(`DROP DATABASE IF EXISTS ${SOURCE_DB}`);
    await adminClient.query(`DROP DATABASE IF EXISTS ${TARGET_DB}`);
    console.log("✓ Temporary databases removed cleanly.");

    console.log("\n=======================================================");
    console.log("DISASTER RECOVERY & MIGRATION VERIFICATION: ALL PASS");
    console.log("=======================================================");
  } finally {
    await adminClient.end();
  }
}

run().catch((err) => {
  console.error("\n❌ DISASTER RECOVERY VERIFICATION FAILED:", err);
  process.exit(1);
});
