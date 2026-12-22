import { createHash } from "node:crypto";

export const ELEVATED_CAPABILITIES = new Set([
  "project.write", "terminal.execute", "git.write", "network.access",
  "secret.read", "artifact.publish", "deployment.execute"
]);

export function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ":" + canonicalJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function taskPayloadDigest(task) {
  return sha256(canonicalJson({
    projectId: task.projectId,
    kind: task.kind,
    input: task.input,
    requestedCapabilities: [...task.requestedCapabilities].sort()
  }));
}

export function needsHumanApproval(capabilities) {
  return capabilities.some((capability) => ELEVATED_CAPABILITIES.has(capability));
}

export function parseBearer(header) {
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  return match?.[1] ?? null;
}

export function isWorkspaceAdmin(role) {
  return role === "owner" || role === "admin";
}
