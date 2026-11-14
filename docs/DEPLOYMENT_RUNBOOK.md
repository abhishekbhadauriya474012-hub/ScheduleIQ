# ScheduleIQ — Deployment Runbook

## 1. Prerequisites for Deployment

1. Target host with Docker Engine 24+ and Docker Compose v2.
2. Production credentials injected via environment or secret manager (AWS Secrets Manager, HashiCorp Vault, Kubernetes Secrets).
3. DNS records pointed to the load balancer / edge server.
4. SSL/TLS certificates generated and positioned.
5. All CI/CD quality gates passed (375+ tests, 0 failures, 0 skips, 0 type errors).

---

## 2. Zero-Downtime Deployment Steps (Staging / Production)

### Step 1: Pre-Flight Health Check
Verify the existing production/staging instances are healthy before deployment:
```bash
curl -f https://app.scheduleiq.com/readyz
```
Expected output:
```json
{"ok": true, "db": "up", "pending_jobs": 0, "redis": "up"}
```

### Step 2: Database Migration Check
Execute database migrations through the migration container before restarting application services:
```bash
docker compose -f docker-compose.prod.yml run --rm migration
```
*Note:* Migrations are transactional and idempotent. If a migration fails, it issues an immediate rollback and prevents application traffic from routing to corrupt schema states.

### Step 3: Rolling Application Upgrade
Deploy new images with rolling zero-downtime scaling:
```bash
# Pull or build latest production release images
docker compose -f docker-compose.prod.yml build

# Scale API to ensure uninterrupted availability during rolling restart
docker compose -f docker-compose.prod.yml up -d --scale api=2 --no-recreate api
docker compose -f docker-compose.prod.yml up -d --no-deps api
docker compose -f docker-compose.prod.yml up -d worker web ai
```

### Step 4: Post-Deployment Smoke Verification
```bash
# 1. Probe readiness endpoint
curl -f https://app.scheduleiq.com/readyz

# 2. Check container logs for errors or startup failures
docker compose -f docker-compose.prod.yml logs --tail=50 api
docker compose -f docker-compose.prod.yml logs --tail=50 worker
```

---

## 3. Rollback Procedure

If fatal issues or unhandled regressions occur post-deployment:
1. Revert to previous image tag or Git release tag:
   ```bash
   git checkout tags/v1.0.X-stable
   docker compose -f docker-compose.prod.yml up -d
   ```
2. If database schema rollback is required, follow `docs/MIGRATION_ROLLBACK_RUNBOOK.md`.
