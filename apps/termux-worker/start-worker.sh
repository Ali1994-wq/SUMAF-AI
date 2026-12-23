#!/data/data/com.termux/files/usr/bin/bash
set -e
BASE="/data/data/com.termux/files/home/SUMAF-AI"
cd "$BASE"
chmod 600 worker.token
if [ -f "$BASE/worker.pid" ]; then
  PID="$(cat "$BASE/worker.pid")"
  if kill -0 "$PID" 2>/dev/null; then
    echo "SUMAF worker already running (PID $PID)"
    exit 0
  fi
  rm -f "$BASE/worker.pid"
fi
nohup python -u "$BASE/worker.py" >> "$BASE/worker.log" 2>&1 < /dev/null &
echo $! > "$BASE/worker.pid"
chmod 600 "$BASE/worker.pid"
echo "SUMAF worker started: $(cat "$BASE/worker.pid")"
