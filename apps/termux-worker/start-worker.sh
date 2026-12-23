#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TOKEN_PATH="$SCRIPT_DIR/worker.token"
PID_PATH="$SCRIPT_DIR/worker.pid"
LOG_PATH="$SCRIPT_DIR/worker.log"

if [ ! -f "$TOKEN_PATH" ]; then
  echo "worker.token is missing in $SCRIPT_DIR"
  exit 1
fi
chmod 600 "$TOKEN_PATH"

if [ -f "$PID_PATH" ]; then
  PID="$(cat "$PID_PATH")"
  if [[ "$PID" =~ ^[0-9]+$ ]] && kill -0 "$PID" 2>/dev/null; then
    echo "SUMAF worker already running (PID $PID)"
    exit 0
  fi
  rm -f "$PID_PATH"
fi

nohup python -u "$SCRIPT_DIR/worker.py" >> "$LOG_PATH" 2>&1 < /dev/null &
echo $! > "$PID_PATH"
chmod 600 "$PID_PATH"
echo "SUMAF worker started: $(cat "$PID_PATH")"
