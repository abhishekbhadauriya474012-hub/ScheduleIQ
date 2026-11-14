import "dotenv/config";
import { createServer } from "./app";
import { log } from "./lib/logger";
import { pool } from "./db/pool";

// Fail fast on missing configuration: a server that starts without a real
// JWT secret would mint forgeable tokens. Weak secrets are a production risk.
const jwtSecret = process.env.JWT_SECRET ?? "";
if (!jwtSecret) {
  log.error("missing required env: JWT_SECRET — refusing to start");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  log.error("missing required env: DATABASE_URL — refusing to start");
  process.exit(1);
}
if (process.env.NODE_ENV === "production" && jwtSecret.length < 32) {
  log.error("JWT_SECRET is shorter than 32 chars in production — refusing to start");
  process.exit(1);
}
if (process.env.NODE_ENV === "production" && !process.env.REDIS_URL) {
  // not fatal: per-instance memory limiting is the documented fallback,
  // but production deployments should share the limit via Redis
  log.warn("REDIS_URL not set — rate limiting will be per-instance only");
}

const port = Number(process.env.PORT || 4000);
const server = createServer().listen(port, () => log.info("api listening", { port }));

const shutdown = (signal: string) => {
  log.info(`received ${signal}, shutting down gracefully`);
  server.close(async () => {
    try {
      await pool.end();
      log.info("pool drained, exiting");
      process.exit(0);
    } catch (err) {
      log.error("error during shutdown pool drain", { error: String(err) });
      process.exit(1);
    }
  });
  // Force exit if drain takes longer than 10s
  setTimeout(() => {
    log.error("forced shutdown due to timeout");
    process.exit(1);
  }, 10_000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
