// Phase 8: minimal cookie parser (no dependency). Only trusted for session +
// CSRF cookie names defined in lib/session.ts; values are opaque tokens.
import type { NextFunction, Request, Response } from "express";

export function cookieParser(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (header) {
    for (const part of header.split(";")) {
      const idx = part.indexOf("=");
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (!out[k]) out[k] = decodeURIComponent(v);
      }
    }
  }
  (req as any).cookies = out;
  next();
}
