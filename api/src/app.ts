import express from "express";
import cors from "cors";
import helmet from "helmet";
import { pool } from "./db/pool";
import { authRouter } from "./routes/auth";
import { requireAuth } from "./middleware/auth";

export function createServer() {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: process.env.CORS_ORIGIN ?? "http://localhost:5173" }));
  app.use(express.json());

  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRouter);
  app.get("/api/whoami", requireAuth, (req, res) => res.json({ userId: (req as any).userId }));

  return app;
}

export { pool };
