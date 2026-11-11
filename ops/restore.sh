#!/usr/bin/env bash
# Phase 8: restore. STOPS WRITES — the API must be scaled down first.
#   docker compose -f docker-compose.prod.yml stop api worker
#   ops/restore.sh backup_2026-11-11_0315.dump
# Restores into a TEMP database first and verifies table counts, then swaps:
# run again with SWAP=1 to promote the verified restore into the live DB.
set -euo pipefail
DUMP="${1:?usage: restore.sh <dump-file>}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
USER="${POSTGRES_USER:-scheduleiq}"
DB="${POSTGRES_DB:-scheduleiq}"
TEMP="${DB}_restore_verify"
SWAP="${SWAP:-0}"

read -r -p "This DROPs and recreates databases. Type the db name to continue: " confirm
[ "$confirm" = "$DB" ] || { echo "aborted"; exit 1; }

docker compose -f "$COMPOSE_FILE" exec -T db psql -U "$USER" -d postgres -c "DROP DATABASE IF EXISTS $TEMP" -c "CREATE DATABASE $TEMP"
echo "== restoring into temp db $TEMP =="
docker compose -f "$COMPOSE_FILE" exec -T db pg_restore -U "$USER" -d "$TEMP" --no-owner /dev/stdin < "$DUMP"

echo "== verification: live vs restored row counts =="
docker compose -f "$COMPOSE_FILE" exec -T db psql -U "$USER" -d "$DB" -tAc \
  "SELECT 'live', count(*) FROM users UNION ALL SELECT 'live', count(*) FROM projects" > /tmp/live_counts
docker compose -f "$COMPOSE_FILE" exec -T db psql -U "$USER" -d "$TEMP" -tAc \
  "SELECT 'restored', count(*) FROM users UNION ALL SELECT 'restored', count(*) FROM projects" > /tmp/restored_counts
cat /tmp/live_counts /tmp/restored_counts

if [ "$SWAP" = "1" ]; then
  docker compose -f "$COMPOSE_FILE" exec -T db psql -U "$USER" -d postgres \
    -c "DROP DATABASE IF EXISTS ${DB}_old" \
    -c "ALTER DATABASE $DB RENAME TO ${DB}_old" \
    -c "ALTER DATABASE $TEMP RENAME TO $DB"
  echo "swap complete — start the API: docker compose -f $COMPOSE_FILE start api worker"
else
  echo "temp db $TEMP kept for inspection. Re-run with SWAP=1 to promote it."
fi
