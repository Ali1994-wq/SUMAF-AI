#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

echo "Preparing the local SUMAF voice engine on Android..."
pkg update -y
pkg install -y proot-distro curl
if ! proot-distro login ubuntu -- true >/dev/null 2>&1; then
  proot-distro install ubuntu
fi

proot-distro login ubuntu -- bash -s <<'UBUNTU'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates git python3 python3-venv python3-pip ffmpeg libsndfile1 curl

WORKDIR=/root/SUMAF-AI
if [ -d "$WORKDIR/.git" ]; then
  git -C "$WORKDIR" pull --ff-only
else
  git clone --depth 1 https://github.com/Ali1994-wq/SUMAF-AI.git "$WORKDIR"
fi
cd "$WORKDIR/services/local-voice"

# Python 3.14 is too new for the pinned NumPy/PyTorch stack. Install an isolated
# Python 3.12 runtime without changing Ubuntu's system Python.
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="/root/.local/bin:$PATH"
uv python install 3.12
VENV=.venv-py312
uv venv --python 3.12 "$VENV"
uv pip install --python "$VENV/bin/python" --upgrade pip wheel
# PyTorch and Resemblyzer run inside Ubuntu userspace, not native Android Python.
uv pip install --python "$VENV/bin/python" torch==2.5.1
uv pip install --python "$VENV/bin/python" -r requirements.txt

if [ ! -f .env ]; then
  TOKEN="$("$VENV/bin/python" -c 'import secrets; print(secrets.token_urlsafe(48))')"
  KEY="$("$VENV/bin/python" -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())')"
  umask 077
  printf 'VOICE_SERVICE_TOKEN=%s\nVOICE_ENCRYPTION_KEY=%s\nVOICE_DB_PATH=/root/SUMAF-AI/services/local-voice/data/voice.sqlite3\nVOICE_CORS_ORIGINS=https://sumaf-ai.vercel.app\nVOICE_SIMILARITY_THRESHOLD=0.76\n' "$TOKEN" "$KEY" > .env
fi

mkdir -p data
if [ -f .voice.pid ]; then
  OLD_PID="$(cat .voice.pid)"
  if [[ "$OLD_PID" =~ ^[0-9]+$ ]] && kill -0 "$OLD_PID" 2>/dev/null; then
    kill "$OLD_PID" || true
    sleep 1
  fi
fi
set -a
. ./.env
set +a
nohup "$VENV/bin/uvicorn" app:app --host 127.0.0.1 --port 8788 > voice-engine.log 2>&1 &
echo $! > .voice.pid
sleep 3
curl --fail --silent http://127.0.0.1:8788/health
echo
echo "VOICE_SERVICE_TOKEN (copy into SUMAF AI voice settings; do not share it):"
printf '%s\n' "$VOICE_SERVICE_TOKEN"
echo "Local engine URL: http://127.0.0.1:8788"
UBUNTU

echo "Engine setup finished. Keep Termux available and disable battery optimization for Termux."
