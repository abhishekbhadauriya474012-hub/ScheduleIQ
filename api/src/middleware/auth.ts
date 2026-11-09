import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

const jwtSecret = process.env.JWT_SECRET!;

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ errors: [{ field: "authorization", message: "Bearer token required" }] });
  }
  try {
    const payload = jwt.verify(header.slice(7), jwtSecret) as { sub: string };
    (req as any).userId = payload.sub;
    next();
  } catch {
    res.status(401).json({ errors: [{ field: "authorization", message: "invalid or expired token" }] });
  }
}
