#!/data/data/com.termux/files/usr/bin/bash
BASE="/data/data/com.termux/files/home/SUMAF-AI"
if [ -f "$BASE/worker.pid" ] && kill -0 "$(cat "$BASE/worker.pid")" 2>/dev/null; then
  echo "RUNNING PID $(cat "$BASE/worker.pid")"
else
  echo "NOT RUNNING"
fi
tail -n 12 "$BASE/worker.log" 2>/dev/null || true
