import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { pool } from "../db/pool";

const jwtSecret = process.env.JWT_SECRET!;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function validBody(body: unknown): body is { email: string; password: string } {
  const b = (body ?? {}) as { email?: string; password?: string };
  return EMAIL_RE.test(b.email ?? "") && typeof b.password === "string" && b.password.length >= 8;
}

export const authRouter = Router();

authRouter.post("/register", async (req, res) => {
  if (!validBody(req.body)) {
    return res.status(400).json({ errors: [{ field: "body", message: "valid email and password (min 8 chars) required" }] });
  }
  const { email, password } = req.body;
  try {
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email, created_at`,
      [email.toLowerCase(), hash],
    );
    res.status(201).json(rows[0]);
  } catch (e: any) {
    if (e.code === "23505") return res.status(409).json({ errors: [{ field: "email", message: "email already registered" }] });
    throw e;
  }
});

authRouter.post("/login", async (req, res) => {
  if (!validBody(req.body)) {
    return res.status(400).json({ errors: [{ field: "body", message: "valid email and password required" }] });
  }
  const { rows } = await pool.query(`SELECT id, password_hash FROM users WHERE email = $1`, [req.body.email.toLowerCase()]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(req.body.password, user.password_hash))) {
    return res.status(401).json({ errors: [{ field: "credentials", message: "invalid email or password" }] });
  }
  res.json({ token: jwt.sign({ sub: user.id }, jwtSecret, { expiresIn: "15m" }) });
});
