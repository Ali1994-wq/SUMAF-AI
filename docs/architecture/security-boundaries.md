# Security and Trust Boundaries

## Trust zones
- **Z0 — Public input:** prompts, repository files, web pages, issue text, and model output. Untrusted.
- **Z1 — Authenticated UI:** user session. May request actions but cannot grant permissions.
- **Z2 — Control plane:** validates identity, membership, schemas, policies, approvals, quotas, and audit.
- **Z3 — Local Runtime Agent:** machine connector. Must enforce project scope and short-lived leases.
- **Z4 — Sandbox:** disposable least-privileged execution environment for untrusted code.

## Mandatory rules
1. Never place provider secrets in prompts, project files, browser storage, or sandbox environment variables.
2. Never interpret model-generated shell text as an authorization decision.
3. Separate read, write, execute, network, secret, and deploy capabilities.
4. Default-deny network egress and filesystem access outside the project workspace.
5. Apply time, CPU, memory, process-count, and disk quotas.
6. Require approval for elevated capabilities and bind approval to a proposal digest.
7. Record who requested, approved, executed, and received each result.
8. Treat logs and artifacts as potentially sensitive; apply access control and retention.
9. Termux/Android, PRoot, browser iframe, and ordinary containers without hardened isolation are not sufficient by themselves for hostile code.

These are requirements, not a claim that all controls are implemented in this bootstrap.
