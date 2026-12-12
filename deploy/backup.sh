#!/usr/bin/env bash
# Daily database backup. Keeps the last 14 days in ~/backups.
# Install (once):  chmod +x deploy/backup.sh
#                  (crontab -l 2>/dev/null; echo "30 2 * * * $HOME/orbit-arena-tickets/deploy/backup.sh") | crontab -
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p "$HOME/backups"
chmod 700 "$HOME/backups"
docker compose exec -T db pg_dump -U tickets tickets | gzip > "$HOME/backups/tickets-$(date +%F).sql.gz"
find "$HOME/backups" -name 'tickets-*.sql.gz' -mtime +14 -delete
