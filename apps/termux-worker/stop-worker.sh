#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
IMAGE_STOP="$SCRIPT_DIR/stop-local-image-engine.sh"
if [ -f "$IMAGE_STOP" ]; then bash "$IMAGE_STOP" || true; fi
PID_PATH="$SCRIPT_DIR/worker.pid"
WORKER_PATH="$SCRIPT_DIR/worker.py"

is_our_worker() {
  local pid="$1" cmdline
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  [ -r "/proc/$pid/cmdline" ] || return 1
  cmdline="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  [[ "$cmdline" == *"$WORKER_PATH"* ]]
}

if [ ! -f "$PID_PATH" ]; then
  echo "SUMAF worker PID file not found"
  exit 0
fi

PID="$(cat "$PID_PATH")"
if is_our_worker "$PID"; then
  kill "$PID"
  for _ in 1 2 3 4 5; do
    kill -0 "$PID" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$PID" 2>/dev/null; then
    echo "Worker did not stop within 5 seconds; refusing to force-kill it."
    exit 1
  fi
  echo "SUMAF worker stopped (PID $PID)"
else
  echo "PID file does not identify a running SUMAF worker; no process was signalled."
fi
rm -f "$PID_PATH"