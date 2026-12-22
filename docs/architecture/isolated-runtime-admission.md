# Isolated Runtime Admission

## Purpose

This stage adds a fail-closed admission contract between the Gateway/dispatcher and a future sandbox provider. It does not install or operate a sandbox and does not execute commands.

## Admission requirements

An execution request must bind:
- task ID, workspace ID and immutable payload SHA-256 digest;
- an explicit registered command identifier (never an arbitrary shell string);
- the `terminal.execute` capability;
- explicit CPU, memory, wall-clock, process-count and disk limits;
- an empty network egress list by default.

The trusted runtime state must contain:
- a cryptographically verified attestation, produced by a verifier outside the browser/model trust boundary;
- Linux host and a supported gVisor or Firecracker backend;
- no ambient secrets, an ephemeral workspace, read-only host root and network default-deny;
- a short-lived lease bound to the exact task, workspace, digest and capability.

Leases are limited to 15 minutes. Resource ceilings are enforced by policy. Any missing, stale or mismatched property is denied.

## Trust boundary

`evaluateExecutionAdmission` is a policy decision function, not an attestation verifier or sandbox. Its `runtime.attestation.verified` input is trusted internal state and MUST only be set after signature and freshness verification by a future runtime control plane. Never accept this object from a browser, task payload or model output.

The sandbox provider must independently enforce cgroups/quotas, filesystem mounts, process limits, network namespaces/egress, secret isolation, cancellation and cleanup. It must report measured limits and runtime identity to the verifier.

## Current status

- Admission policy and negative/positive tests: implemented.
- Protocol types: defined alongside the policy.
- Runtime provider, attestation signing/verifier, lease issuer, dispatcher, OS-level enforcement and execution: not implemented.
- Termux/PRoot is not an accepted isolation backend. No arbitrary code execution is enabled by this change.
