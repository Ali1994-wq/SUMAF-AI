#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
umask 077
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENGINE_DIR="$SCRIPT_DIR/local-image-engine"; SOURCE_DIR="$ENGINE_DIR/stable-diffusion.cpp"; MODEL_DIR="$ENGINE_DIR/models"
MODEL="$MODEL_DIR/sd_turbo_q4_0.gguf"
MODEL_URL="https://huggingface.co/samoudi/sd-turbo-gguf/resolve/main/sd_turbo_q4_0.gguf"
MODEL_SHA256="d069ef2b2d3d5c2465662d706c242a1016db56163c109bd7e3008a94cdd00359"
SDCPP_TAG="master-1355-0f73299"
MODE="${1:---all}"
case "$MODE" in --build-only|--download-model|--all|--build-from-source) ;; *) echo "Use --build-only, --download-model, --all or --build-from-source"; exit 2;; esac
mkdir -p "$ENGINE_DIR" "$MODEL_DIR" "$ENGINE_DIR/output"
if [ "$MODE" != "--download-model" ]; then
  BIN="$ENGINE_DIR/bin/sd-cli"
  RELEASE_TAG="sumaf-local-image-engine-android-v1"
  DOWNLOADED=false
  if [ "$MODE" != "--build-from-source" ]; then
    command -v gh >/dev/null 2>&1 || { echo "GitHub CLI (gh) is required to download the prebuilt Android engine."; exit 1; }
    command -v unzip >/dev/null 2>&1 || pkg install -y unzip
    gh auth status --hostname github.com >/dev/null 2>&1 || { echo "Authenticate GitHub CLI first with: gh auth login"; exit 1; }
    gh release view "$RELEASE_TAG" --repo Ali1994-wq/SUMAF-AI >/dev/null 2>&1 || { echo "The Android binary release is not published yet. Wait for the SUMAF main build, or explicitly use --build-from-source."; exit 1; }
    mkdir -p "$ENGINE_DIR/bin"
    gh release download "$RELEASE_TAG" --repo Ali1994-wq/SUMAF-AI --pattern sd-cli-android-arm64.zip --dir "$ENGINE_DIR" --clobber
    unzip -o "$ENGINE_DIR/sd-cli-android-arm64.zip" -d "$ENGINE_DIR/bin" >/dev/null
    chmod 700 "$BIN"
    DOWNLOADED=true
    echo "Downloaded the verified Android ARM64 sd-cli release."
  fi
  if [ "$DOWNLOADED" != true ]; then
    echo "Building the CPU engine from source on this phone. This can take a long time."
    missing=()
    for command in git cmake clang ninja make pkg-config curl sha256sum unzip; do
      command -v "$command" >/dev/null 2>&1 || missing+=("$command")
    done
    if ((${#missing[@]})); then
      packages=()
      for command in "${missing[@]}"; do case "$command" in sha256sum) packages+=(coreutils);; *) packages+=("$command");; esac; done
      pkg install -y "${packages[@]}"
    fi
    if [ ! -d "$SOURCE_DIR/.git" ]; then
      git clone --branch "$SDCPP_TAG" --depth 1 https://github.com/leejet/stable-diffusion.cpp.git "$SOURCE_DIR"
    else
      git -C "$SOURCE_DIR" checkout "$SDCPP_TAG"
    fi
    git -C "$SOURCE_DIR" submodule update --init --depth 1 ggml
    cmake -S "$SOURCE_DIR" -B "$SOURCE_DIR/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DSD_OPENSSL=OFF -DSD_VULKAN=OFF -DSD_OPENCL=OFF -DSD_WEBP=OFF -DSD_WEBM=OFF -DSD_OPUS=OFF -DSD_SERVER_BUILD_FRONTEND=OFF -DGGML_NATIVE=ON -DGGML_OPENMP=ON -DCMAKE_C_FLAGS_RELEASE="-O2 -DNDEBUG" -DCMAKE_CXX_FLAGS_RELEASE="-O2 -DNDEBUG"
    cmake --build "$SOURCE_DIR/build" --target sd-cli --config Release -j 2
    mkdir -p "$ENGINE_DIR/bin"
    cp "$SOURCE_DIR/build/bin/sd-cli" "$BIN"
    chmod 700 "$BIN"
  fi
  test -x "$BIN"
  "$BIN" --version
fi
if [ "$MODE" != "--build-only" ] && [ "$MODE" != "--build-from-source" ]; then
  if [ ! -s "$MODEL" ]; then echo "Downloading SD-Turbo Q4 model (1,847,909,248 bytes, about 1.85 GB)."; curl -fL --retry 5 --retry-delay 3 -C - "$MODEL_URL" -o "$MODEL"; fi
  ACTUAL="$(sha256sum "$MODEL" | awk '{print $1}')"
  if [ "$ACTUAL" != "$MODEL_SHA256" ]; then echo "Model checksum mismatch. Expected $MODEL_SHA256, got $ACTUAL"; exit 1; fi
  echo "SD-Turbo model SHA-256 verified."
  printf '%s\n' "$ACTUAL" > "$MODEL_DIR/sd_turbo_q4_0.sha256"
  chmod 600 "$MODEL" "$MODEL_DIR/sd_turbo_q4_0.sha256"
  for metadata in LICENSE.md NOTICE.txt; do curl -fL --retry 3 "https://huggingface.co/samoudi/sd-turbo-gguf/resolve/main/$metadata" -o "$MODEL_DIR/$metadata"; done
fi
TOKEN="$ENGINE_DIR/local-image-token"
if [ ! -s "$TOKEN" ]; then python - <<'PY' > "$TOKEN"
import secrets
print(secrets.token_urlsafe(36))
PY
chmod 600 "$TOKEN"; fi
echo "Local image engine setup completed."
echo "Model: $MODEL"; echo "Bridge: http://127.0.0.1:8369"
echo "Pairing key (copy it into SUMAF Image Studio):"; cat "$TOKEN"
echo "Start it with: bash \"$SCRIPT_DIR/start-local-image-engine.sh\""