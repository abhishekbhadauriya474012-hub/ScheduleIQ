#!/usr/bin/env node
// Cross-platform restore script for ScheduleIQ PostgreSQL database.
// Restores dump into an isolated database or target database with safety checks.
// Usage:
//   node ops/restore.js <dump_file> [target_db] [confirm_flag]
// Example:
//   node ops/restore.js ./backups/backup_scheduleiq_2026-11-13.sql scheduleiq_staging --yes

import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const dumpFile = process.argv[2];
const targetDb = process.argv[3] || process.env.POSTGRES_DB || "scheduleiq_restore_verify";
const confirm = process.argv[4];
const user = process.env.POSTGRES_USER || "scheduleiq";
const container = process.env.DB_CONTAINER || "scheduleiq-db-1";

if (!dumpFile || !existsSync(dumpFile)) {
  console.error("Usage: node ops/restore.js <dump_file> [target_db] [--yes]");
  process.exit(1);
}

if (confirm !== "--yes") {
  console.log(`[Safety Warning] This operation will write to database '${targetDb}'.`);
  console.log("To proceed, re-run with --yes flag.");
  process.exit(1);
}

console.log(`[Restore] Loading dump from '${dumpFile}' into database '${targetDb}'...`);
const sqlContent = readFileSync(dumpFile, "utf8");

let restoreResult;
const dockerCheck = spawnSync("docker", ["ps", "-q", "-f", `name=${container}`], { encoding: "utf8" });
if (dockerCheck.status === 0 && dockerCheck.stdout.trim().length > 0) {
  // Ensure target DB exists
  spawnSync("docker", ["exec", container, "psql", "-U", user, "-d", "postgres", "-c", `CREATE DATABASE "${targetDb}";`], { encoding: "utf8" });
  restoreResult = spawnSync("docker", ["exec", "-i", container, "psql", "-U", user, "-d", targetDb], {
    input: sqlContent,
    encoding: "utf8",
  });
} else {
  spawnSync("psql", ["-U", user, "-d", "postgres", "-c", `CREATE DATABASE "${targetDb}";`], { encoding: "utf8" });
  restoreResult = spawnSync("psql", ["-U", user, "-d", targetDb], {
    input: sqlContent,
    encoding: "utf8",
  });
}

if (restoreResult.status !== 0) {
  console.error("[Restore] FAILED:", restoreResult.stderr);
  process.exit(1);
}

console.log(`[Restore] SUCCESS: Restored backup into database '${targetDb}'.`);
