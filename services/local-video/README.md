# SUMAF AI Local Video Engine

This service runs the video pipeline on a machine you control. It does not call Runway, OpenRouter, or any hosted video-generation API and does not require provider credits.

## Local components

- Ollama: local scenario and shot-list generation.
- ComfyUI: local video diffusion workflow execution.
- FFmpeg: scene concatenation and audio muxing.
- Piper: local dialogue speech synthesis.\n- AudioCraft MusicGen: local instrumental soundtrack generation.

A ComfyUI API workflow template must be supplied at `workflow.template.json`. The template is a ComfyUI API-format JSON graph and may contain these literal placeholders:

- `{{PROMPT}}`, `{{NEGATIVE_PROMPT}}`, `{{SEED}}`
- `{{REFERENCE_IMAGE}}` (ComfyUI input image name from the previous scene's final frame)
- `{{WIDTH}}`, `{{HEIGHT}}`, `{{DURATION}}`, `{{OUTPUT_PREFIX}}`

The selected workflow must accept a reference image input to preserve visual continuity and produce a video output node. ComfyUI custom node packs and model weights are installed locally by the operator. This repository does not bundle model weights.

## Setup

1. Install Python 3.11+, FFmpeg, Ollama, ComfyUI, Piper, PyTorch and AudioCraft (MusicGen).
2. Pull a local instruction model, e.g. `ollama pull qwen2.5:7b`.
3. Install a ComfyUI video workflow and its required models. Export its API-format JSON graph as `workflow.template.json` in this directory and replace node inputs with the placeholders above.
4. Copy `.env.example` values into your shell environment, then run `python server.py`.
5. Check `GET /health`. The service reports each missing local dependency. It only reports ready when Ollama, ComfyUI, FFmpeg, Piper, MusicGen and the workflow template are available.

## API

- `GET /health`
- `POST /api/generate` with `{prompt,width,height,quality,style,seed}`
- `GET /api/jobs/{job_id}`
- `POST /api/scenes/{scene_id}/regenerate` with optional `{prompt}`

Each job stores its scenario and scene state in local SQLite. Re-generating one scene reuses the saved scenario and prior successful scene files. The final render is `data/{job_id}/final.mp4`.

## Important implementation boundary

The orchestration, scene persistence, local model calls, reference-frame handoff, Piper dialogue track, and FFmpeg assembly are implemented here. Actual video synthesis depends on a compatible local ComfyUI workflow and downloaded model weights. Instrumental music is generated locally by AudioCraft MusicGen and mixed with the Piper dialogue track. The model weights are downloaded locally on first use; no hosted inference is called. No cloud fallback exists.

For the first run, test with a short prompt and low resolution. Long-form 15-minute output is a sequence of many locally generated scenes and can require substantial GPU VRAM, disk space, and hours of processing. The Lenovo G550 configuration previously described (4 GB RAM and no upgrade path) is not a viable host for modern video diffusion models. A separate GPU-equipped Linux/Windows machine is required for practical local generation.

## Network and security

The service binds to loopback by default. If exposing it on a LAN, set a long random `SUMAF_LOCAL_VIDEO_KEY`, restrict the firewall, and set `SUMAF_VIDEO_ORIGIN` to the exact SUMAF web origin. Do not expose ComfyUI or Ollama directly to the internet. A hosted HTTPS SUMAF page may be prevented by browser mixed-content/private-network restrictions from calling an HTTP LAN endpoint; self-host SUMAF alongside this service or configure trusted HTTPS for the local service.
