# ScheduleIQ — Incident Recovery Checklist

## 1. High-Severity Incident Response Workflow

```
[ ALERT TRIGGERED ]
         │
         ▼
[ 1. Assess Impact & Triage ]
 - Check /readyz across all nodes
 - Determine customer-facing impact (Read vs Write vs Total Outage)
         │
         ▼
[ 2. Isolate & Contain ]
 - If database corruption suspected: stop api & worker immediately
 - If single bad deployment: initiate immediate rollback to prior container image
         │
         ▼
[ 3. Diagnose & Mitigate ]
 - Follow scenario checklist below
         │
         ▼
[ 4. Verify Resolution ]
 - Run test queries, verify /readyz, check error log rates
         │
         ▼
[ 5. Post-Mortem & Root Cause Analysis ]
 - Document timeline, impact, root cause, and preventative action items
```

---

## 2. Specific Scenario Checklists

### Scenario A: Database Unreachable (`db: "down"` on `/readyz`)
- [ ] Check container or DB status: `docker compose ps db` or cloud console.
- [ ] Inspect PostgreSQL server logs for OOM kill or disk full conditions.
- [ ] Verify database credentials and network connectivity: `docker compose exec api node -e "require('pg').Client..."`.
- [ ] If corrupted, follow `docs/DATABASE_BACKUP_RESTORE_RUNBOOK.md` to restore to verified snapshot.

### Scenario B: High Latency or Connection Pool Starvation
- [ ] Check active queries in PostgreSQL:
  ```sql
  SELECT pid, now() - query_start AS duration, query, state FROM pg_stat_activity WHERE state != 'idle' ORDER BY duration DESC;
  ```
- [ ] Terminate runaway long-running locks or unindexed queries:
  ```sql
  SELECT pg_terminate_backend(pid);
  ```
- [ ] Verify connection pool settings in `api/src/db/pool.ts` (`max: 20`).

### Scenario C: Redis Failure
- [ ] Check Redis container: `docker compose ps redis`.
- [ ] Verify that API is operating in in-memory rate-limiting fallback mode without throwing 500 errors.
- [ ] Restart Redis container: `docker compose restart redis`.
- [ ] Confirm `/readyz` returns `redis: "up"`.

### Scenario D: Background Worker Stalled or High Job Backlog
- [ ] Query pending jobs: `SELECT id, type, status, attempts, created_at FROM jobs WHERE status='pending' ORDER BY created_at;`
- [ ] Inspect worker logs: `docker compose logs --tail=100 worker`
- [ ] Scale up worker instances: `docker compose up -d --scale worker=3`
