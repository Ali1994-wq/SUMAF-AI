# SUMAF AI Android Build Engine

## Scope

The first supported deliverable is an installable **debug APK** for existing Android projects:

- Flutter projects with an Android Gradle project.
- Native Android Gradle projects.
- React Native projects with a checked-in Android Gradle project.
- Capacitor projects with a checked-in Android Gradle project.

A plain React/Vite/Next.js website is **not** an Android project. It needs a reviewed Capacitor wrapper and native configuration before this pipeline can build it. The engine reports this explicitly rather than pretending a web bundle is an APK.

## Build flow

1. The authenticated workspace selects a project and requests an APK build.
2. The control plane validates workspace/project ownership and project type.
3. The build engine creates a short-lived isolated Firecracker job with a signed, single-use lease.
4. Only fixed build profiles are allowed: Flutter debug, Gradle debug, React Native debug, or Capacitor debug. No user-supplied shell command is accepted.
5. The runner receives a bounded source snapshot without .env, private keys, signing stores, .git, node_modules, or previous build outputs.
6. Dependency egress is limited to the package registries required by the selected ecosystem. Runtime secrets are not mounted into the build.
7. The runner collects the expected APK, validates its ZIP/APK signature, and returns it to private artifact storage.
8. The artifact store returns an authenticated short-lived download URL. The web client downloads the APK without navigating away from SUMAF AI.
9. Build metadata, diagnostics, and artifact retention are scoped to the requesting workspace and project.

## Signing

The first version uses the Android debug signing key generated inside the isolated build environment. This produces an installable test APK, but **not a Play Store release**. Production release signing is separate: user-owned keystore material must be stored encrypted, accessed only by the signing service, and never injected into the general build container.

## Runtime requirements and current activation state

This repository contains the project detector, fixed build profiles, artifact validation, storage contract, and tests. The engine intentionally fails closed unless an isolated runtime provider and private artifact store are configured.

No Android Build Runner, Firecracker host, artifact bucket, or live Gateway route is currently provisioned. Therefore this code is not yet able to produce an APK from the public website. Do not display a working download action until those services pass an end-to-end build test.

## Limits

- Maximum source snapshot: 1,200 text files / 48 MiB.
- Maximum artifact: 180 MiB.
- No arbitrary command execution.
- No secrets or release keystores in build input.
- Debug APK only in the initial phase.
