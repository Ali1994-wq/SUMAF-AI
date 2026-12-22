import { evaluateExecutionAdmission } from "../../../packages/policy/src/runtime-admission.mjs";

const MAX_FILES = 30;
const MAX_FILE_BYTES = 100 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024;
const COMMANDS = Object.freeze({
  "python.script": { file: "main.py", command: "python3 -I -S -B /workspace/main.py" },
  "node.script": { file: "main.mjs", command: "node --disable-proto=throw /workspace/main.mjs" }
});

function safePath(value) {
  if (typeof value !== "string" || !value || value.length > 240 ||
      value.startsWith("/") || value.includes("\\") ||
      value.split("/").some((part) => !part || part === "." || part === ".." || part.startsWith("."))) {
    throw new Error("SANDBOX_PATH_REJECTED");
  }
  return value;
}

function validateFiles(files) {
  if (!files || typeof files !== "object" || Array.isArray(files)) throw new Error("SANDBOX_FILES_INVALID");
  const entries = Object.entries(files);
  if (!entries.length || entries.length > MAX_FILES) throw new Error("SANDBOX_FILE_COUNT_INVALID");
  let total = 0;
  return entries.map(([path, content]) => {
    safePath(path);
    if (typeof content !== "string") throw new Error("SANDBOX_FILE_CONTENT_INVALID");
    const size = Buffer.byteLength(content, "utf8");
    if (size > MAX_FILE_BYTES) throw new Error("SANDBOX_FILE_TOO_LARGE");
    total += size;
    return { path: `/workspace/${path}`, content };
  }).map((file) => {
    if (total > MAX_TOTAL_BYTES) throw new Error("SANDBOX_WORKSPACE_TOO_LARGE");
    return file;
  });
}

/**
 * E2B Embed adapter. All trust decisions are injected from the control plane.
 * sandboxFactory must use the private E2B Embed SDK endpoint and a pre-hardened template.
 * It must not pass secrets or enable network egress.
 */
export function createE2BEmbedProvider({
  sandboxFactory,
  verifyAttestation,
  verifyLease,
  consumeLease,
  clock = () => new Date(),
  templateId
}) {
  if (typeof sandboxFactory !== "function" || typeof verifyAttestation !== "function" ||
      typeof verifyLease !== "function" || typeof consumeLease !== "function" ||
      typeof templateId !== "string" || !templateId) {
    throw new Error("E2B_PROVIDER_CONFIG_INVALID");
  }

  return Object.freeze({
    backend: "firecracker",
    async execute({ spec, signedAttestation, signedLease, files }) {
      const command = COMMANDS[spec?.commandId];
      if (!command) throw new Error("COMMAND_NOT_ALLOWLISTED");
      if (!Array.isArray(spec.args) || spec.args.length !== 0) throw new Error("COMMAND_ARGUMENTS_NOT_SUPPORTED");

      const attestation = verifyAttestation(signedAttestation);
      const lease = verifyLease(signedLease);
      const decision = evaluateExecutionAdmission(spec, { attestation, lease }, { now: clock() });
      if (decision.effect !== "allow") {
        const error = new Error(decision.reason);
        error.code = decision.code;
        throw error;
      }

      // Must be an atomic, persistent compare-and-set. Missing registry = fail closed.
      const consumed = await consumeLease({ leaseId: lease.leaseId, taskId: spec.taskId, leaseDigest: lease.leaseDigest });
      if (consumed !== true) throw new Error("LEASE_ALREADY_CONSUMED_OR_REVOKED");

      const workspace = validateFiles(files);
      if (!workspace.some((file) => file.path === `/workspace/${command.file}`)) {
        throw new Error("ENTRYPOINT_FILE_MISSING");
      }

      let sandbox;
      let result;
      try {
        sandbox = await sandboxFactory({
          templateId,
          timeoutSeconds: spec.limits.timeoutSeconds,
          limits: Object.freeze({ ...spec.limits }),
          labels: Object.freeze({ sumafTaskId: spec.taskId, sumafWorkspaceId: spec.workspaceId })
        });
        if (!sandbox?.files?.write || !sandbox?.commands?.run || !sandbox?.kill ||
            typeof sandbox.sandboxId !== "string" || !sandbox.signedAttestation) {
          throw new Error("E2B_SANDBOX_INTERFACE_INVALID");
        }
        // Verify a fresh per-sandbox attestation after creation and before materializing or running code.
        const sandboxAttestation = verifyAttestation(sandbox.signedAttestation);
        if (sandboxAttestation.sandboxId !== sandbox.sandboxId ||
            sandboxAttestation.backend !== "firecracker" ||
            sandboxAttestation.networkDefaultDeny !== true ||
            sandboxAttestation.noAmbientSecrets !== true ||
            sandboxAttestation.ephemeralWorkspace !== true ||
            sandboxAttestation.readOnlyHostRoot !== true ||
            JSON.stringify(sandboxAttestation.enforcedLimits) !== JSON.stringify(spec.limits)) {
          throw new Error("SANDBOX_ATTESTATION_MISMATCH");
        }
        const sandboxAdmission = evaluateExecutionAdmission(spec, { attestation: sandboxAttestation, lease }, { now: clock() });
        if (sandboxAdmission.effect !== "allow") {
          const error = new Error(sandboxAdmission.reason);
          error.code = sandboxAdmission.code;
          throw error;
        }
        for (const file of workspace) await sandbox.files.write(file.path, file.content);
        result = await sandbox.commands.run(command.command, {
          timeoutMs: spec.limits.timeoutSeconds * 1000
        });
        const stdout = String(result?.stdout || "");
        const stderr = String(result?.stderr || "");
        if (Buffer.byteLength(stdout + stderr, "utf8") > MAX_OUTPUT_BYTES) {
          throw new Error("SANDBOX_OUTPUT_TOO_LARGE");
        }
        return Object.freeze({
          taskId: spec.taskId,
          status: Number.isInteger(result?.exitCode) && result.exitCode === 0 ? "succeeded" : "failed",
          exitCode: Number.isInteger(result?.exitCode) ? result.exitCode : null,
          stdout,
          stderr,
          sandboxId: sandbox.sandboxId || sandbox.id || null,
          destroyed: true
        });
      } finally {
        if (sandbox) await sandbox.kill();
      }
    }
  });
}
