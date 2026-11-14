// Phase 8: HttpOnly cookie sessions with distributed refresh-token rotation.
//
// SECURITY RULES:
// - The access JWT and the refresh token are HttpOnly — never readable by
//   frontend JS. The CSRF token is the only cookie JS may read.
// - Refresh tokens belong to a dedicated `refresh_token_families` entity.
// - Strict lock hierarchy: users -> refresh_token_families -> refresh_tokens.
// - Refresh rotation replaces the presented token and encrypts replacement
//   credentials into an AES-256-GCM envelope bound by row-specific AAD.
// - Legitimate concurrent multi-tab or multi-replica refreshes within REFRESH_LEEWAY_SEC
//   (default 3s) recover credentials from the envelope without triggering false replay.
// - Reuse of a revoked token past the leeway window constitutes replay -> revokes
//   the entire family atomically.
// - Deadlock-resilient with bounded full-transaction retries for SQLSTATE 40P01 / 40001.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { pool } from "../db/pool";
import { log } from "./logger";

const jwtSecret = process.env.JWT_SECRET!;
const activeKid = process.env.SESSION_ENVELOPE_ACTIVE_KID || "v1";
const DEFAULT_KEY_SALT = "ScheduleIQ-Session-Envelope-v1";
const MAX_ROTATION_RETRIES = 3;

export function getCookieNames(prefix?: string) {
  const p = prefix !== undefined ? (prefix ? `${prefix}_` : "") : (process.env.COOKIE_PREFIX ? `${process.env.COOKIE_PREFIX}_` : "siq_");
  return {
    ACCESS_COOKIE: `${p}access`,
    REFRESH_COOKIE: `${p}refresh`,
    CSRF_COOKIE: `${p}csrf`,
  };
}

const defaultCookieNames = getCookieNames();
export const ACCESS_COOKIE = defaultCookieNames.ACCESS_COOKIE;
export const REFRESH_COOKIE = defaultCookieNames.REFRESH_COOKIE;
export const CSRF_COOKIE = defaultCookieNames.CSRF_COOKIE;
export const CSRF_HEADER = "x-csrf-token";

export const ACCESS_TTL_SEC = 15 * 60; // 15 minutes
export const REFRESH_TTL_SEC = 7 * 24 * 3600; // 7 days

export function secureCookies(env: string = process.env.NODE_ENV ?? "") {
  return env === "production";
}

export function cookieOptions(maxAgeSec: number, path: string, httpOnly: boolean) {
  return { httpOnly, secure: secureCookies(), sameSite: "lax" as const, maxAge: maxAgeSec * 1000, path };
}

export function sha256hex(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function signAccess(userId: string) {
  return jwt.sign({ sub: userId }, jwtSecret, { expiresIn: `${ACCESS_TTL_SEC}s`, algorithm: "HS256" });
}

export function clearSessionCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { path: "/" });
  res.clearCookie(REFRESH_COOKIE, { path: "/api/auth" });
  res.clearCookie(CSRF_COOKIE, { path: "/" });
}

export function applySessionCookies(res: Response, access: string, refresh: string, csrf: string) {
  res.cookie(ACCESS_COOKIE, access, cookieOptions(ACCESS_TTL_SEC, "/", true));
  res.cookie(REFRESH_COOKIE, refresh, cookieOptions(REFRESH_TTL_SEC, "/api/auth", true));
  res.cookie(CSRF_COOKIE, csrf, cookieOptions(REFRESH_TTL_SEC, "/", false));
}

export interface SessionBundle {
  access: string;
  refresh: string;
  csrf: string;
}

export function resolveEnvelopeKey(kid: string): Buffer {
  if (process.env.SESSION_ENVELOPE_KEYS) {
    try {
      const ring = JSON.parse(process.env.SESSION_ENVELOPE_KEYS);
      if (ring[kid]) {
        return Buffer.from(ring[kid], "base64");
      }
    } catch (e) {
      log.warn("Failed to parse SESSION_ENVELOPE_KEYS JSON", { error: (e as Error).message });
    }
  }
  if (process.env.SESSION_ENVELOPE_KEY) {
    const raw = process.env.SESSION_ENVELOPE_KEY;
    return Buffer.from(raw, raw.length === 64 ? "hex" : "base64");
  }
  // Deterministic HMAC fallback from JWT_SECRET for local dev & test setups
  return createHmac("sha256", DEFAULT_KEY_SALT).update(jwtSecret || "dev-secret").digest();
}

export function constructEnvelopeAad(
  tokenHash: string,
  tokenId: string,
  userId: string,
  familyId: string,
  expiresAt: Date,
): Buffer {
  return Buffer.from(
    `${tokenHash}:${tokenId}:${userId}:${familyId}:${expiresAt.toISOString()}`,
    "utf8",
  );
}

export function encryptEnvelope(
  bundle: SessionBundle,
  tokenHash: string,
  tokenId: string,
  userId: string,
  familyId: string,
  expiresAt: Date,
  kid: string = activeKid,
): { envelope: string; kid: string } {
  const key = resolveEnvelopeKey(kid);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(constructEnvelopeAad(tokenHash, tokenId, userId, familyId, expiresAt));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(bundle), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope = `${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
  return { envelope, kid };
}

export function decryptEnvelope(
  envelope: string,
  kid: string,
  tokenHash: string,
  tokenId: string,
  userId: string,
  familyId: string,
  expiresAt: Date,
): SessionBundle {
  const key = resolveEnvelopeKey(kid);
  const [ivB64, tagB64, cipherB64] = envelope.split(":");
  if (!ivB64 || !tagB64 || !cipherB64) {
    throw new Error("Malformed session envelope structure");
  }
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(cipherB64, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(constructEnvelopeAad(tokenHash, tokenId, userId, familyId, expiresAt));
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString("utf8"));
}

/** Mints the JWT + a fresh refresh token, persists the family and token,
 *  sets all three cookies. Returns the decoded access payload. */
export async function issueSession(res: Response, userId: string, ip: string | null) {
  const refresh = randomBytes(32).toString("base64url");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const fam = await client.query<{ id: string }>(
      `INSERT INTO refresh_token_families (user_id) VALUES ($1) RETURNING id`,
      [userId],
    );
    const familyId = fam.rows[0].id;
    await client.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, created_ip)
       VALUES ($1, $2, $3, now() + interval '1 second' * $4, $5)`,
      [userId, familyId, sha256hex(refresh), REFRESH_TTL_SEC, ip],
    );
    await client.query("COMMIT");
    const access = signAccess(userId);
    const csrf = randomBytes(16).toString("base64url");
    applySessionCookies(res, access, refresh, csrf);
    return { userId, expiresInSec: ACCESS_TTL_SEC };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export type RefreshResult = "ok" | "replay" | "invalid";

type RotationOutcome = {
  result: RefreshResult;
  cookies?: SessionBundle;
};

const inFlightRotations = new Map<string, Promise<RotationOutcome>>();

async function executeRotation(hash: string, ip: string | null): Promise<RotationOutcome> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // PHASE 1: Lock-free discovery of family_id
    const { rows: discRows } = await client.query<{ family_id: string }>(
      `SELECT family_id FROM refresh_tokens WHERE token_hash = $1`,
      [hash],
    );
    if (discRows.length === 0) {
      await client.query("ROLLBACK");
      return { result: "invalid" };
    }
    const discoveredFamilyId = discRows[0].family_id;

    // PHASE 2: Lock the family row FIRST (Hierarchical Invariant)
    const { rows: familyRows } = await client.query<{ id: string; revoked_at: Date | null }>(
      `SELECT id, revoked_at FROM refresh_token_families WHERE id = $1 FOR UPDATE`,
      [discoveredFamilyId],
    );
    if (familyRows.length === 0) {
      await client.query("ROLLBACK");
      return { result: "invalid" };
    }
    const family = familyRows[0];

    // PHASE 3: Read and lock the presenting token row
    const { rows: tokenRows } = await client.query<{
      id: string;
      user_id: string;
      family_id: string;
      revoked_at: Date | null;
      expires_at: Date;
      replacement_envelope: string | null;
      envelope_expires_at: Date | null;
      envelope_kid: string | null;
      created_ip: string | null;
    }>(
      `SELECT id, user_id, family_id, revoked_at, expires_at,
              replacement_envelope, envelope_expires_at, envelope_kid, created_ip
       FROM refresh_tokens
       WHERE token_hash = $1
       FOR UPDATE`,
      [hash],
    );

    const token = tokenRows[0];
    if (!token || new Date(token.expires_at).getTime() < Date.now()) {
      await client.query("ROLLBACK");
      return { result: "invalid" };
    }

    // Post-lock invariant validation: verify family hasn't drifted
    if (token.family_id !== discoveredFamilyId) {
      await client.query("ROLLBACK");
      log.warn("auth.refresh.lineage_drift_detected", {
        tokenId: token.id,
        discovered: discoveredFamilyId,
        actual: token.family_id,
      });
      return { result: "invalid" };
    }

    // PHASE 4: Check if Family or Token is already revoked
    if (family.revoked_at || token.revoked_at) {
      const now = Date.now();
      const envelopeExpiry = token.envelope_expires_at ? new Date(token.envelope_expires_at).getTime() : 0;

      // Leeway Window: recover replacement credentials from envelope
      if (!family.revoked_at && token.replacement_envelope && now <= envelopeExpiry) {
        try {
          const bundle = decryptEnvelope(
            token.replacement_envelope,
            token.envelope_kid || "v1",
            hash,
            token.id,
            token.user_id,
            token.family_id,
            token.envelope_expires_at!,
          );
          await client.query("COMMIT");

          const ipMismatch = Boolean(token.created_ip && ip && token.created_ip !== ip);
          log.info("auth.refresh.leeway_consumed", {
            userId: token.user_id,
            familyId: token.family_id,
            tokenId: token.id,
            originIp: token.created_ip,
            requestIp: ip,
            contextMismatch: ipMismatch,
            deltaMs: now - new Date(token.revoked_at!).getTime(),
          });

          return {
            result: "ok",
            cookies: bundle,
          };
        } catch (decryptErr) {
          log.error("auth.refresh.envelope_decryption_failed", {
            tokenId: token.id,
            error: (decryptErr as Error).message,
          });
          await client.query("ROLLBACK");
          return { result: "invalid" };
        }
      }

      // Beyond Leeway Window or Family Revoked: Replay detected -> Revoke whole family!
      log.warn("auth.refresh.replay_detected", {
        userId: token.user_id,
        familyId: token.family_id,
        tokenId: token.id,
        requestIp: ip,
      });

      await client.query(
        `UPDATE refresh_token_families SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
        [token.family_id],
      );
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`,
        [token.family_id],
      );
      await client.query("COMMIT");
      return { result: "replay" };
    }

    // PHASE 5: Active Token -> Standard Distributed Rotation
    const nextRefresh = randomBytes(32).toString("base64url");
    const nextHash = sha256hex(nextRefresh);
    const nextAccess = signAccess(token.user_id);
    const nextCsrf = randomBytes(16).toString("base64url");
    const leewaySec = Number(process.env.REFRESH_LEEWAY_SEC ?? "3");
    const envelopeExpiresAt = new Date(Date.now() + leewaySec * 1000);
    const bundle: SessionBundle = {
      access: nextAccess,
      refresh: nextRefresh,
      csrf: nextCsrf,
    };
    const { envelope, kid } = encryptEnvelope(
      bundle,
      hash,
      token.id,
      token.user_id,
      token.family_id,
      envelopeExpiresAt,
    );

    const ins = await client.query<{ id: string }>(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, created_ip)
       VALUES ($1, $2, $3, now() + interval '1 second' * $4, $5)
       RETURNING id`,
      [token.user_id, token.family_id, nextHash, REFRESH_TTL_SEC, ip],
    );
    const nextId = ins.rows[0].id;

    await client.query(
      `UPDATE refresh_tokens
       SET revoked_at = now(),
           rotated_to = $1,
           replacement_envelope = $2,
           envelope_expires_at = $3,
           envelope_kid = $4
       WHERE id = $5`,
      [nextId, envelope, envelopeExpiresAt, kid, token.id],
    );

    await client.query("COMMIT");

    return {
      result: "ok",
      cookies: bundle,
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/** Rotates the presented refresh token. Distributed-safe across replicas with
 *  PostgreSQL family row locks, leeway envelope recovery, and bounded deadlock retries. */
export async function rotateRefreshToken(
  presented: string,
  res: Response,
  ip: string | null,
): Promise<RefreshResult> {
  const hash = sha256hex(presented);
  let attempt = 0;

  while (true) {
    try {
      let inFlight = inFlightRotations.get(hash);
      if (!inFlight) {
        inFlight = executeRotation(hash, ip).finally(() => {
          inFlightRotations.delete(hash);
        });
        inFlightRotations.set(hash, inFlight);
      }

      const outcome = await inFlight;
      if (outcome.result === "ok" && outcome.cookies) {
        applySessionCookies(res, outcome.cookies.access, outcome.cookies.refresh, outcome.cookies.csrf);
      }
      return outcome.result;
    } catch (err: any) {
      attempt++;
      const isRetryable = err?.code === "40P01" || err?.code === "40001";
      if (isRetryable && attempt < MAX_ROTATION_RETRIES) {
        const delayMs = Math.floor(Math.random() * (15 * Math.pow(2, attempt)));
        log.warn("auth.refresh.deadlock_retry", { attempt, sqlState: err.code, delayMs });
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
}

export async function revokeRefreshToken(presented: string) {
  const hash = sha256hex(presented);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: discRows } = await client.query<{ family_id: string }>(
      `SELECT family_id FROM refresh_tokens WHERE token_hash = $1`,
      [hash],
    );
    if (discRows.length > 0) {
      const familyId = discRows[0].family_id;
      await client.query(
        `SELECT id FROM refresh_token_families WHERE id = $1 FOR UPDATE`,
        [familyId],
      );
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
        [hash],
      );
      await client.query(
        `UPDATE refresh_token_families SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
        [familyId],
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/** Revoke every live session of a user (account-wide logout).
 *  Strict lock hierarchy: locks all families of the user in ascending UUID order. */
export async function revokeAllUserSessions(userId: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT id FROM refresh_token_families WHERE user_id = $1 ORDER BY id ASC FOR UPDATE`,
      [userId],
    );
    await client.query(
      `UPDATE refresh_token_families SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    await client.query(
      `UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export function constantTimeEquals(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** True when the request authenticates via cookie credentials rather than
 *  Bearer header — CSRF protection applies to all cookie-authenticated paths.
 *  Cookie-only endpoints (/api/auth/refresh, /api/auth/logout) cannot bypass CSRF
 *  checks via an arbitrary Authorization header. */
export function cookieAuthed(req: Request) {
  const hasRefreshCookie = Boolean(req.cookies?.[REFRESH_COOKIE]);
  const hasAccessCookie = Boolean(req.cookies?.[ACCESS_COOKIE]);
  const isBearer = (req.headers.authorization ?? "").startsWith("Bearer ");

  // Cookie-only endpoints never accept Bearer tokens; passing an Authorization header
  // cannot exempt them from CSRF when a session cookie is present.
  const path = req.originalUrl?.split("?")[0] || (req.baseUrl ? `${req.baseUrl}${req.path}` : req.path);
  const isCookieOnlyEndpoint =
    path === "/api/auth/refresh" ||
    path === "/api/auth/logout" ||
    req.path === "/refresh" ||
    req.path === "/logout";

  if (isCookieOnlyEndpoint) {
    return hasRefreshCookie;
  }

  return (hasAccessCookie || hasRefreshCookie) && !isBearer;
}
