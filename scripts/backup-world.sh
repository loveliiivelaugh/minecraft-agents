#!/bin/zsh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$ROOT_DIR/server/run"
BACKUP_DIR="$ROOT_DIR/server/backups"
STAMP="$(date +%Y%m%d-%H%M%S)"

if [ ! -d "$RUN_DIR/world" ]; then
  echo "No world directory found at $RUN_DIR/world"
  exit 1
fi

mkdir -p "$BACKUP_DIR"

tar -czf "$BACKUP_DIR/world-$STAMP.tgz" -C "$RUN_DIR" world world_nether world_the_end 2>/dev/null || \
tar -czf "$BACKUP_DIR/world-$STAMP.tgz" -C "$RUN_DIR" world

echo "Created backup: $BACKUP_DIR/world-$STAMP.tgz"
