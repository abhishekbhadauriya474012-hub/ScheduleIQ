// Phase 8: Redis-backed fixed-window rate limiter for auth endpoints.
//
// Multi-replica safe: counters live in Redis (INCR + EXPIRE NX), so every
// API instance enforces the SAME limit. Redis-keyed by IP+email.
//
// FAILURE POLICY (explicit): if Redis is down, we fall back to per-instance
// in-memory limiting — limits are still enforced (never fail-open), just not
// shared across replicas. Logged once; /readyz reports redis:"down".
import type { NextFunction, Request, Response } from "express";
import { redisOrNull } from "../lib/redis";
import { log } from "../lib/logger";

type Bucket = { count: number; resetAt: number };
const memoryBuckets = new Map<string, Bucket>();

const WINDOW_MS = 15 * 60_000;
function maxAttempts() {
  const n = Number(process.env.RATE_LIMIT_AUTH ?? 10);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

function clientIp(req: Request): string {
  // Use Express-resolved req.ip (governed by app trust proxy configuration),
  // preventing spoofed X-Forwarded-For headers from untrusted connections.
  // Fall back to socket address for standalone mock or non-Express objects.
  return req.ip || req.socket?.remoteAddress || "unknown";
}

export function rateLimitKey(req: Request): string {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  return `${clientIp(req)}|${email}`;
}

async function consumeShared(key: string): Promise<boolean> {
  const redis = await redisOrNull();
  if (!redis) return memoryConsume(key);
  const rkey = `rl:${key}`;
  try {
    const count = await redis.incr(rkey);
    if (count === 1) await redis.expire(rkey, Math.ceil(WINDOW_MS / 1000));
    return count <= maxAttempts();
  } catch (e) {
    log.warn("redis rate-limit read failed — using per-instance memory", { error: String((e as Error)?.message ?? e) });
    return memoryConsume(key);
  }
}

function memoryConsume(key: string): boolean {
  const now = Date.now();
  const bucket = memoryBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  bucket.count++;
  return bucket.count <= maxAttempts();
}

/** Middleware factory: each app instance gets its own middleware, but the
 *  counter is shared through Redis (per-instance memory only as fallback). */
export function createAuthRateLimit() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const allowed = await consumeShared(rateLimitKey(req));
    if (!allowed) {
      res.setHeader("Retry-After", Math.ceil(WINDOW_MS / 1000));
      return res.status(429).json({ errors: [{ field: "rate", message: "too many attempts — try again later" }] });
    }
    next();
  };
}

// Back-compat singleton (Phase 7 import sites).
export const authRateLimit = createAuthRateLimit();

// test/ops escape hatch (memory fallback only; shared Redis counters expire naturally)
export function clearRateLimits() {
  memoryBuckets.clear();
}
