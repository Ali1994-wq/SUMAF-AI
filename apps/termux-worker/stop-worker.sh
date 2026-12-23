#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PID_PATH="$SCRIPT_DIR/worker.pid"

if [ -f "$PID_PATH" ]; then
  PID="$(cat "$PID_PATH")"
  if [[ "$PID" =~ ^[0-9]+$ ]] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID"
    echo "SUMAF worker stopped (PID $PID)"
  else
    echo "SUMAF worker was not running"
  fi
  rm -f "$PID_PATH"
else
  echo "SUMAF worker PID file not found"
fi
