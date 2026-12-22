# System Architecture

## Logical planes
1. **Experience plane** — web/desktop UI: chat, project explorer, editor, terminal presentation, approvals, and task timeline.
2. **Control plane** — identity, workspace authorization, task orchestration, policy decisions, model routing, audit, and artifact metadata.
3. **Agent plane** — planner and executor. The planner proposes a sequence; the executor invokes only registered tools.
4. **Runtime plane** — Local Runtime Agent connects an explicitly paired device and receives scoped work.
5. **Isolation plane** — disposable sandbox runs untrusted project code with resource and network limits.
6. **Artifact plane** — Git repositories, build outputs, test reports, logs, and generated artifacts.

## Deployment independence
The web UI, control plane, and runtime are independently deployable. A local device is an optional execution node, not the authoritative database or public website host. Self-hosters may replace adapters without changing the protocol.

## Task lifecycle
`created → queued → claimed → running → awaiting_approval → completed | failed | cancelled`

Not every task visits every state. State transitions are validated by the control plane. A client must not mark a task completed merely because it submitted a command.

## Runtime trust
A paired local agent is a bridge to a machine, not automatically a secure sandbox. Until a hardened sandbox adapter is available, supported operations must remain limited to explicitly approved, low-risk actions.
