#!/usr/bin/env bash
# Single-server 480 GB storage health & backup check (run via cron every 15 mins)
# Example crontab:
#   */15 * * * * /var/www/wellness-buddy/backend/deploy/storage-ops-check.sh >> /var/log/storage-ops.log 2>&1

set -euo pipefail

STORAGE_DIR="${STORAGE_DIR:-/var/data/wellness-storage}"
WARN_PCT="${WARN_PCT:-70}"
CRIT_PCT="${CRIT_PCT:-85}"

if [ ! -d "$STORAGE_DIR" ]; then
  echo "[ERROR] Storage directory missing: $STORAGE_DIR" >&2
  exit 1
fi

DISK_PCT=$(df -P "$STORAGE_DIR" | awk 'NR==2 { gsub("%", "", $5); print $5 }')
INODE_PCT=$(df -Pi "$STORAGE_DIR" | awk 'NR==2 { gsub("%", "", $5); print $5 }')

echo "$(date -u +"%Y-%m-%dT%H:%M:%SZ") disk=${DISK_PCT}% inodes=${INODE_PCT}% path=${STORAGE_DIR}"

if [ "$DISK_PCT" -ge "$CRIT_PCT" ] || [ "$INODE_PCT" -ge "$CRIT_PCT" ]; then
  echo "[CRITICAL] Storage above ${CRIT_PCT}% (disk=${DISK_PCT}%, inodes=${INODE_PCT}%)" >&2
  exit 2
elif [ "$DISK_PCT" -ge "$WARN_PCT" ] || [ "$INODE_PCT" -ge "$WARN_PCT" ]; then
  echo "[WARNING] Storage above ${WARN_PCT}% (disk=${DISK_PCT}%, inodes=${INODE_PCT}%)" >&2
fi

# Clean abandoned upload temp files older than 2 hours
TMP_DIR="${STORAGE_DIR}/tmp"
if [ -d "$TMP_DIR" ]; then
  find "$TMP_DIR" -type f -mmin +120 -delete || true
fi
