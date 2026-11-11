import "dotenv/config";
import { createServer } from "./app";
import { log } from "./lib/logger";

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
createServer().listen(port, () => log.info("api listening", { port }));
