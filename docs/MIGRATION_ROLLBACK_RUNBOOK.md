# ScheduleIQ — Database Migration & Rollback Runbook

## 1. Migration Architecture & Safety Standards

ScheduleIQ executes database migrations via `api/src/db/migrate.ts`.
- **Idempotency:** Every migration file (`001_*.sql` to `015_*.sql`) is tracked in the `_migrations` table with timestamps.
- **Atomicity:** Each migration runs inside an isolated transaction (`BEGIN` ... `COMMIT`). If any statement fails, the transaction is immediately rolled back via `ROLLBACK`, leaving the schema clean.
- **Ordered Execution:** Migrations are applied in strict alphabetical/lexicographical order.

---

## 2. Applying Migrations

### In Containerized Environments:
```bash
docker compose -f docker-compose.prod.yml run --rm migration
```

### Direct CLI / Development:
```bash
npm --prefix api run migrate
```

---

## 3. Rollback Procedures by Migration

If a migration must be reverted, follow the designated rollback commands below and remove the corresponding record from `_migrations`.

| Migration File | Feature | Down / Rollback SQL |
| :--- | :--- | :--- |
| **015_phase16_hardening_and_immutability.sql** | Snapshot & Baseline Immutability Triggers | `DROP TRIGGER IF EXISTS trg_lookahead_commitment_immutability ON lookahead_commitments; DROP TRIGGER IF EXISTS trg_weekly_work_plan_immutability ON weekly_work_plans; DROP TRIGGER IF EXISTS trg_baseline_activities_immutability ON baseline_activities; DROP TRIGGER IF EXISTS trg_baseline_immutability ON baselines;` |
| **014_lookaheads_and_commitments.sql** | Phase 15 Lookahead & Commitments | `DROP TABLE IF EXISTS lookahead_commitments CASCADE; DROP TABLE IF EXISTS weekly_work_plans CASCADE; DROP TABLE IF EXISTS project_trades CASCADE;` |
| **013_schedule_scenarios.sql** | Phase 14 Scenarios | `DROP TABLE IF EXISTS schedule_scenarios CASCADE;` |
| **012_actual_date_columns.sql** | Actual Dates Metadata | `ALTER TABLE schedules DROP COLUMN IF EXISTS actual_start_column_available; ALTER TABLE schedules DROP COLUMN IF EXISTS actual_finish_column_available;` |
| **011_has_actual_date_columns.sql** | Actual Dates Flag | `ALTER TABLE schedules DROP COLUMN IF EXISTS has_actual_date_columns;` |
| **010_source_critical_fields.sql** | Source Critical Fields | `ALTER TABLE activities DROP COLUMN IF EXISTS source_total_float_hours; ALTER TABLE activities DROP COLUMN IF EXISTS source_is_critical;` |
| **009_baselines_comparison.sql** | Baselines & Baseline Activities | `DROP TABLE IF EXISTS baseline_activities CASCADE; DROP TABLE IF EXISTS baselines CASCADE;` |

After running the rollback SQL, remove the recorded entry from `_migrations`:
```sql
DELETE FROM _migrations WHERE name = '015_phase16_hardening_and_immutability.sql';
```
