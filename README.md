# SUMAF AI

Open-source, self-hostable AI engineering workspace for understanding, planning, editing, testing, building, and shipping software.

> Status: architecture bootstrap. This repository does not yet claim production-ready sandboxing or arbitrary-code execution.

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
- `packages/protocol` — versioned API and event contracts.
- `packages/policy` — shared policy vocabulary.
- `packages/sdk` — typed client SDK (planned).
- `services/gateway` — authenticated control plane (planned).
- `services/agent` — planner and tool orchestration (planned).
- `services/runtime-agent` — local machine connector (planned).
- `services/sandbox` — isolated execution adapter (planned).
- `docs/architecture` — architecture and trust boundaries.

## Security
A local terminal agent is not a sandbox. Untrusted project code must run only in a disposable, resource-limited isolation environment with no ambient credentials. See [SECURITY.md](SECURITY.md).

## Architecture
- [Overview](docs/architecture/overview.md)
- [Contracts](docs/architecture/contracts.md)
- [Security boundaries](docs/architecture/security-boundaries.md)
- [Roadmap](ROADMAP.md)

## License
Apache-2.0. See [LICENSE](LICENSE).
