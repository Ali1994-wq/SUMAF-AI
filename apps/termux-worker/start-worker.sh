#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TOKEN_PATH="$SCRIPT_DIR/worker.token"
PID_PATH="$SCRIPT_DIR/worker.pid"
LOG_PATH="$SCRIPT_DIR/worker.log"
WORKER_PATH="$SCRIPT_DIR/worker.py"

if ! command -v python >/dev/null 2>&1; then
  echo "Python is not installed in Termux. Run: pkg install python"
  exit 1
fi
if [ ! -f "$WORKER_PATH" ] || [ ! -s "$TOKEN_PATH" ]; then
  echo "worker.py or non-empty worker.token is missing in $SCRIPT_DIR"
  exit 1
fi
chmod 600 "$TOKEN_PATH"

is_our_worker() {
  local pid="$1" cmdline
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  [ -r "/proc/$pid/cmdline" ] || return 1
  cmdline="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  [[ "$cmdline" == *"$WORKER_PATH"* ]]
}

if [ -f "$PID_PATH" ]; then
  PID="$(cat "$PID_PATH")"
  if is_our_worker "$PID"; then
    echo "SUMAF worker already running (PID $PID)"
    exit 0
  fi
  rm -f "$PID_PATH"
fi

nohup python -u "$WORKER_PATH" >> "$LOG_PATH" 2>&1 < /dev/null &
PID=$!
echo "$PID" > "$PID_PATH"
chmod 600 "$PID_PATH" "$LOG_PATH" 2>/dev/null || true
sleep 1
if ! is_our_worker "$PID"; then
  rm -f "$PID_PATH"
  echo "SUMAF worker failed to start. Check $LOG_PATH"
  exit 1
fi
echo "SUMAF worker started: $PID"
