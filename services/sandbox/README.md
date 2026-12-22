# SUMAF AI Sandbox Service

E2B Embed is the selected self-hosted Firecracker microVM backend. The server-side adapter lives in `src/e2b-embed-provider.mjs`.

## Current implementation

- Ed25519 attestation and execution-lease trust primitives.
- Fail-closed runtime admission policy.
- E2B Embed adapter contract with fixed Python/Node entrypoints.
- Bounded workspace materialization and output.
- Required atomic one-time lease-consumption callback.
- Guaranteed sandbox cleanup after execution attempts.
- Mock-based contract tests.

## Not active

The adapter is not connected to a live E2B Embed host or Gateway dispatcher. No sandbox can be created through SUMAF AI yet. Production activation is blocked until a dedicated Linux/KVM host, private API networking, host-enforced network deny, trusted attestation issuer, persistent lease registry, resource enforcement and adversarial conformance tests are in place.

## Host requirements

Use a dedicated Linux x86-64 or ARM64 machine with KVM and TUN, cgroup v2, 4 KiB pages, Docker Compose 2.24+, and adequate memory/storage. E2B's current Compose guide recommends Ubuntu 24.04; ARM64 requires kernel 6.10 or newer. Do not run this stack inside Android/Termux or PRoot.

See [E2B Embed integration design](../../docs/architecture/e2b-embed-provider.md).

## Android APK build engine

- Project detection and fixed debug build profiles for Flutter, native Gradle, React Native and Capacitor.
- Bounded text/binary source snapshots, secret/path exclusions, APK artifact validation and private artifact-store contract.
- No arbitrary command input; build engine fails closed when an isolated runner or artifact store is absent.
- Initial output is a debug-signed installable APK, not a Play Store release.
- The build engine is not active on the live SUMAF AI website until a Linux/Firecracker runner, private artifact storage and Gateway integration are provisioned and end-to-end tested.

See [Android Build Engine](./ANDROID_BUILD_ENGINE.md).
