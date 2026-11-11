// Phase 8: shared Redis client (multi-instance rate limiting, readiness).
//
// FAILURE POLICY (explicit, secure): if Redis is unreachable, the app falls
// back to per-instance in-memory rate limiting (limits still enforced, never
// fail-open) and reports redis:"down" on /readyz. It never rejects requests
// just because Redis is down — auth keeps working degraded.
import { createClient, type RedisClientType } from "redis";
import { log } from "./logger";

let client: RedisClientType | null = null;
let lastProbe = 0;
let probeOk = false;
let warnedDown = false;

export function redisUrl() {
  return process.env.REDIS_URL ?? "";
}

function getClient(): RedisClientType | null {
  if (!client) {
    const url = redisUrl();
    if (!url) return null;
    client = createClient({ url }) as RedisClientType;
    client.on("error", (e) => {
      if (!warnedDown) {
        warnedDown = true;
        log.warn("redis error — rate limiting falls back to per-instance memory", { error: String(e?.message ?? e) });
      }
    });
    client.on("ready", () => { warnedDown = false; });
    client.connect().catch((e) => log.warn("redis connect failed", { error: String(e?.message ?? e) }));
  }
  return client;
}

/** Best-effort probe, cached for 10s so request paths don't pay a round-trip. */
export async function redisReady(): Promise<boolean> {
  const c = getClient();
  if (!c) return false;
  if (Date.now() - lastProbe < 10_000) return probeOk;
  try {
    probeOk = (await c.ping()) === "PONG";
  } catch {
    probeOk = false;
  }
  lastProbe = Date.now();
  return probeOk;
}

/** Returns the connected client or null (caller must handle the null path). */
export async function redisOrNull(): Promise<RedisClientType | null> {
  return (await redisReady()) ? getClient() : null;
}

/** For tests: reset module state. */
export function redisReset() {
  client = null;
  lastProbe = 0;
  probeOk = false;
}
