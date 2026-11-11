// Phase 8: CSRF defense for cookie-authenticated requests (double-submit).
//
// A cross-site attacker cannot read siq_csrf (same-origin policy), so cannot
// send the matching header. Bearer-token requests (API clients, tests) are
// exempt — cookie theft is not their threat model. GET/HEAD/OPTIONS are
// exempt. Login/register carry no access cookie yet, so they pass naturally.
import type { NextFunction, Request, Response } from "express";
import { CSRF_COOKIE, CSRF_HEADER, constantTimeEquals, cookieAuthed } from "../lib/session";

export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (!cookieAuthed(req)) return next();
  const cookieToken = (req.cookies as Record<string, string> | undefined)?.[CSRF_COOKIE];
  const headerToken = req.headers[CSRF_HEADER] as string | undefined;
  if (cookieToken && headerToken && constantTimeEquals(cookieToken, headerToken)) return next();
  res.status(403).json({ errors: [{ field: "csrf", message: "missing or invalid CSRF token" }] });
}
