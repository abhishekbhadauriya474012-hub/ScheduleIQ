#!/usr/bin/env bash
# Phase 8: nightly logical backup. Cron example (host with docker):
#   15 3 * * * /opt/scheduleiq/ops/backup.sh /var/backups/scheduleiq
# Retention is the caller's concern (e.g. pair with `find $BACKUP_DIR -mtime +14 -delete`).
set -euo pipefail
BACKUP_DIR="${1:?usage: backup.sh <dir>}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
STAMP="$(date +%F_%H%M)"
TARGET="$BACKUP_DIR/backup_$STAMP.dump"

mkdir -p "$BACKUP_DIR"
docker compose -f "$COMPOSE_FILE" exec -T db pg_dump -U "${POSTGRES_USER:-scheduleiq}" -Fc "${POSTGRES_DB:-scheduleiq}" > "$TARGET"
# a backup that fails its own TOC listing is not a backup
docker compose -f "$COMPOSE_FILE" exec -T db pg_restore -l /dev/stdin < "$TARGET" > /dev/null
echo "backup OK: $TARGET"
