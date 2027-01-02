#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENGINE_DIR="$SCRIPT_DIR/local-image-engine"; PID_FILE="$ENGINE_DIR/server.pid"; SERVER="$SCRIPT_DIR/local-image-engine.py"
if [ ! -f "$PID_FILE" ]; then echo "Local image engine is not running."; exit 0; fi
pid="$(cat "$PID_FILE" 2>/dev/null || true)"
if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null && tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -Fq "$SERVER"; then kill "$pid"; echo "Local image engine stopped (PID $pid)"; else echo "PID is not owned by the SUMAF local image engine; no process was stopped."; fi
rm -f "$PID_FILE"