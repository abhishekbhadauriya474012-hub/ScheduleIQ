import express from "express";
import cors from "cors";
import helmet from "helmet";
import { pool } from "./db/pool";
import { authRouter } from "./routes/auth";
import { requireAuth } from "./middleware/auth";
import { projectsRouter } from "./routes/projects";
import { projectUploadsRouter, uploadRouter } from "./routes/uploads";
import { ensureUploadDir } from "./lib/storage";

export function createServer() {
  ensureUploadDir();
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: process.env.CORS_ORIGIN ?? "http://localhost:5173" }));
  app.use(express.json());

  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/projects", projectUploadsRouter);
  app.use("/api/uploads", uploadRouter);
  app.get("/api/whoami", requireAuth, (req, res) => res.json({ userId: (req as any).userId }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: any, _req: any, res: express.Response, _next: any) => {
    if (!res.headersSent) res.status(500).json({ errors: [{ field: "server", message: "internal error" }] });
  });

  return app;
}
