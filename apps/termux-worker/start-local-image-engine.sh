#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
umask 077
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENGINE_DIR="$SCRIPT_DIR/local-image-engine"; PID_FILE="$ENGINE_DIR/server.pid"; LOG_FILE="$ENGINE_DIR/server.log"; SERVER="$SCRIPT_DIR/local-image-engine.py"
mkdir -p "$ENGINE_DIR/output"
if [ ! -s "$ENGINE_DIR/local-image-token" ]; then echo "Local image engine is not installed. Run: bash install-local-image-engine.sh --all"; exit 1; fi
if [ -f "$PID_FILE" ]; then
  old="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ "$old" =~ ^[0-9]+$ ]] && kill -0 "$old" 2>/dev/null && tr '\0' ' ' < "/proc/$old/cmdline" 2>/dev/null | grep -Fq "$SERVER"; then echo "SUMAF local image engine already running (PID $old)"; exit 0; fi
  rm -f "$PID_FILE"
fi
nohup python -u "$SERVER" >> "$LOG_FILE" 2>&1 < /dev/null &
pid=$!; echo "$pid" > "$PID_FILE"; chmod 600 "$PID_FILE" "$LOG_FILE" 2>/dev/null || true; sleep 1
if ! kill -0 "$pid" 2>/dev/null; then rm -f "$PID_FILE"; echo "Local image engine failed to start. Check $LOG_FILE"; exit 1; fi
echo "SUMAF local image engine started (PID $pid)"; echo "Local pairing key:"; cat "$ENGINE_DIR/local-image-token"