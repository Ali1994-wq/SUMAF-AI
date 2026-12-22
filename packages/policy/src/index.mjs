/**
 * SUMAF AI default-deny policy engine.
 * This module makes authorization decisions only. A trusted runtime must still
 * enforce filesystem, process, network and sandbox boundaries.
 */
const RULES = Object.freeze({
  "project.read": Object.freeze({ capability: "project.read", risk: "low" }),
  "project.write": Object.freeze({ capability: "project.write", risk: "high", approval: true }),
  "git.read": Object.freeze({ capability: "git.read", risk: "low" }),
  "git.write": Object.freeze({ capability: "git.write", risk: "high", approval: true }),
  "terminal.execute": Object.freeze({ capability: "terminal.execute", risk: "critical", approval: true, sandbox: true }),
  "network.request": Object.freeze({ capability: "network.access", risk: "high", approval: true, network: true }),
  "artifact.publish": Object.freeze({ capability: "artifact.publish", risk: "high", approval: true }),
  "deployment.execute": Object.freeze({ capability: "deployment.execute", risk: "critical", approval: true }),
  "secret.read": Object.freeze({ capability: "secret.read", risk: "critical", approval: true, secret: true })
});

const deny = (code, reason, extra = {}) => Object.freeze({
  effect: "deny", code, reason, requiresApproval: false, ...extra
});
const allow = (rule, extra = {}) => Object.freeze({
  effect: "allow", code: "POLICY_ALLOWED",
  reason: "The action is within the granted capability and configured scope.",
  risk: rule.risk, requiresApproval: false, ...extra
});

/**
 * Lexically normalize a project-relative path. A runtime must also resolve
 * symlinks and verify the final realpath remains under the project root.
 */
export function normalizeProjectPath(input) {
  if (typeof input !== "string" || input.length === 0 || input.includes("\0")) {
    return { ok: false, code: "INVALID_PATH" };
  }
  const value = input.replaceAll("\\", "/");
  if (value.startsWith("/") || /^[a-zA-Z]:\//.test(value) || value.startsWith("//")) {
    return { ok: false, code: "ABSOLUTE_PATH_DENIED" };
  }
  const normalized = [];
  for (const part of value.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (normalized.length === 0) return { ok: false, code: "PATH_TRAVERSAL_DENIED" };
      normalized.pop();
    } else {
      normalized.push(part);
    }
  }
  if (normalized.length === 0) return { ok: false, code: "EMPTY_PATH_DENIED" };
  return { ok: true, path: normalized.join("/") };
}

function isHostAllowed(rawUrl, allowedHosts) {
  if (typeof rawUrl !== "string" || !Array.isArray(allowedHosts)) return false;
  let parsed;
  try { parsed = new URL(rawUrl); } catch { return false; }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  return allowedHosts.some((entry) => {
    if (typeof entry !== "string") return false;
    const allowed = entry.toLowerCase().trim();
    if (allowed.startsWith("*.")) {
      const suffix = allowed.slice(1);
      return host.endsWith(suffix) && host !== allowed.slice(2);
    }
    return host === allowed;
  });
}

/**
 * Evaluate one operation.
 * Context values must come from trusted server/runtime state, never the model
 * or browser request body.
 */
export function evaluatePolicy(request, context = {}) {
  if (!request || typeof request !== "object" || typeof request.action !== "string") {
    return deny("INVALID_REQUEST", "A valid action is required.");
  }
  const rule = RULES[request.action];
  if (!rule) return deny("UNKNOWN_ACTION", "The action is not present in the policy registry.");

  const capabilities = Array.isArray(context.grantedCapabilities) ? context.grantedCapabilities : [];
  if (!capabilities.includes(rule.capability)) {
    return deny("CAPABILITY_NOT_GRANTED", "Missing required capability: " + rule.capability + ".", {
      requiredCapability: rule.capability
    });
  }

  if (rule.sandbox && context.sandboxMode !== true) {
    return deny("ISOLATION_REQUIRED", "Terminal execution is denied unless a verified isolation backend is active.");
  }

  let pathExtra = {};
  if (request.action === "project.read" || request.action === "project.write") {
    const scoped = normalizeProjectPath(request.path);
    if (!scoped.ok) return deny(scoped.code, "The requested path is not a safe project-relative path.");
    pathExtra = { normalizedPath: scoped.path };
  }

  if (rule.network && !isHostAllowed(request.url, context.allowedNetworkHosts || [])) {
    return deny("NETWORK_HOST_NOT_ALLOWED", "The destination host is not in the explicit network allowlist.");
  }

  if (rule.secret && context.secretAccessGranted !== true) {
    return deny("SECRET_GRANT_REQUIRED", "Secret access requires an explicit server-side grant for this task.");
  }

  if (rule.approval) {
    const approved = typeof request.approvalId === "string" &&
      Array.isArray(context.approvedActions) &&
      context.approvedActions.includes(request.approvalId);
    if (!approved) {
      return Object.freeze({
        effect: "require_approval",
        code: "HUMAN_APPROVAL_REQUIRED",
        reason: "This operation requires explicit human approval bound to the current task and proposal.",
        risk: rule.risk,
        requiresApproval: true,
        ...pathExtra
      });
    }
  }
  return allow(rule, pathExtra);
}

export function listPolicyActions() {
  return Object.freeze(Object.keys(RULES));
}
