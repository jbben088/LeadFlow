#!/bin/bash
# LeadFlow Backup Script
# Daily: backs up leadflow.db (keeps 14 days)
# Weekly (Sundays): backs up entire /opt/leadflow directory (keeps 8 weeks)

DAILY_DIR="/opt/leadflow/backups/daily"
WEEKLY_DIR="/opt/leadflow/backups/weekly"
DATE=$(date +%Y%m%d)
DAY=$(date +%u)  # 1=Monday, 7=Sunday

mkdir -p "$DAILY_DIR" "$WEEKLY_DIR"

# Daily database backup
cp /opt/leadflow/leadflow.db "$DAILY_DIR/leadflow-$DATE.db"
echo "[$(date)] Daily backup created: leadflow-$DATE.db"

# Prune old daily backups (keep 14 days)
find "$DAILY_DIR" -name "*.db" -mtime +14 -delete

# Weekly full backup on Sundays
if [ "$DAY" = "7" ]; then
  tar -czf "$WEEKLY_DIR/leadflow-full-$DATE.tar.gz" \
    --exclude="/opt/leadflow/backups" \
    --exclude="/opt/leadflow/node_modules" \
    /opt/leadflow/
  echo "[$(date)] Weekly full backup created: leadflow-full-$DATE.tar.gz"
  # Prune old weekly backups (keep 8 weeks)
  find "$WEEKLY_DIR" -name "*.tar.gz" -mtime +56 -delete
fi
