import test from "node:test";
import assert from "node:assert/strict";
import { createE2BEmbedProvider } from "../src/e2b-embed-provider.mjs";

const now = new Date("2026-12-22T12:00:00.000Z");
const spec = {
  taskId: "task-1",
  workspaceId: "workspace-1",
  projectId: null,
  payloadDigest: "a".repeat(64),
  commandId: "python.script",
  args: [],
  limits: { cpuMillis: 1000, memoryMiB: 512, timeoutSeconds: 30, pids: 32, diskMiB: 512 },
  networkHosts: [],
  requestedCapabilities: ["terminal.execute"]
};
const attestation = {
  runtimeId: "e2b-host-1", backend: "firecracker", hostOS: "linux",
  issuedAt: "2026-12-22T11:59:00.000Z", expiresAt: "2026-12-22T12:04:00.000Z",
  noAmbientSecrets: true, ephemeralWorkspace: true, readOnlyHostRoot: true, networkDefaultDeny: true,
  verified: true
};
const lease = {
  leaseId: "lease-1", taskId: "task-1", workspaceId: "workspace-1",
  payloadDigest: "a".repeat(64), capabilities: ["terminal.execute"],
  issuedAt: "2026-12-22T11:59:00.000Z", expiresAt: "2026-12-22T12:04:00.000Z",
  verified: true, leaseDigest: "b".repeat(64)
};
function setup(overrides = {}) {
  const calls = { create: 0, write: [], run: [], kill: 0, consume: 0 };
  const sandbox = {
    sandboxId: "sbx-test",
    signedAttestation: { sandbox: true },
    files: { write: async (...args) => calls.write.push(args) },
    commands: { run: async (...args) => { calls.run.push(args); return { exitCode: 0, stdout: "42\n", stderr: "" }; } },
    kill: async () => { calls.kill += 1; }
  };
  const provider = createE2BEmbedProvider({
    templateId: "sumaf-python-pinned",
    clock: () => now,
    verifyAttestation: () => ({ ...attestation, sandboxId: "sbx-test", enforcedLimits: spec.limits }),
    verifyLease: () => lease,
    consumeLease: async () => { calls.consume += 1; return true; },
    sandboxFactory: async (config) => { calls.create += 1; calls.config = config; return sandbox; },
    ...overrides
  });
  return { provider, calls };
}

test("runs only an allowlisted script in an attested Firecracker sandbox and destroys it", async () => {
  const { provider, calls } = setup();
  const result = await provider.execute({
    spec, signedAttestation: {}, signedLease: {},
    files: { "main.py": "print(6 * 7)" }
  });
  assert.equal(result.status, "succeeded");
  assert.equal(result.stdout, "42\n");
  assert.equal(result.destroyed, true);
  assert.equal(calls.create, 1);
  assert.equal(calls.consume, 1);
  assert.equal(calls.kill, 1);
  assert.equal(calls.run[0][0], "python3 -I -S -B /workspace/main.py");
  assert.equal(calls.config.templateId, "sumaf-python-pinned");
});

test("rejects unknown commands before consuming a lease or creating a sandbox", async () => {
  const { provider, calls } = setup();
  await assert.rejects(() => provider.execute({
    spec: { ...spec, commandId: "shell.exec" }, signedAttestation: {}, signedLease: {},
    files: { "main.py": "print(1)" }
  }), /COMMAND_NOT_ALLOWLISTED/);
  assert.equal(calls.create, 0);
  assert.equal(calls.consume, 0);
});

test("rejects a denied admission before consuming a lease", async () => {
  const { provider, calls } = setup({ verifyAttestation: () => ({ ...attestation, networkDefaultDeny: false }) });
  await assert.rejects(() => provider.execute({
    spec, signedAttestation: {}, signedLease: {}, files: { "main.py": "print(1)" }
  }), (error) => error.code === "ISOLATION_PROFILE_INCOMPLETE");
  assert.equal(calls.consume, 0);
  assert.equal(calls.create, 0);
});

test("rejects replayed or revoked leases before creating a sandbox", async () => {
  const { provider, calls } = setup({ consumeLease: async () => false });
  await assert.rejects(() => provider.execute({
    spec, signedAttestation: {}, signedLease: {}, files: { "main.py": "print(1)" }
  }), /LEASE_ALREADY_CONSUMED_OR_REVOKED/);
  assert.equal(calls.create, 0);
});

test("destroys the sandbox when execution fails", async () => {
  const { provider, calls } = setup({
    sandboxFactory: async () => ({
      sandboxId: "sbx-test",
      signedAttestation: { sandbox: true },
      files: { write: async () => {} },
      commands: { run: async () => { throw new Error("execution failed"); } },
      kill: async () => { calls.kill += 1; }
    })
  });
  await assert.rejects(() => provider.execute({
    spec, signedAttestation: {}, signedLease: {}, files: { "main.py": "print(1)" }
  }), /execution failed/);
  assert.equal(calls.kill, 1);
});

test("rejects traversal paths and missing entrypoint", async () => {
  const { provider } = setup();
  await assert.rejects(() => provider.execute({
    spec, signedAttestation: {}, signedLease: {}, files: { "../main.py": "print(1)" }
  }), /SANDBOX_PATH_REJECTED/);
  await assert.rejects(() => provider.execute({
    spec, signedAttestation: {}, signedLease: {}, files: { "other.py": "print(1)" }
  }), /ENTRYPOINT_FILE_MISSING/);
});
