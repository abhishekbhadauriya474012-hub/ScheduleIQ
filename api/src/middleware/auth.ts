import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { pool } from "../db/pool";
import { ACCESS_COOKIE } from "../lib/session";

const jwtSecret = process.env.JWT_SECRET!;

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  // Phase 8: browser sessions authenticate via the HttpOnly access cookie;
  // API clients keep Bearer tokens. Header wins when both are present.
  const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
  const cookieToken = (req.cookies as Record<string, string> | undefined)?.[ACCESS_COOKIE];
  const token = bearer ?? cookieToken;
  if (!token) {
    return res.status(401).json({ errors: [{ field: "authorization", message: "Bearer token required" }] });
  }
  try {
    // alg pinned: a token with a different/none alg header must never verify
    const payload = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] }) as { sub: string };
    if (typeof payload.sub !== "string" || !payload.sub) throw new Error("bad subject");
    (req as any).userId = payload.sub;
    next();
  } catch {
    res.status(401).json({ errors: [{ field: "authorization", message: "invalid or expired token" }] });
  }
}

const PLATFORM_ROLES = new Set(["admin", "platform_super_admin"]);

/** Platform administration (Phase 6). Enforced against the DATABASE role, never
 *  a token claim. 'admin' (Phase 5) remains accepted; 'platform_super_admin'
 *  is the Phase 6 role, grantable only via scripts/bootstrap-super-admin.ts. */
export async function requirePlatformAdmin(req: Request, res: Response, next: NextFunction) {
  return requireAuth(req, res, () => {
    pool
      .query(`SELECT role FROM users WHERE id=$1`, [(req as any).userId])
      .then(({ rows }) => {
        if (!PLATFORM_ROLES.has(rows[0]?.role)) {
          return res.status(403).json({ errors: [{ field: "authorization", message: "platform administrator role required" }] });
        }
        next();
      })
      .catch(next);
  });
}

// Kept for compatibility with Phase 5 imports; same enforcement.
export const requireAdmin = requirePlatformAdmin;

export type CompanyRole = "owner" | "company_admin" | "project_manager" | "member";

/** Resolves the acting company for the request: the X-Company-Id header when
 *  it is one of the caller's memberships, otherwise the caller's first
 *  membership. Attaches companyId/companyRole; 403 when the caller has no
 *  membership at all. Company isolation is enforced by the DB CHECK via this
 *  membership lookup — a forged header for another company is rejected here. */
export async function requireCompanyContext(req: Request, res: Response, next: NextFunction) {
  return requireAuth(req, res, () => {
    const requested = (req.headers["x-company-id"] as string | undefined) ?? null;
    pool
      .query(
        // company_id tiebreaker: created_at alone can tie, and the default
        // workspace must be deterministic
        `SELECT company_id, role FROM company_memberships WHERE user_id=$1 ORDER BY created_at, company_id`,
        [(req as any).userId],
      )
      .then(({ rows }) => {
        const chosen = requested ? rows.find((r) => r.company_id === requested) : rows[0];
        if (!chosen) {
          return res.status(403).json({ errors: [{ field: "company", message: "no company membership — create a workspace first" }] });
        }
        (req as any).companyId = chosen.company_id;
        (req as any).companyRole = chosen.role as CompanyRole;
        next();
      })
      .catch(next);
  });
}

const COMPANY_ADMIN_ROLES: ReadonlySet<string> = new Set(["owner", "company_admin"]);

export function requireCompanyAdmin(req: Request, res: Response, next: NextFunction) {
  if (!COMPANY_ADMIN_ROLES.has((req as any).companyRole)) {
    return res.status(403).json({ errors: [{ field: "authorization", message: "company admin role required" }] });
  }
  next();
}

export function requireCompanyOwner(req: Request, res: Response, next: NextFunction) {
  if ((req as any).companyRole !== "owner") {
    return res.status(403).json({ errors: [{ field: "authorization", message: "company owner role required" }] });
  }
  next();
}
