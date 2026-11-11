# ScheduleIQ Operations Guide (Phase 7)

Practical commands and configuration for running ScheduleIQ in production.
Nothing here replaces the architecture docs — this is the run-book.

## 1. Environment variables (api)

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string. Missing → the API refuses to start. |
| `JWT_SECRET` | yes | Must be ≥ 32 chars when `NODE_ENV=production`; missing/weak → the API refuses to start (fail-fast in `src/index.ts`). Generate with `openssl rand -hex 32`. |
| `NODE_ENV` | recommended | Set to `production` in deployed environments. |
| `PORT` | no (default 4000) | |
| `CORS_ORIGIN` | recommended | Browser origin allowed to call the API (default `http://localhost:5173`). |
| `UPLOAD_DIR` | no | Where uploaded schedules are stored (default `<repo>/.uploads`). Back this up. |
| `UPLOAD_MAX_MB` | no (default 50) | Per-file size cap. |
| `RATE_LIMIT_AUTH` | no (default 10) | Login/register attempts per IP+email per 15 min. Shared across replicas via `REDIS_URL` (Phase 8). |
| `TRUST_PROXY` | no (default `loopback`) | Reverse proxy trust configuration for Express ('loopback', '1', boolean, or CIDR). Protects against client IP spoofing via X-Forwarded-For. |
| `REDIS_URL` | recommended | Redis for the shared rate limiter. Failure policy: per-instance memory fallback, reported on `/readyz`. |
| `JOB_LOCK_TIMEOUT_MIN` | no (default 10) | Stale worker lock reclaim threshold. |

Never put secrets in the repo. `.env` is git-ignored; only `.env.example` is tracked.

## 2. Database backup & restore (Docker Compose)

Use `ops/backup.sh` (nightly cron; dumps + TOC self-check) and `ops/restore.sh`
(restore into a verified temp DB, then explicit swap) — full procedure and the
verified drill: **docs/DEPLOYMENT.md §6**. Manual commands:

```bash
# logical backup, compressed, timestamped
docker compose exec -T db pg_dump -U scheduleiq -Fc scheduleiq > backup_$(date +%F_%H%M).dump
```

Restore (stops writes — take the API down first):

```bash
docker compose stop api   # if running the api in compose
docker compose exec -T db pg_restore -U scheduleiq -d scheduleiq --clean --if-exists < backup_YYYY-MM-DD_HHMM.dump
```

Verify a backup without touching the live DB:

```bash
docker compose exec -T db pg_restore -l backup.dump > /dev/null && echo OK
```

Uploaded schedule files live in `UPLOAD_DIR` (or the `.uploads` volume) — back that directory up alongside the DB; a DB row without its file cannot be re-parsed.

## 3. Health & readiness

- `GET /health` — liveness (process up). Always unauthenticated.
- `GET /readyz` — readiness: checks DB connectivity and reports the pending-job backlog. Returns `503` when the DB is unreachable. Point load balancers / orchestrator probes at `/readyz`.
- Worker health: the worker logs every processed/failed job as JSON (`{"ts","level","msg","type","jobId"}`). A stalled worker shows as `pending_jobs` growing in `/readyz` with no `job processed` log lines.

## 4. Logging

The API and worker emit single-line JSON (see `api/src/lib/logger.ts`): `ts`, `level`, `msg`, plus bounded fields. Tokens, passwords and request bodies are never logged. Unhandled errors are logged with a server-side stack; the client always receives the generic `internal error`.

## 5. Rate limiting

`/api/auth/login` and `/api/auth/register` are limited to `RATE_LIMIT_AUTH` (default 10) attempts per IP+email per 15 minutes; the 429 response includes `Retry-After`. Since Phase 8 the counter lives in **Redis** (`REDIS_URL`), so the limit is shared across all API replicas; if Redis is unreachable, enforcement falls back to per-instance memory (never fail-open) and `/readyz` reports `redis: "down"`.

## 6. Production deployment notes

- Serve the API behind TLS-terminating reverse proxy; set `CORS_ORIGIN` to the exact browser origin (browser sessions use HttpOnly cookies with CSRF double-submit — Phase 8; non-browser clients may still use Bearer tokens).
- Run `npm run worker` alongside the API (one or more instances; job claiming is `FOR UPDATE SKIP LOCKED` — safe to scale out).
- Run migrations once per release: `npm run migrate` (each file runs inside a transaction and is recorded in `_migrations`).
- Bootstrap the first platform super admin exactly once, on the server:
  `npm run bootstrap:super-admin -- admin@yourcompany.com`
- The API fails to start if `JWT_SECRET` is missing or (in production) weaker than 32 chars — rotate by restarting with a new value (all sessions invalidate).

## 7. Known dev-tooling advisories (web)

`npm audit` reports vite/vitest/esbuild/tinypool advisories — all in **devDependencies** (dev server & test runner only; nothing ships in the production bundle, whose dependencies audit clean). Fixing requires a breaking upgrade to Vite 8 / Vitest 5 — planned, not part of this phase.
