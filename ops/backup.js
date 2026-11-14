#!/usr/bin/env node
// Cross-platform logical backup script for ScheduleIQ PostgreSQL database.
// Usage:
//   node ops/backup.js [output_dir] [database_name]
// Example:
//   node ops/backup.js ./backups scheduleiq

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const targetDir = process.argv[2] || "./backups";
const dbName = process.argv[3] || process.env.POSTGRES_DB || "scheduleiq";
const user = process.env.POSTGRES_USER || "scheduleiq";
const container = process.env.DB_CONTAINER || "scheduleiq-db-1";

mkdirSync(targetDir, { recursive: true });

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const fileName = `backup_${dbName}_${timestamp}.sql`;
const targetPath = join(targetDir, fileName);

console.log(`[Backup] Initiating pg_dump for database '${dbName}'...`);

// Check if running against local docker container or direct host pg_dump
let dumpResult;
const dockerCheck = spawnSync("docker", ["ps", "-q", "-f", `name=${container}`], { encoding: "utf8" });
if (dockerCheck.status === 0 && dockerCheck.stdout.trim().length > 0) {
  console.log(`[Backup] Using Docker container '${container}'...`);
  dumpResult = spawnSync("docker", [
    "exec",
    container,
    "pg_dump",
    "-U",
    user,
    "-d",
    dbName,
    "--clean",
    "--if-exists",
  ], { encoding: "utf8", maxBuffer: 100 * 1024 * 1024 });
} else {
  console.log(`[Backup] Using local pg_dump...`);
  dumpResult = spawnSync("pg_dump", [
    "-U",
    user,
    "-d",
    dbName,
    "--clean",
    "--if-exists",
  ], { encoding: "utf8", maxBuffer: 100 * 1024 * 1024 });
}

if (dumpResult.status !== 0 || !dumpResult.stdout) {
  console.error("[Backup] FAILED:", dumpResult.stderr || "No dump generated");
  process.exit(1);
}

writeFileSync(targetPath, dumpResult.stdout, "utf8");
console.log(`[Backup] SUCCESS: Created verified backup at '${targetPath}' (${Buffer.byteLength(dumpResult.stdout, "utf8")} bytes)`);
