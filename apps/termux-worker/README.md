# SUMAF AI Termux Worker

This worker runs on Android inside Termux and polls the SUMAF AI gateway over outbound HTTPS.

## Project execution contract

- Every local project task carries a server-validated `project_id`; the model never supplies an absolute filesystem root.
- The worker materializes the project file snapshot into its fixed local directory: `workspaces/<project_id>/`.
- Project file operations use relative paths only. Reads, lists and writes use the scoped project workspace; delete and move remain approval-gated.
- User-requested project commands run directly under the authenticated Termux app user without an additional SUMAF approval prompt. Android/Termux permissions remain the execution boundary. Commands use argv arrays, bounded output and timeouts.
- The automatic build pipeline runs dependency installation and the project's real build command, streams stdout/stderr into `sumaf_ai.build_events`, then starts the development server and returns its live preview URL.
- Changed files are returned with the completion payload and persisted to `sumaf_ai.project_files`; the database trigger refreshes the project file index.
- The worker accepts the approval flag only from the Gateway claim response, which derives it from the database approval record. It ignores any approval value inside task input.

## Protected paths and limits

The executor rejects traversal, symlink escapes, credential/config paths, `.env` files, private-key formats and dependency/cache directories. Project snapshots and returned changes are bounded to 200 files and 5 MiB total; individual files are limited to 1 MiB. Task leases expire and are validated again when results are submitted.

## Security boundary

This is a Termux execution adapter, **not a sandbox**. Approved shell commands run with the permissions of the Termux app user, use the normal Termux HOME and can access files available to that user, including shared storage when Android permissions allow it. The working directory starts in the project workspace, but shell commands can leave it. Every execution requires an explicit server-side approval. Do not approve untrusted commands. No Linux VM or separate sandbox is used.

## Live development preview

The Live Build Studio starts the development server on port 4173 after a successful build and exposes it through the worker's SSH reverse tunnel when available. The resulting preview URL is temporary and accessible to anyone who has the link; it stops working when the tunnel process stops. Use it only for development previews, never production secrets or private admin interfaces.

## Local setup

Keep a non-empty `worker.token` in this directory, outside source control, with permissions 0600. The worker uses the configured project gateway URL and a scoped opaque token. The database stores only the token hash.

From the repository root:

```bash
cd apps/termux-worker
python -m py_compile worker.py
python -m unittest discover -s . -p 'test_*.py'
bash start-worker.sh
bash worker-status.sh
bash stop-worker.sh
```

The scripts resolve paths relative to their own location. Start validates Python and the token, sets a restrictive umask, and verifies that a stored PID belongs to this worker before treating it as running. Stop also checks process ownership and never signals an unrelated process if a PID has been reused.

The worker is intended to remain running in Termux. Android battery management may suspend it; disable battery optimization for Termux if continuous polling is required.


## SUMAF local image generation (no per-image provider charge)

SUMAF Image Studio can use a loopback-only Termux image engine. It runs `stable-diffusion.cpp` on the Android device with the SD-Turbo Q4_0 model. The model is downloaded once (about 1.85 GB); after that, inference runs offline and does not send prompts or images to OpenRouter.

Install from this repository checkout in Termux:

```bash
cd ~/SUMAF-AI/feature-audit-20270102/apps/termux-worker
bash install-local-image-engine.sh --all
bash start-local-image-engine.sh
```

The installer first downloads the prebuilt Android ARM64 CPU binary from the private SUMAF GitHub release (when your Termux `gh` session is authenticated). If that release is unavailable, the installer stops safely; local source compilation is available only through the explicit `--build-from-source` option. It then downloads the SD-Turbo Q4_0 model, verifies the exact file size and SHA-256, and saves the model license and notice before use. It prints a random local pairing key. Paste that key into SUMAF Image Studio and use **فحص المحرك**. The service listens only on `127.0.0.1:8369`, validates the browser origin, and requires the pairing key for generation. The key is stored in the browser's local storage on this device only.

The first model download needs a connection and exactly 1,847,909,248 bytes (about 1.85 GB) of storage. Generation is local but can be slow and warm the phone. The service adapts resolution to available RAM; 256, 384, and 512 square outputs are supported, with four SD-Turbo steps. On the Honor NLA-LX2P (about 4 GB physical RAM), use 256 or 384 first and close memory-heavy apps. Do not expect desktop-class speed or SDXL-level detail from this mobile CPU.

Model source: `samoudi/sd-turbo-gguf` (SD-Turbo Q4_0), SHA-256 `d069ef2b2d3d5c2465662d706c242a1016db56163c109bd7e3008a94cdd00359`. The weights are subject to the Stability AI Community License and its acceptable-use terms; commercial use requires registration with Stability AI; the free community terms cover individuals and organizations below USD 1 million in annual revenue. Above that threshold, an Enterprise license is required. Review the model card and license before commercial use or distribution. The inference runtime is `leejet/stable-diffusion.cpp`, pinned to `master-1355-0f73299`.

To stop the local service, run `bash stop-local-image-engine.sh`. Generated files remain in `local-image-engine/output/`; they are not automatically deleted. Starting the SUMAF worker also starts the image service when the binary and model are installed.