import { Router } from "express";
import bcrypt from "bcryptjs";
import { pool } from "../db/pool";
import { createAuthRateLimit } from "../middleware/rateLimit";
import { clearSessionCookies, issueSession, revokeRefreshToken, rotateRefreshToken, REFRESH_COOKIE } from "../lib/session";
import type { Request, Response } from "express";

const authRateLimit = createAuthRateLimit();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().toLowerCase();
}

function validBody(body: unknown): body is { email: string; password: string } {
  const b = (body ?? {}) as { email?: string; password?: string };
  const email = normalizeEmail(b.email);
  // max length bounds bcrypt CPU cost; min 8 is the account policy
  return EMAIL_RE.test(email) && typeof b.password === "string" && b.password.length >= 8 && b.password.length <= 200;
}

// Constant-cost dummy hash to prevent account enumeration via timing side-channel
const DUMMY_HASH = "$2a$12$e8I5Gy.HwF2G2q0qI0Zq5e7Y5q3W2y1Z0qI0Zq5e7Y5q3W2y1Z0qI";

export const authRouter = Router();

authRouter.post("/register", authRateLimit, async (req, res) => {
  if (!validBody(req.body)) {
    return res.status(400).json({ errors: [{ field: "body", message: "valid email and password (min 8 chars) required" }] });
  }
  const email = normalizeEmail(req.body.email);
  const { password } = req.body;
  try {
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email, created_at`,
      [email, hash],
    );
    res.status(201).json(rows[0]);
  } catch (e: any) {
    if (e.code === "23505") return res.status(409).json({ errors: [{ field: "email", message: "email already registered" }] });
    throw e;
  }
});

// Phase 8: no token in the response body — session lives in HttpOnly cookies
// only (never exposed to frontend JS). Constant-time evaluation on both hit and miss.
authRouter.post("/login", authRateLimit, async (req, res) => {
  if (!validBody(req.body)) {
    return res.status(400).json({ errors: [{ field: "body", message: "valid email and password required" }] });
  }
  const email = normalizeEmail(req.body.email);
  const { rows } = await pool.query(`SELECT id, password_hash, role FROM users WHERE email = $1`, [email]);
  const user = rows[0];
  if (!user) {
    await bcrypt.compare(req.body.password, DUMMY_HASH);
    return res.status(401).json({ errors: [{ field: "credentials", message: "invalid email or password" }] });
  }
  if (!(await bcrypt.compare(req.body.password, user.password_hash))) {
    return res.status(401).json({ errors: [{ field: "credentials", message: "invalid email or password" }] });
  }
  const clientIp = req.ip ?? req.socket.remoteAddress ?? null;
  await issueSession(res, user.id, clientIp);
  res.json({ userId: user.id, role: user.role ?? "user" });
});

// Rotation: every refresh mints a NEW refresh token and revokes the presented
// one. Reuse of a revoked token (theft/replay) revokes ALL of the user's
// sessions and forces re-login everywhere.
authRouter.post("/refresh", async (req: Request, res: Response) => {
  const presented = (req.cookies as Record<string, string>)?.[REFRESH_COOKIE];
  if (!presented) {
    clearSessionCookies(res);
    return res.status(401).json({ errors: [{ field: "session", message: "no refresh token" }] });
  }
  const result = await rotateRefreshToken(presented, res, req.socket.remoteAddress ?? null);
  if (result !== "ok") {
    clearSessionCookies(res);
    return res.status(401).json({
      errors: [{ field: "session", message: result === "replay" ? "session revoked — sign in again" : "invalid refresh token" }],
    });
  }
  res.json({ refreshed: true });
});

// Logout revokes the presented refresh token server-side (not just the cookie)
// and clears all session cookies. Works with or without a valid access token.
authRouter.post("/logout", async (req: Request, res: Response) => {
  const presented = (req.cookies as Record<string, string>)?.[REFRESH_COOKIE];
  if (presented) await revokeRefreshToken(presented);
  clearSessionCookies(res);
  res.status(204).end();
});
