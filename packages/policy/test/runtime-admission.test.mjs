import test from "node:test";
import assert from "node:assert/strict";
import { evaluateExecutionAdmission } from "../src/runtime-admission.mjs";

const now = new Date("2026-12-22T12:00:00.000Z");
const spec = {
  taskId: "task-1",
  workspaceId: "workspace-1",
  payloadDigest: "a".repeat(64),
  requestedCapabilities: ["terminal.execute"],
  commandId: "node.test",
  limits: { cpuMillis: 1000, memoryMiB: 512, timeoutSeconds: 120, pids: 32, diskMiB: 256 },
  networkHosts: []
};
const runtime = {
  attestation: {
    verified: true, runtimeId: "sandbox-1", backend: "gvisor", hostOS: "linux",
    noAmbientSecrets: true, ephemeralWorkspace: true, readOnlyHostRoot: true,
    networkDefaultDeny: true
  },
  lease: {
    verified: true,
    taskId: "task-1", workspaceId: "workspace-1", payloadDigest: "a".repeat(64),
    capabilities: ["terminal.execute"],
    issuedAt: "2026-12-22T11:59:00.000Z",
    expiresAt: "2026-12-22T12:05:00.000Z"
  }
};

test("admits only a task-bound, verified, bounded isolated runtime", () => {
  assert.equal(evaluateExecutionAdmission(spec, runtime, { now }).effect, "allow");
});

test("fails closed when runtime attestation is not verified", () => {
  assert.equal(evaluateExecutionAdmission(spec, {
    ...runtime, attestation: { ...runtime.attestation, verified: false }
  }, { now }).code, "RUNTIME_ATTESTATION_UNVERIFIED");
});

test("rejects a lease bound to a different task digest", () => {
  assert.equal(evaluateExecutionAdmission(spec, {
    ...runtime, lease: { ...runtime.lease, payloadDigest: "b".repeat(64) }
  }, { now }).code, "RUNTIME_LEASE_MISMATCH");
});

test("rejects expired leases", () => {
  assert.equal(evaluateExecutionAdmission(spec, {
    ...runtime, lease: { ...runtime.lease, expiresAt: "2026-12-22T11:59:30.000Z" }
  }, { now }).code, "RUNTIME_LEASE_EXPIRED_OR_INVALID");
});

test("rejects excessive resource limits and network egress", () => {
  assert.equal(evaluateExecutionAdmission({
    ...spec, limits: { ...spec.limits, memoryMiB: 8192 }
  }, runtime, { now }).code, "RESOURCE_LIMITS_INVALID");
  assert.equal(evaluateExecutionAdmission({ ...spec, networkHosts: ["example.com"] }, runtime, { now }).code,
    "NETWORK_EGRESS_NOT_APPROVED");
});

test("rejects non-Linux and unsupported isolation backends", () => {
  assert.equal(evaluateExecutionAdmission(spec, {
    ...runtime, attestation: { ...runtime.attestation, backend: "proot" }
  }, { now }).code, "UNSUPPORTED_ISOLATION_BACKEND");
});
