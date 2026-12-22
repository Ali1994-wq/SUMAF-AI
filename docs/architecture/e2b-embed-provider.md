# E2B Embed Provider for SUMAF AI

## Decision

E2B Embed is the selected self-hosted execution backend. It is Apache-2.0 and runs the E2B runtime stack, including Firecracker microVMs, on a dedicated Linux host. SUMAF AI integrates through a server-side provider adapter; browser clients and models never receive the E2B team API key.

Official references:
- https://github.com/e2b-dev/runtime/tree/main/embed
- https://github.com/e2b-dev/runtime/tree/main/embed/compose
- https://docs.e2b.dev/client

## Phone support

The Android phone remains a client and optional local development device. It is not the E2B Embed host. Embed requires a Linux host with KVM and TUN, cgroup v2, 4 KiB pages, Docker Compose, and adequate memory/storage. The current Termux environment has not demonstrated these requirements and must not be used to execute untrusted code.

## Adapter boundary

`services/sandbox/src/e2b-embed-provider.mjs` is a server-side adapter contract. It:
- accepts only fixed script command IDs (`python.script`, `node.script`); no arbitrary shell command or model-provided command string;
- verifies signed host attestation and signed task lease through trusted injected verifiers;\n- requires a second, fresh signed per-sandbox attestation matching the created sandbox ID and exact resource limits before writing files or executing code;
- calls the fail-closed admission policy before provisioning;
- requires an atomic persistent one-time lease-consumption callback;
- materializes only bounded, validated workspace files;
- does not pass environment secrets to the sandbox;
- always destroys the sandbox after execution;
- bounds output and rejects path traversal.

The adapter intentionally receives a `sandboxFactory` instead of constructing a public-cloud client. Production wiring must create an E2B SDK client using the private Embed SDK URLs and API key from the server secret manager. Never use E2B Cloud defaults for the self-hosted deployment.

## Security gates before activation

This adapter is not yet a production execution service. Do not enable it until all of the following are complete and independently tested:

1. Deploy E2B Embed on a dedicated Linux host with KVM and TUN; pin a reviewed runtime release/commit.
2. Keep the Embed API and dashboard on a private network. Embed serves plain HTTP internally; terminate TLS at a trusted reverse proxy and never expose the orchestrator's internal port publicly.
3. Configure host firewall/network namespaces so sandbox egress is default-deny. A signed attestation must be produced by a trusted host-side verifier, not by the model or browser.
4. Provide immutable, scanned templates with no credentials, no cloud metadata access, no privileged mounts, and no host Docker socket.
5. Enforce CPU, memory, process, disk and wall-clock quotas at the host/runtime boundary; verify cancellation and cleanup.
6. Implement a persistent lease registry with atomic one-time consumption, revocation and audit events.
7. Wire the adapter to the authenticated Gateway/dispatcher and test tenant/workspace isolation, replay resistance, network denial, filesystem isolation and secret non-disclosure.
8. Run the E2B Embed smoke test plus SUMAF-specific adversarial conformance tests before changing the execution feature flag.

E2B Embed's own documentation states that it does not include secrets, volumes, workload identity or a bring-your-own proxy. Network restrictions and secret boundaries therefore remain SUMAF operator responsibilities.

## Current state

- Provider adapter and mocked contract tests: implemented in the repository.
- Real E2B Embed host: not provisioned.
- Trusted host attestation issuer: not deployed.
- Persistent one-time lease registry: not implemented.
- Gateway/dispatcher wiring: not implemented.
- Live sandbox execution: disabled.

No production-safety guarantee is claimed until the gates above pass.
