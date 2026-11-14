# ScheduleIQ — Monitoring, Observability & Alerting Guide

## 1. Observability Architecture

ScheduleIQ provides three tiers of operational visibility:
1. **Health & Readiness Probes:** Lightweight status endpoints for load balancers and orchestrators.
2. **Structured JSON Logs with Correlation IDs:** Every HTTP request carries an `x-request-id` header passed into structured application logs.
3. **Operational Metrics:** Prometheus-compatible operational statistics for database pools, job backlogs, and memory.

---

## 2. Health & Readiness Probes

### Liveness Probe (`GET /health`)
- **Purpose:** Verifies that the Node.js event loop is responsive.
- **Response:** `200 OK` `{"ok": true}`
- **Failure Reaction:** Restart container if unresponsive for 3 consecutive 10s intervals.

### Readiness Probe (`GET /readyz`)
- **Purpose:** Verifies that external dependencies (PostgreSQL database and Redis cache) are reachable and healthy before routing user traffic.
- **Response:** `200 OK`
  ```json
  {
    "ok": true,
    "db": "up",
    "pending_jobs": 0,
    "redis": "up"
  }
  ```
- **Failure Reaction:** If `db: "down"`, returns `503 Service Unavailable`. Ingress controller temporarily removes instance from active pool.

---

## 3. Recommended Production Alerting Thresholds

| Metric / Indicator | Warning Threshold | Critical / Pager Threshold | Action / Runbook |
| :--- | :--- | :--- | :--- |
| **API HTTP 5xx Rate** | > 1% over 5m | > 5% over 2m | Inspect application logs matching `error` level and correlation IDs. |
| **P95 Latency (API)** | > 500ms over 5m | > 1500ms over 5m | Inspect PostgreSQL active queries and CPU/memory limits. |
| **PostgreSQL Connection Pool** | > 15 / 20 active connections | >= 19 / 20 active connections | Inspect connection leaks or long-running transactions. |
| **Worker Pending Jobs Backlog** | > 20 pending jobs | > 100 pending jobs | Scale up worker replicas (`docker compose up -d --scale worker=3`). |
| **Job Failure Count (`jobs.status='failed'`)** | > 5 failed jobs / hour | > 20 failed jobs / hour | Inspect `jobs.last_error` in DB for corrupt schedule files. |
| **Redis Connectivity** | Redis status: `down` for > 30s | Redis unreachable > 2m | In-memory fallback engaged. Inspect Redis container or memory cap. |
| **Disk Space (Uploads Volume)** | > 80% capacity | > 90% capacity | Run upload cleanup or expand persistent volume. |
| **Daily Backup Job** | Backup duration > 10m | Backup exit code != 0 | Re-trigger backup script and verify database integrity. |
