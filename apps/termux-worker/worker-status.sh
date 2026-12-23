#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PID_PATH="$SCRIPT_DIR/worker.pid"
LOG_PATH="$SCRIPT_DIR/worker.log"

if [ -f "$PID_PATH" ] && [[ "$(cat "$PID_PATH")" =~ ^[0-9]+$ ]] && kill -0 "$(cat "$PID_PATH")" 2>/dev/null; then
  echo "RUNNING PID $(cat "$PID_PATH")"
else
  echo "NOT RUNNING"
fi

tail -n 12 "$LOG_PATH" 2>/dev/null || true
