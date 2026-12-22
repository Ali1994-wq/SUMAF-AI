const MAX_LIMITS = Object.freeze({ cpuMillis: 2000, memoryMiB: 2048, timeoutSeconds: 900, pids: 128, diskMiB: 2048 });
const BACKENDS = new Set(["gvisor", "firecracker"]);

const deny = (code, reason) => Object.freeze({ effect: "deny", code, reason });
const allowed = () => Object.freeze({
  effect: "allow",
  code: "ISOLATED_RUNTIME_ADMITTED",
  reason: "The trusted runtime lease satisfies the configured execution boundary."
});

/**
 * Admission only. The caller must obtain runtime.attestation from a trusted
 * signature verifier and must never copy it from a browser or model payload.
 */
export function evaluateExecutionAdmission(spec, runtime, { now = new Date() } = {}) {
  if (!spec || typeof spec !== "object" || !runtime || typeof runtime !== "object") {
    return deny("INVALID_ADMISSION_INPUT", "Execution specification and trusted runtime state are required.");
  }
  if (typeof spec.taskId !== "string" || typeof spec.workspaceId !== "string" ||
      !/^[a-f0-9]{64}$/.test(spec.payloadDigest || "") ||
      !Array.isArray(spec.requestedCapabilities) ||
      !spec.requestedCapabilities.includes("terminal.execute")) {
    return deny("INVALID_EXECUTION_SPEC", "A task-bound digest and terminal.execute capability are required.");
  }

  const attestation = runtime.attestation;
  if (!attestation || attestation.verified !== true) {
    return deny("RUNTIME_ATTESTATION_UNVERIFIED", "Runtime attestation must be cryptographically verified by a trusted verifier.");
  }
  if (typeof attestation.runtimeId !== "string" || !attestation.runtimeId ||
      !BACKENDS.has(attestation.backend) || attestation.hostOS !== "linux") {
    return deny("UNSUPPORTED_ISOLATION_BACKEND", "A supported Linux gVisor or Firecracker backend is required.");
  }
  if (attestation.noAmbientSecrets !== true || attestation.ephemeralWorkspace !== true ||
      attestation.readOnlyHostRoot !== true || attestation.networkDefaultDeny !== true) {
    return deny("ISOLATION_PROFILE_INCOMPLETE", "The runtime must isolate secrets, workspace, host root and network by default.");
  }

  const lease = runtime.lease;
  if (!lease || lease.verified !== true || lease.taskId !== spec.taskId || lease.workspaceId !== spec.workspaceId ||
      lease.payloadDigest !== spec.payloadDigest ||
      !Array.isArray(lease.capabilities) || !lease.capabilities.includes("terminal.execute")) {
    return deny("RUNTIME_LEASE_MISMATCH", "The runtime lease must bind the exact task, workspace, digest and capability.");
  }
  const issued = Date.parse(lease.issuedAt);
  const expires = Date.parse(lease.expiresAt);
  const current = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(issued) || !Number.isFinite(expires) || !Number.isFinite(current) ||
      issued > current || expires <= current || expires <= issued ||
      expires - issued > 15 * 60 * 1000) {
    return deny("RUNTIME_LEASE_EXPIRED_OR_INVALID", "The runtime lease must be valid and no longer than 15 minutes.");
  }

  const limits = spec.limits;
  if (!limits || Object.entries(MAX_LIMITS).some(([key, maximum]) =>
    !Number.isInteger(limits[key]) || limits[key] < 1 || limits[key] > maximum)) {
    return deny("RESOURCE_LIMITS_INVALID", "CPU, memory, timeout, process and disk limits must be explicit and within policy.");
  }
  if (!Array.isArray(spec.networkHosts) || spec.networkHosts.length !== 0) {
    return deny("NETWORK_EGRESS_NOT_APPROVED", "Execution starts with network egress disabled; a separate approved network grant is required.");
  }
  if (typeof spec.commandId !== "string" || !/^[a-z][a-z0-9_.-]{1,63}$/.test(spec.commandId)) {
    return deny("COMMAND_NOT_ALLOWLISTED", "Execution must reference a registered command identifier, not an arbitrary shell string.");
  }
  return allowed();
}

export function maximumExecutionLimits() {
  return MAX_LIMITS;
}
