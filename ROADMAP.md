# Roadmap

This is an implementation plan, not a claim that the features already exist.

## Phase 0 — Repository foundation
- [x] Public repository and initial monorepo structure
- [x] Architecture and trust-boundary documentation
- [x] Initial TypeScript protocol types
- [x] JSON Schemas for task, event, approval, runtime lease, and runtime result
- [x] Automated schema validation tests
- [x] Initial CI workflow
- [x] Default-deny policy decision engine and unit tests

## Phase 1 — Control plane
- [x] Workspace creation and owner membership bootstrap
- [x] Supabase access-token validation
- [x] Workspace membership and capability checks
- [x] Atomic task persistence and idempotency conflict detection
- [x] Ordered task event persistence and SSE streaming
- [x] Digest-bound, expiring approval decisions
- [x] Audit records for workspace, task, and approval actions
- [ ] Workspace invitations and membership administration
- [ ] Automated integration tests against disposable PostgreSQL/Supabase
- [ ] Gateway deployment and operational monitoring

## Phase 2 — Web workspace and IDE
- [ ] Conversation and project explorer
- [ ] File tree, editor, diff review
- [ ] Git status, diff, branch, and commit operations

## Phase 3 — Agent orchestration
- [ ] Planner/executor separation
- [ ] Context assembly and repository indexing
- [ ] Tool registry with schema validation
- [ ] Multi-file patch proposal and approval workflow

## Phase 4 — Local Runtime Agent
- [ ] Device pairing and short-lived credentials
- [ ] Heartbeats and capability negotiation
- [ ] Project-scoped file operations
- [ ] Restricted command execution with audit

## Phase 5 — Secure sandbox
- [ ] Linux sandbox adapter (gVisor or Firecracker evaluation)
- [ ] CPU, memory, process, disk, and time quotas
- [ ] Network egress policy and secret isolation
- [ ] Disposable workspaces and artifact collection
- [ ] Adversarial isolation tests

## Phase 6 — Build, test, and deploy
- [ ] React/Vite and Next.js templates
- [ ] Reproducible build and test jobs
- [ ] Deployment adapters with explicit approval

## Phase 7 — Extensibility
- [ ] MCP client/server support
- [ ] Plugin capability manifest
- [ ] Team collaboration and scoped permissions

## Phase 8 — Release quality
- [ ] End-to-end tests
- [ ] Threat model review and independent security assessment
- [ ] Self-hosting guides and release automation
