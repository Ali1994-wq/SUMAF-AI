# Sandbox Provider (planned)

This service will host provider adapters for disposable isolated execution environments.

## Required provider contract

A production adapter must create a per-task ephemeral workspace, materialize only the approved project snapshot, enforce resource and network limits at the OS/runtime boundary, return structured stdout/stderr/exit status and artifact digests, then destroy the workspace.

The provider must expose signed runtime attestations and short-lived task-bound leases. The control plane must verify signatures and freshness before passing trusted runtime state to the policy package.

## Supported-backend policy

Only Linux gVisor or Firecracker are eligible candidates. A backend is not considered available merely because a binary or container image exists; conformance tests must prove filesystem isolation, process/resource limits, network default-deny, cancellation and cleanup.

Android Termux and PRoot are not sandbox providers. Until a provider passes conformance tests, execution remains disabled.
