# SUMAF AI Adaptive Platform — Baseline Audit

**Audit date:** 2026-12-31  
**Repository:** `Ali1994-wq/SUMAF-AI`  
**Baseline branch:** `main`  
**Baseline commit:** `328478ca516d9792c197839c67276bda8787620b`  
**Working branch:** `dev/adaptive-platform-foundation`

## 1. Scope and safety boundary

This document records the starting architecture for the six-capability SUMAF AI platform. It is an audit artifact, not an authorization to deploy or alter production infrastructure.

- Production `main`, the production Vercel deployment, and the current Supabase project are not modified by this branch.
- No production database migration, secret rotation, deployment, deletion, or destructive operation is part of this phase.
- All implementation work must remain on this branch until review, CI, staging validation, and explicit approval to merge/deploy.
- Before any future destructive or schema-changing operation, create and verify a recoverable backup.

## 2. Verified repository baseline

The baseline README describes the project as a self-hostable AI engineering workspace and explicitly documents:
- protocol contracts and JSON Schema validation;
- default-deny policy and capability checks;
- authenticated Gateway APIs and an approval-gated planner;
- read-only GitHub Project Intelligence;
- React/Monaco Code Workspace and approval queue;
- in-memory patch preparation against a fresh bounded repository snapshot;
- fail-closed isolated-runtime admission policy and Ed25519 attestation / execution-lease primitives;
- an E2B Embed provider adapter contract.

The README also explicitly states that **no live sandbox host or dispatcher is active and terminal execution remains disabled**. The E2B adapter requires verified attestations, persistent atomic lease consumption, and a hardened private Embed host.

The architecture overview defines six logical planes:
1. Experience plane: web/desktop UI, chat, explorer, editor, terminal presentation, approvals, task timeline.
2. Control plane: identity, workspace authorization, orchestration, policy, model routing, audit, artifact metadata.
3. Agent plane: planner and executor using registered tools.
4. Runtime plane: explicitly paired local runtime agent.
5. Isolation plane: disposable sandbox for untrusted project code.
6. Artifact plane: repositories, build outputs, test reports, logs, generated artifacts.

The documented task lifecycle is:
`created → queued → claimed → running → awaiting_approval → completed | failed | cancelled`.

The architecture requires state transitions to be validated by the control plane; a client must not mark a task complete merely because it submitted a command.

## 3. Six-capability baseline

| Capability | Existing foundation | Verified limitation / gap | Target responsibility |
|---|---|---|---|
| Thinking & reasoning | Planner, protocol contracts, policy checks, tool orchestration foundations | Must verify which planner path is actually used by the production chat gateway; avoid competing planners | One authoritative orchestrator with plan, tool selection, result validation, bounded retries, and traceable completion |
| Chat | Existing React chat and Supabase gateway path; conversation persistence | Recent user-reported production failure means end-to-end reply delivery is not accepted as stable yet | Durable user/assistant message lifecycle, streaming, cancellation, recovery, context assembly, and user-visible task status |
| Research & analysis | Read-only GitHub Project Intelligence, repository snapshot/digest concepts, file/project foundations | No evidence yet of a complete general web/browser/document research pipeline wired end-to-end | Search, URL retrieval, document parsing, repository analysis, source provenance and cited outputs |
| Build & execution | Monaco workspace, approval queue, bounded diff preparation, local runtime and sandbox trust primitives | No live sandbox host/dispatcher; terminal execution explicitly disabled; local runtime pairing and trust must be verified | Scoped, approval-gated execution, isolated builds/tests, artifact capture, failure diagnosis, and controlled deploy adapters |
| Presentation | React workspace, editor, task timeline and artifact concepts | Must verify renderer coverage for rich artifacts and safe previews | Typed renderers for Markdown, tables, charts, code, files, images, and sandboxed app previews |
| Generation | Model gateway and code/project generation foundations | Image/document/media generation providers and artifact lifecycle not yet verified end-to-end | Provider adapters for image and document generation, code generation, artifact versioning and retrieval |

Status labels in this table are intentionally conservative. A component existing in the repository does not prove that it is enabled, connected to production, authorized, or working end-to-end.

## 4. Architecture decision to validate before implementation

The repository contains both:
- the existing web/Supabase Edge Function path, including `sumaf-ai-gateway` and its agent runtime; and
- the separately documented control-plane / planner / runtime / sandbox architecture under `services/` and `packages/`.

These must not become two competing orchestration systems. The next engineering task is a call-graph and data-contract audit to determine:
1. the actual production chat request path;
2. the single authoritative task/orchestration API;
3. the boundary between the Supabase Edge Function and the standalone Gateway;
4. the exact event/message persistence contract;
5. which tools are registered, callable, permission-checked, and available in production;
6. how runtime and sandbox workers claim, execute, report, and finalize tasks.

No migration or production cutover should be proposed until this mapping is complete.

## 5. Required safety and release controls

- Keep work on `dev/adaptive-platform-foundation`; do not commit implementation to `main`.
- Preserve the existing production chat path until a replacement passes parity and end-to-end tests.
- Use feature flags for new engines and adapters.
- Use versioned API and event schemas; reject unknown or invalid transitions.
- Keep secrets server-side; never expose service-role credentials to the browser.
- Require explicit approvals for repository writes, shell execution, network access, secret use, and deployments.
- Keep untrusted project execution isolated; do not treat a paired phone or laptop as a sandbox by default.
- Add regression tests for message delivery, tool invocation, cancellation, timeouts, partial failures, and duplicate submissions.
- Require CI and staging acceptance before merge; require explicit authorization before production deployment.
- Verify backup restoration before any destructive or schema-changing production operation.

## 6. Ordered implementation gates

### Gate 0 — Baseline and chat reliability
Map the production request path and establish reproducible authenticated end-to-end chat tests. Fix reply visibility, streaming completion, persistence ordering, timeouts, retries, and error reporting without a production migration unless a separately reviewed necessity is proven.

**Acceptance:** repeated real chat tests produce one visible assistant result per user request; tool-free and tool-using paths are covered; persistence failure does not hide a received reply; no duplicate assistant replies on retry.

### Gate 1 — One orchestrator and tool registry
Define one versioned task/tool contract, one orchestration owner, typed tool results, capability checks, approval gates, task traces, bounded retries, and explicit terminal states.

**Acceptance:** each tool call is traceable; unauthorized tools are denied; planner/executor failures return a final diagnostic; no UI-only fabricated progress.

### Gate 2 — Research and analysis
Add web search, URL fetch/read, document parsing, and repository analysis through registered adapters with provenance.

**Acceptance:** a research task returns source URLs and extracted evidence; inaccessible sources are reported accurately; no unsupported claim of having opened or analyzed a link.

### Gate 3 — Safe build and execution
Complete runtime pairing and sandbox dispatcher/host, lease consumption, resource limits, scoped filesystem/network policy, and artifact capture.

**Acceptance:** build/test runs execute in an isolated environment, produce logs and artifacts, and cannot affect production or host files outside the approved workspace.

### Gate 4 — Presentation and generation
Add typed artifact schemas and safe renderers/providers for charts, files, images, documents, and application previews.

**Acceptance:** generated artifacts can be opened, versioned, and retrieved; previews are sandboxed; provider failure does not break chat.

### Gate 5 — Continuous improvement
Add offline evaluations, regression datasets, quality metrics, failure clustering, and human-approved change proposals.

**Acceptance:** the system may recommend changes but cannot silently modify its own production code, prompts, policies, secrets, or database schema.

## 7. Immediate next audit actions

1. Trace the production chat frontend through `apps/web/src/App.tsx`, API client, Edge Function, provider adapter, tool loop, and message persistence.
2. Trace the standalone Gateway task/event APIs and compare their contracts with the Edge Function path.
3. Inventory tool registrations and actual tool adapters; distinguish implemented, tested, enabled, and production-connected.
4. Inspect current migrations and RLS policies read-only; do not apply migrations.
5. Produce a dependency map and a small, prioritized change plan before implementation.

## 8. Out of scope for this branch at this stage

- Production deployments or aliases.
- Applying migrations to the production Supabase project.
- Deleting, renaming, or replacing existing services.
- Enabling unrestricted terminal or network execution.
- Changing the current model provider or production secrets.
- Merging to `main` without review and explicit approval.
