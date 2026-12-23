#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PID_PATH="$SCRIPT_DIR/worker.pid"
LOG_PATH="$SCRIPT_DIR/worker.log"
WORKER_PATH="$SCRIPT_DIR/worker.py"

if [ -f "$PID_PATH" ]; then
  PID="$(cat "$PID_PATH")"
  if [[ "$PID" =~ ^[0-9]+$ ]] && kill -0 "$PID" 2>/dev/null && [ -r "/proc/$PID/cmdline" ]; then
    CMDLINE="$(tr '\0' ' ' < "/proc/$PID/cmdline" 2>/dev/null || true)"
    if [[ "$CMDLINE" == *"$WORKER_PATH"* ]]; then
      echo "RUNNING PID $PID"
    else
      echo "STALE PID FILE (PID belongs to another process)"
    fi
  else
    echo "NOT RUNNING"
  fi
else
  echo "NOT RUNNING"
fi

tail -n 12 "$LOG_PATH" 2>/dev/null || true
