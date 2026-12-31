# SUMAF AI

Open-source, self-hostable AI engineering workspace for understanding, planning, editing, testing, building, and shipping software.

> Current status: protocol contracts, JSON Schema validation, a default-deny policy package, authenticated Gateway APIs, an approval-gated Agent Planner, read-only GitHub Project Intelligence, a React/Monaco Code Workspace, an approval queue, strict in-memory patch preparation, and fail-closed isolated-runtime admission policy, Ed25519 runtime-attestation / execution-lease primitives, and a fail-closed E2B Embed provider adapter contract are implemented. Approved diffs are checked against the latest bounded public-repository snapshot and produce source/result digests. The E2B adapter requires verified attestations, a persistent atomic lease-consumption service, and a hardened private Embed host. No live sandbox host or dispatcher is active; terminal execution remains disabled.

## Principles
- Self-hostable; no dependency on the maintainer's personal credentials or infrastructure.
- Separate web experience, control plane, agent orchestration, local runtime, and sandbox.
- Enforce authorization and policy outside the model and browser.
- Require explicit approval for elevated writes, network access, secrets, and deployments.
- Use versioned, language-neutral component contracts.
- Trace tasks, approvals, tool calls, executions, and artifacts.

## Monorepo layout
- `apps/web` — user-facing workspace.
- `apps/desktop` — future desktop bridge.
- `packages/protocol` — TypeScript types and JSON Schemas.
- `packages/policy` — default-deny policy decisions, capability checks, path/network scope checks, and approval gates.
- `services/gateway` — authenticated Supabase-backed control plane API and PostgreSQL migration.
- `packages/sdk` — typed client SDK (planned).
- `services/agent` — planner and tool orchestration (planned).
- `services/runtime-agent` — local machine connector (planned).
- `services/sandbox` — Ed25519 trust primitives and fail-closed E2B Embed Firecracker provider adapter; production host and dispatcher are not active.

## Gateway local setup

1. Apply `services/gateway/migrations/001_control_plane.sql` and `002_project_git_sources.sql` to a dedicated Supabase project/database.
2. Copy `services/gateway/.env.example` to `.env` and set the Supabase URL, public anon key, and server-only service-role key.
3. Keep `SUPABASE_SERVICE_ROLE_KEY` exclusively in the Gateway server environment. Never expose it to a browser or commit it.
4. Install and start:

```bash
corepack enable
pnpm install
pnpm --filter @sumaf-ai/gateway test
pnpm --filter @sumaf-ai/gateway start
```

The Gateway validates Supabase access tokens with Auth, checks workspace membership and explicit capability grants, persists task creation atomically, and streams ordered events. It can connect public GitHub repositories in read-only mode, generate bounded project intelligence, list digest-bound approvals, and prepare approved unified diffs in memory against a fresh repository snapshot. Patch preparation rejects unsafe paths, unsupported file operations, oversized content, and context drift. The GitHub adapter rejects private repositories until a per-user or GitHub App installation-token flow is implemented. It uses a service-role database client only on the server and performs membership checks before privileged queries.

## Validation

```bash
pnpm --filter @sumaf-ai/protocol typecheck
pnpm --filter @sumaf-ai/protocol test
pnpm --filter @sumaf-ai/policy test
pnpm --filter @sumaf-ai/gateway test
pnpm --filter @sumaf-ai/web build
pnpm --filter @sumaf-ai/web test
```

## Execution boundary

**Accepting a task is not executing it.** The current Gateway can queue read-scoped tasks or hold elevated tasks for approval. Approval changes task state to queued but does not dispatch work. No shell, arbitrary code, or deployment is run by this service. The isolated-runtime admission package and E2B Embed adapter define fail-closed requirements. The adapter verifies signed attestations and leases, requires atomic one-time lease consumption, accepts only fixed Python/Node entrypoints, bounds files/output, and destroys sandboxes after execution. It is not connected to a live Embed host or Gateway dispatcher. E2B Embed requires a dedicated Linux host with KVM/TUN; Android/Termux and PRoot are not supported sandbox hosts. See [E2B Embed integration design](docs/architecture/e2b-embed-provider.md).

The policy package returns authorization decisions; it does not enforce OS-level boundaries. A trusted runtime must independently enforce decisions, resolve filesystem symlinks, and verify sandbox claims. Untrusted project code must run only in a disposable, resource-limited isolation environment with no ambient credentials. See [SECURITY.md](SECURITY.md).

## Architecture
- [Overview](docs/architecture/overview.md)
- [Contracts](docs/architecture/contracts.md)
- [Security boundaries](docs/architecture/security-boundaries.md)
- [Project intelligence and Git integration](docs/architecture/project-intelligence.md)
- [Approval-gated patch preparation](docs/architecture/approval-gated-patch-preparation.md)
- [Isolated runtime admission](docs/architecture/isolated-runtime-admission.md)
- [E2B Embed provider integration](docs/architecture/e2b-embed-provider.md)
- [Roadmap](ROADMAP.md)
- [Contribution guide](CONTRIBUTING.md)

## License
Apache-2.0. See [LICENSE](LICENSE).

## Media, games and MEGA storage

- Local Video Studio: local Ollama scenario planning, ComfyUI video workflow execution, reference-frame handoff between scenes, Piper dialogue synthesis, AudioCraft MusicGen soundtrack generation, FFmpeg assembly, and per-scene regeneration. It does not call hosted video providers or consume API credits. A compatible local GPU host, downloaded model weights, and ComfyUI API workflow templates are required. See `services/local-video/README.md`.
- Project templates: React web app, large feature-oriented app, Canvas 2D game, Three.js 3D game, Godot 2D game, and Flutter mobile app.
- Chat-driven project generation: validates and saves up to 12 files per generation. Large projects are expanded feature-by-feature.
- MEGA: secure MEGAcmd adapter with workspace path boundaries. MEGA login is performed outside SUMAF AI; the password and session token are never sent to the model or stored in the SUMAF database. A trusted host with MEGAcmd must be connected before the storage status can become active.

See [project builder](docs/architecture/project-builder.md) and [media and MEGA storage](docs/architecture/media-video-and-mega-storage.md).

