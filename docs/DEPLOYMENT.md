# ScheduleIQ Deployment Runbook (Phase 8)

Staging/production deployment for ScheduleIQ. Prerequisites: Docker + Docker
Compose v2, a TLS-terminating proxy in front (or the platform's load balancer).

## 1. Configuration & secrets

Prerequisites:
- Docker Engine 24+ & Docker Compose v2.
- OpenSSL (for cryptographically secure secret generation).
- TLS-terminating load balancer / reverse proxy (Nginx, Caddy, Cloudflare, or AWS ALB) terminating HTTPS in front of port 80.

Create `.env.production` next to `docker-compose.prod.yml` (git-ignored). To avoid command-substitution errors in single-quoted heredocs and prevent accidental overwrites, run:

```bash
# Verify .env.production does not already exist
if [ -f .env.production ]; then
  echo "Error: .env.production already exists. Aborting to prevent overwrite." >&2
  exit 1
fi

# Generate secrets in variables first
PG_PASS=$(openssl rand -hex 24)
JWT_SEC=$(openssl rand -hex 32)

# Write configuration using unquoted EOF so variables expand properly
cat << EOF > .env.production
POSTGRES_USER=scheduleiq
POSTGRES_PASSWORD=${PG_PASS}
POSTGRES_DB=scheduleiq
JWT_SECRET=${JWT_SEC}
CORS_ORIGIN=https://app.yourdomain.com
RATE_LIMIT_AUTH=10
TRUST_PROXY=1
# Optional: explicit 256-bit envelope key for distributed refresh tokens
# (defaults to deterministic HMAC derived from JWT_SECRET when unset)
# SESSION_ENVELOPE_KEY=$(openssl rand -hex 32)
EOF

chmod 600 .env.production
```

Fail-fast validation is enforced in `api/src/index.ts`: missing
`JWT_SECRET`/`DATABASE_URL` aborts startup; in `NODE_ENV=production` a
`JWT_SECRET` shorter than 32 chars aborts startup. No secret may ever be
committed or baked into an image.

Environment contract (all variables): `DATABASE_URL`, `JWT_SECRET`, `NODE_ENV`,
`PORT`, `CORS_ORIGIN`, `UPLOAD_DIR`, `UPLOAD_MAX_MB`, `RATE_LIMIT_AUTH`,
`REDIS_URL`, `JOB_LOCK_TIMEOUT_MIN` — see docs/OPERATIONS.md §1.

## 2. Redis failure policy (explicit)

The shared rate limiter uses Redis (`REDIS_URL`). If Redis is unreachable the
API **falls back to per-instance in-memory limiting** — limits are still
enforced (never fail-open), auth keeps working, and `/readyz` reports
`redis: "down"`. Alert on `redis: "down"`; until restored, N replicas multiply
the effective limit by N. No other feature depends on Redis.

## 3. First deployment (staging / production)

```bash
# 1. Build container images
docker compose -f docker-compose.prod.yml build

# 2. Start services (the 'migration' service auto-applies migrations before api & worker boot)
docker compose -f docker-compose.prod.yml up -d --scale api=2

# (Alternative manual step: run migrations explicitly if preferred)
# docker compose -f docker-compose.prod.yml run --rm migration

# 3. Create the initial platform super admin user (after the user registers in the app):
docker compose -f docker-compose.prod.yml exec api npx tsx src/scripts/bootstrap-super-admin.ts admin@yourcompany.com
```

Verify:
- Health check: `curl -fsS https://<host>/health` or `https://<host>/api/health` → `{"ok":true}`.
- Readiness probe: `curl -fsS https://<host>/readyz` or `https://<host>/api/readyz` → `{"ok":true,"db":"up","redis":"up","pending_jobs":0}`.
Browser: sign in — session cookies must show `HttpOnly`, `SameSite=Lax`,
`Secure` (production sets `Secure`; staging over plain http will not store
them in a real browser — use TLS in staging too, e.g. Caddy or Traefik).

## 4. Database migration strategy

- Migrations are ordered `.sql` files in `api/migrations`, applied by
  `npm run migrate`; each runs inside a transaction and is recorded in
  `_migrations` — re-running is a no-op.
- **Deploy order: migrate BEFORE rolling new API replicas** (the rule every
  migration must keep: old code + new schema works).
  1. Scale down or deploy-replace API replicas (they keep serving until stop).
  2. Run the migration step (§3 above) — brief.
  3. Roll out new API/worker images.
- Migration authoring rules: additive first (add nullable columns/tables,
  backfill, then enforce), never drop data on expiry/suspension, every
  constraint change is tested against a restored production snapshot first
  (see §6).

## 5. Rolling updates

```bash
docker compose -f docker-compose.prod.yml build api worker web
docker compose -f docker-compose.prod.yml run --rm api npx tsx src/db/migrate.ts   # if new migrations
docker compose -f docker-compose.prod.yml up -d --no-deps --scale api=2 api worker web
```

Job claiming is `FOR UPDATE SKIP LOCKED` — API replicas and workers can roll
independently; in-flight jobs finish or are reclaimed after
`JOB_LOCK_TIMEOUT_MIN`.

## 6. Backup & restore (verified procedure)

Nightly (host cron): `ops/backup.sh /var/backups/scheduleiq` — compressed
`pg_dump -Fc` + automatic TOC self-check. Keep 14 days; also back up the
`uploads` volume (a DB row without its file cannot be re-parsed).

Restore (verified end-to-end on 2026-11-11: dump → restore into temp DB →
row counts of users/companies/projects/uploads/metrics/formulas/refresh_tokens
all matched the live DB):

```bash
docker compose -f docker-compose.prod.yml stop api worker   # stop writes
SWAP=0 ops/restore.sh backup_YYYY-MM-DD_HHMM.dump   # restores into *_restore_verify, prints counts
SWAP=1 ops/restore.sh backup_YYYY-MM-DD_HHMM.dump   # after inspection: atomically swaps it in
docker compose -f docker-compose.prod.yml start api worker
```

The script asks for the DB name to confirm, restores into a temp database
first, prints live-vs-restored counts, and only swaps on the second,
explicit invocation.

## 7. Health, readiness, monitoring

- `GET /health` — liveness (always 200 when the process is up).
- `GET /readyz` — DB connectivity + pending-job backlog + `redis` status;
  503 when the DB is down. Point LB/health probes here.
- Logs are single-line JSON (`ts`, `level`, `msg`, `requestId`, …). Ship
  stdout to any collector; match client-reported failures to logs via
  `x-request-id`. Sensitive fields (password/token/auth/cookie keys) are
  redacted before serialization — see `api/src/lib/logger.ts`.
- Telemetry/exporter hook: `api/src/lib/telemetry.ts` emits
  `trace:http_request` lines (requestId, method, path, status, duration_ms).
  This is the single call-site to replace with an OpenTelemetry SDK exporter
  (Sentry/OTel Collector) when wire-level tracing is added — deliberate
  follow-up, documented here so the integration point is fixed.

## 8. Security headers / CSP verification

- API responses: helmet — CSP `default-src 'none'`, `frame-ancestors 'none'`,
  HSTS, nosniff, DENY framing.
- SPA (served by nginx, `web/nginx.conf`): strict CSP
  (`script-src 'self'`, no inline), nosniff, DENY, Referrer-Policy,
  Permissions-Policy. This CSP is tested against the actual production build:
  `phase8.test.ts` asserts the built `index.html` contains no inline scripts
  or event handlers and only same-origin `/assets/` files (run `vite build`
  before the API suite).

## 9. Staging checklist before promoting to production

1. `npm run migrate` applied cleanly against a restored production snapshot.
2. `/readyz` green with 2 API replicas and 1 worker.
3. Refresh + logout + cross-company access checks (Phase 8 tests) green.
4. Backup ran, `pg_restore -l` self-check passed, one restore drill done.
5. CORS_ORIGIN matches the exact staging origin; cookies carry `Secure`.
6. Load test at ~2× expected peak auth traffic (rate limiter engaged, Redis
   shared counters confirmed: 429 body has `Retry-After`).
