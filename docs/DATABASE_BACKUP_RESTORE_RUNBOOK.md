# ScheduleIQ — Database Backup & Disaster Recovery Runbook

## 1. Backup Strategy & Policies

- **Recovery Point Objective (RPO):** Maximum 1 hour (via automated logical snapshots) / Continuous WAL archiving.
- **Recovery Time Objective (RTO):** Maximum 15 minutes to restored, verified staging database.
- **Storage Location:** Backups are stored in isolated encrypted cloud storage (e.g. AWS S3 with Glacier Lifecycle) with Write-Once-Read-Many (WORM) retention.

---

## 2. Taking a Manual or Scheduled Backup

### Cross-Platform Node Automation:
```bash
node ops/backup.js /var/backups/scheduleiq scheduleiq
```

### Docker Compose CLI (Linux / Bash):
```bash
./ops/backup.sh /var/backups/scheduleiq
```

### Native Docker CLI Command:
```bash
docker compose -f docker-compose.prod.yml exec -T db \
  pg_dump -U scheduleiq -d scheduleiq --clean --if-exists > backup_$(date +%Y%m%d_%H%M%S).sql
```

---

## 3. Disaster Recovery & Restoration Procedure

### Step 1: Scale Down Ingress Writes
To prevent split-brain state or writes to a stale database during recovery:
```bash
docker compose -f docker-compose.prod.yml stop api worker
```

### Step 2: Restore into an Isolated Verification Database First
Never restore directly over production without testing in an isolated staging/verification database:
```bash
node ops/restore.js /var/backups/scheduleiq/backup_20261113.sql scheduleiq_restore_verify --yes
```

### Step 3: Run Disaster Recovery Verification Audit
Execute the automated post-restore integrity suite:
```bash
node ops/dr_verify.js
```
The verification suite confirms:
- 100% row count parity across `users`, `companies`, `projects`, `uploads`, `activities`, and `commitments`.
- Immutability database triggers (Migration 015) remain active on the restored database, blocking illegal snapshot updates.

### Step 4: Database Swap & Traffic Restoration
Once verified, swap the verified database into primary service:
```sql
-- In PostgreSQL admin console:
ALTER DATABASE scheduleiq RENAME TO scheduleiq_pre_dr_archive;
ALTER DATABASE scheduleiq_restore_verify RENAME TO scheduleiq;
```

### Step 5: Resume Traffic
```bash
docker compose -f docker-compose.prod.yml start api worker
curl -f http://localhost:4000/readyz
```
