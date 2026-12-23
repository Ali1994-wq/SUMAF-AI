#!/data/data/com.termux/files/usr/bin/bash
BASE="/data/data/com.termux/files/home/SUMAF-AI"
if [ -f "$BASE/worker.pid" ]; then
  PID="$(cat "$BASE/worker.pid")"
  if kill -0 "$PID" 2>/dev/null; then kill "$PID"; echo "SUMAF worker stopped (PID $PID)"; else echo "SUMAF worker was not running"; fi
  rm -f "$BASE/worker.pid"
else
  echo "SUMAF worker PID file not found"
fi
