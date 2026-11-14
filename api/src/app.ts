import express from "express";
import cors from "cors";
import helmet from "helmet";
import { randomUUID } from "node:crypto";
import { pool } from "./db/pool";
import { authRouter } from "./routes/auth";
import { requireAuth } from "./middleware/auth";
import { adminRouter } from "./routes/admin";
import { companiesRouter } from "./routes/companies";
import { platformRouter } from "./routes/platform";
import { projectsRouter } from "./routes/projects";
import { projectUploadsRouter, uploadRouter } from "./routes/uploads";
import { projectBaselinesRouter, baselinesRouter } from "./routes/baselines";
import { projectAnalyticsRouter } from "./routes/analytics";
import { simulationRouter } from "./routes/simulation";
import { reportsRouter } from "./routes/reports";
import { portfolioRouter } from "./routes/portfolio";
import { lookaheadRouter } from "./routes/lookahead";
import { ensureUploadDir } from "./lib/storage";
import { log } from "./lib/logger";
import { cookieParser } from "./middleware/cookies";
import { csrfProtection } from "./middleware/csrf";
import { redisOrNull } from "./lib/redis";
import { traceEvent } from "./lib/telemetry";

export function createServer() {
  ensureUploadDir();
  const app = express();

  // Reverse-proxy trust configuration: safe default 'loopback' ensures direct
  // external requests cannot spoof client IPs via arbitrary X-Forwarded-For
  // headers, while properly resolving client IP when behind local proxies (e.g. Nginx).
  // Configurable via TRUST_PROXY (e.g. '1', boolean, or CIDR).
  const rawTrust = process.env.TRUST_PROXY ?? "loopback";
  const trustProxySetting =
    rawTrust === "true"
      ? true
      : rawTrust === "false"
        ? false
        : /^\d+$/.test(rawTrust.trim())
          ? Number(rawTrust.trim())
          : rawTrust;
  app.set("trust proxy", trustProxySetting);

  // Phase 8 security headers: strict CSP for every response (JSON API serves
  // no active content — default-src 'none' + no framing). X-Frame-Options,
  // HSTS, nosniff, referrer-policy come from helmet defaults.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], formAction: ["'none'"] },
      },
      frameguard: { action: "deny" },
      hsts: { maxAge: 31536000, includeSubDomains: true },
    }),
  );
  // Cookies + CSRF (double-submit) for the cookie-authenticated path.
  app.use(cookieParser);
  app.use(csrfProtection);
  app.use(cors({ origin: process.env.CORS_ORIGIN ?? "http://localhost:5173", credentials: true }));
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true, limit: "10mb" }));

  // Phase 8 correlation id: echo the caller's or mint one; every log line and
  // the x-request-id response header carry it for cross-service tracing.
  app.use((req, res, next) => {
    const id = (req.headers["x-request-id"] as string) || randomUUID();
    (req as any).requestId = id;
    res.setHeader("x-request-id", id);
    const start = Date.now();
    res.on("finish", () => {
      traceEvent("http_request", { requestId: id, method: req.method, path: req.path, status: res.statusCode, duration_ms: Date.now() - start });
    });
    next();
  });

  const healthHandler = (_req: express.Request, res: express.Response) => res.json({ ok: true });
  app.get("/health", healthHandler);
  app.get("/api/health", healthHandler);

  // Readiness: DB connectivity is the dependency that matters; pending_jobs
  // gives workers/dashboards a backlog signal; redis powers the shared rate
  // limiter (degraded → per-instance memory, so only reported, not fatal).
  // Never leaks data.
  const readyzHandler = async (_req: express.Request, res: express.Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT (SELECT count(*) FROM jobs WHERE status='pending') AS pending_jobs`,
      );
      const redis = (await redisOrNull()) ? "up" : "down";
      res.json({ ok: true, db: "up", pending_jobs: Number(rows[0].pending_jobs), redis });
    } catch (e: any) {
      log.error("readiness check failed", { error: String(e?.message) });
      res.status(503).json({ ok: false, db: "down" });
    }
  };
  app.get("/readyz", readyzHandler);
  app.get("/api/readyz", readyzHandler);
  app.use("/api/auth", authRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/projects", projectUploadsRouter);
  app.use("/api/projects", projectBaselinesRouter);
  app.use("/api/projects", projectAnalyticsRouter);
  app.use("/api/projects", simulationRouter);
  app.use("/api/projects", reportsRouter);
  app.use("/api/projects", lookaheadRouter);
  app.use("/api/portfolio", portfolioRouter);
  app.use("/api/baselines", baselinesRouter);
  app.use("/api/uploads", uploadRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/companies", companiesRouter);
  app.use("/api/platform", platformRouter);
  app.get("/api/whoami", requireAuth, async (req, res) => {
    const { rows } = await pool.query(`SELECT role FROM users WHERE id=$1`, [(req as any).userId]);
    res.json({ userId: (req as any).userId, role: rows[0]?.role ?? "user" });
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: any, _req: any, res: express.Response, _next: any) => {
    // log server-side only; the response is intentionally generic (no stack,
    // no driver errors — those can leak schema or secrets). The correlation id
    // lets ops match the client's failed request to this log line.
    log.error("unhandled request error", { requestId: _req?.requestId, error: String(err?.message ?? err), stack: err?.stack });
    if (!res.headersSent) res.status(500).json({ errors: [{ field: "server", message: "internal error" }] });
  });

  return app;
}
