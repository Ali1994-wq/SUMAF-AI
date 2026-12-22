# Component Contracts

Contracts are language-neutral JSON objects. Initial TypeScript definitions live in `packages/protocol`. APIs are versioned under `/v1`; breaking changes require a new major schema version.

## Agent → Gateway
The agent submits a task request with an idempotency key and trace ID. It does not submit arbitrary shell commands as trusted instructions. The gateway authenticates the principal, checks workspace membership, validates schema, evaluates policy, and persists the task before acknowledging it.

Required fields: `protocolVersion`, `taskId`, `workspaceId`, `projectId`, `kind`, `input`, `requestedCapabilities`, `traceId`, `idempotencyKey`.

## Gateway → IDE
The IDE receives typed events: `task.created`, `task.progress`, `approval.required`, `patch.proposed`, `execution.output`, `artifact.created`, `task.completed`, `task.failed`. The IDE renders events but does not make authorization decisions.

## Agent → Tool Registry
Each tool has a stable name, semantic version, JSON input/output schemas, capability requirements, risk class, and timeout. Arguments are validated before dispatch. Tool output is untrusted data.

## Gateway → Local Runtime Agent
A runtime lease binds one device, workspace/project scope, short expiry, allowed capability set, task, and trace ID. The runtime acknowledges, streams structured events, and returns a terminal result. It rejects expired leases, unknown tools, out-of-scope paths, and commands not covered by policy.

## Runtime Agent → Sandbox
The runtime adapter creates a disposable execution with immutable image/template, resource quotas, filesystem mounts, and explicit network policy. It returns an execution ID and bounded logs/artifacts. Host credentials must never be passed into the sandbox.

## Approval
Approval is bound to an immutable proposal digest, action, scope, requester, expiry, and policy version. Any proposal change invalidates approval.

## Error envelope
```json
{"protocolVersion":"1.0","error":{"code":"POLICY_DENIED","message":"The requested operation is not permitted.","retryable":false,"traceId":"trace_..."}}
```
