# Runtime Attestation Verification and Execution Leases

## Implemented in this stage

- Ed25519 runtime-attestation signature verification using a deployment-configured public-key ring.
- Canonical JSON signing input with recursively sorted object keys.
- Attestation freshness window capped at five minutes.
- Trusted internal result marked `verified: true` only after successful signature verification.
- Ed25519 execution-lease issuance and verification bound to task ID, workspace ID, SHA-256 payload digest and requested capabilities.
- Admission policy now requires the lease verifier's trusted internal `verified: true` result; an unsigned or merely well-formed lease is denied.
- Lease TTL is configurable from one second to fifteen minutes; default is five minutes.
- Private signing keys are injected into the control plane and must remain in a secret manager.

## Required deployment wiring

The verifier public-key ring and lease issuer private key are not loaded from request data. A deployment must provision and rotate them through a secret manager / trusted configuration channel. Key rotation should overlap old and new public keys for no longer than the maximum attestation lifetime.

## Not yet implemented

- Gateway endpoint or dispatcher integration.
- Persistent lease registry, revocation and one-time consumption.
- Runtime provider that creates a genuine gVisor or Firecracker environment.
- Host-side enforcement and independent conformance tests.
- No arbitrary command execution is enabled by these libraries.

The lease issuer is a cryptographic primitive, not an authorization endpoint. Callers must first enforce workspace membership, approval state, command allowlist and task digest checks.
