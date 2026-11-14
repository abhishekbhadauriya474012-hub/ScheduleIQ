# ScheduleIQ v1.0 — Production Go-Live Checklist & Deployment Runbook

**Target Release:** v1.0.0-GA  
**Target Architecture:** Docker Compose / Cloud VM or Managed Container Cluster (AWS ECS / GCP Cloud Run / Dedicated Linux Server)  
**Security Level:** Enterprise Multi-Tenant SaaS  
**Approval Gate:** Requires explicit authorization from project owner before execution.

---

## 1. Pre-Deployment Infrastructure Prerequisites

Before executing the production deployment, verify the following external prerequisites:

- [ ] **Target Host Provisioned:** Linux (Ubuntu 22.04 LTS / Debian 12 / RHEL 9) with Docker Engine 24+ and Docker Compose v2.
- [ ] **Sizing Requirements:**
  - Minimum: 4 vCPU, 8 GB RAM, 50 GB NVMe SSD (staging / small pilot)
  - Recommended Production: 8 vCPU, 16 GB RAM, 200 GB NVMe SSD with automated EBS/PD snapshots
- [ ] **DNS Records Configured:**
  - A/CNAME record: `app.scheduleiq.com` -> Host public IP or Application Load Balancer
  - A/CNAME record: `api.scheduleiq.com` (if routing API on dedicated subdomain)
- [ ] **SSL/TLS Certificates Ready:**
  - Let's Encrypt / Certbot automated certs OR corporate wildcard SSL certificate positioned at `/etc/ssl/certs/scheduleiq.crt` and `/etc/ssl/private/scheduleiq.key`.
- [ ] **Firewall & Security Groups Enforced:**
  - Inbound Allowed: Port 80 (HTTP redirect), Port 443 (HTTPS), Port 22 (SSH via bastion/VPN only).
  - Inbound Blocked: Port 5432 (Postgres), Port 6379 (Redis), Port 4000 (API), Port 8000 (AI).
  - All internal services MUST communicate strictly across Docker `internal: true` networks.

---

## 2. Production Secrets & Environment Configuration

Create `.env.production` on the production server (ensure permissions are `chmod 600 .env.production`).  
**NEVER commit this file to Git.**

```bash
# -------------------------------------------------------------
# ScheduleIQ v1.0 Production Environment Configuration
# Generate secure keys: openssl rand -hex 32
# -------------------------------------------------------------
NODE_ENV=production
PORT=4000
DATABASE_URL=postgres://scheduleiq_prod_user:COMPLEX_DB_PASSWORD@db:5432/scheduleiq_prod
POSTGRES_USER=scheduleiq_prod_user
POSTGRES_PASSWORD=COMPLEX_DB_PASSWORD
POSTGRES_DB=scheduleiq_prod

# 32+ character cryptographically secure secret
JWT_SECRET=REPLACE_WITH_OPENSSL_RAND_HEX_32_OUTPUT_AT_LEAST_32_CHARS
REDIS_URL=redis://redis:6379
AI_SERVICE_URL=http://ai:8000
GEMINI_API_KEY=YOUR_OPTIONAL_GEMINI_API_KEY_HERE

# Production Domain & Security
CORS_ORIGIN=https://app.scheduleiq.com
UPLOAD_DIR=/app/.uploads
UPLOAD_MAX_MB=50
RATE_LIMIT_AUTH=10
TRUST_PROXY=1

# Session Key Rotation Envelope (Phase 16)
SESSION_ENVELOPE_ACTIVE_KID=v1
SESSION_ENVELOPE_KEYS={"v1":"REPLACE_WITH_OPENSSL_RAND_HEX_32_KEY"}
```

---

## 3. Go-Live Execution Procedure

### Step 1: Pre-Flight Verification on Target Host
```bash
# 1. Verify Docker Engine and Compose
docker --version
docker compose version

# 2. Verify environment file integrity
test -f .env.production && echo "Environment file present" || (echo "ERROR: Missing .env.production" && exit 1)
```

### Step 2: Database Initialization & Migration
```bash
# 1. Start core data stores
docker compose -f docker-compose.prod.yml up -d db redis

# 2. Wait for Postgres and Redis health probes
docker compose -f docker-compose.prod.yml exec db pg_isready -U $POSTGRES_USER -d $POSTGRES_DB
docker compose -f docker-compose.prod.yml exec redis redis-cli ping

# 3. Apply all database migrations (001 - 015) transactionally
docker compose -f docker-compose.prod.yml run --rm migration
```

### Step 3: Rolling Service Deployment
```bash
# 1. Build and scale API behind Docker internal network
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d --scale api=2 --no-recreate api

# 2. Start Background Worker and AI Microservice
docker compose -f docker-compose.prod.yml up -d worker ai

# 3. Launch Frontend Web Server / Reverse Proxy
docker compose -f docker-compose.prod.yml up -d web
```

---

## 4. Post-Deployment Smoke Verification Checklist

Immediately upon launch, execute the following smoke verification tests:

| Check | Command / Action | Expected Result | Verified |
| :--- | :--- | :--- | :---: |
| **API Health Probe** | `curl -f https://app.scheduleiq.com/health` | HTTP 200 `{"ok":true}` | [ ] |
| **Readiness Probe** | `curl -f https://app.scheduleiq.com/readyz` | HTTP 200 `{"ok":true,"db":"up","redis":"up"}` | [ ] |
| **SSL/TLS Validation** | `curl -Iv https://app.scheduleiq.com` | Valid TLS 1.3 certificate, HSTS header present | [ ] |
| **User Registration** | Browser: Navigate to `/register`, create admin account | Account created; redirected to workspace onboarding | [ ] |
| **Workspace Setup** | Browser: Enter company name, submit | Workspace initialized with 14-day free trial | [ ] |
| **Schedule Upload** | Browser: Upload sample P6 `.xer` file | Status changes `uploaded` -> `processing` -> `parsed` | [ ] |
| **DCMA Health Audit**| Browser: Open Executive Analytics tab | Overall score, DCMA 14 metrics, critical risk rendered | [ ] |
| **Baseline Compare** | Browser: Save baseline, trigger comparison | Delay metrics, milestone slippages, and variance rendered | [ ] |
| **Audit CSV Export** | Browser: Export Health Audit CSV | CSV downloads with RFC 4180 headers & formula protection | [ ] |
| **Database Immutability**| Try editing snapshot code in DB via CLI | Update rejected by trigger with `Immutable field violation` | [ ] |

---

## 5. Rollback & Emergency Recovery Protocol

If an unrecoverable defect or failure is detected during go-live:

### Scenario A: Application Service Rollback (Zero Data Loss)
```bash
# 1. Revert to previous stable container images or Git commit tag
git checkout tags/v1.0.0-release-candidate
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d
```

### Scenario B: Database Schema Rollback
Follow `docs/MIGRATION_ROLLBACK_RUNBOOK.md`:
```bash
# Execute down-migrations in reverse order (015 -> 014 -> ...)
# Only necessary if breaking DDL was introduced
```

### Scenario C: Complete Disaster Recovery Restore
```bash
# Restore latest verified logical backup via ops/restore.js
export DATABASE_URL="postgres://scheduleiq_prod_user:$POSTGRES_PASSWORD@localhost:5432/scheduleiq_prod"
node ops/restore.js --file /var/backups/scheduleiq/scheduleiq_backup_latest.sql
```

---

## 6. Escalation & Operational Contacts

| Role | Contact Title | Escalation Trigger |
| :--- | :--- | :--- |
| **Infrastructure Lead** | DevOps / Cloud Architect | Host unavailability, network timeout, SSL certificate failure |
| **Database Administrator** | Lead DBA | Postgres connection exhaustion, disk space alert (> 85%), migration error |
| **Application Lead** | Lead Backend Engineer | Uncaught exceptions, worker job stall, CPM computation cycle bug |
| **Product Operations** | Release Manager | UAT blocker, customer onboarding defect, subscription entitlement bug |
