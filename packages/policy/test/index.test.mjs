import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePolicy, normalizeProjectPath, listPolicyActions } from "../src/index.mjs";

test("unknown actions are denied by default", () => {
  assert.equal(evaluatePolicy({ action: "shell.root" }).code, "UNKNOWN_ACTION");
});

test("capabilities are mandatory", () => {
  const result = evaluatePolicy({ action: "project.read", path: "src/index.ts" });
  assert.equal(result.effect, "deny");
  assert.equal(result.code, "CAPABILITY_NOT_GRANTED");
});

test("project read allows a safe normalized path", () => {
  const result = evaluatePolicy(
    { action: "project.read", path: "src/../README.md" },
    { grantedCapabilities: ["project.read"] }
  );
  assert.equal(result.effect, "allow");
  assert.equal(result.normalizedPath, "README.md");
});

test("path traversal and absolute paths are denied", () => {
  assert.equal(normalizeProjectPath("../../etc/passwd").code, "PATH_TRAVERSAL_DENIED");
  assert.equal(normalizeProjectPath("/etc/passwd").code, "ABSOLUTE_PATH_DENIED");
  assert.equal(normalizeProjectPath("C:/Windows/system.ini").code, "ABSOLUTE_PATH_DENIED");
});

test("project writes require a matching approval", () => {
  const context = { grantedCapabilities: ["project.write"] };
  const pending = evaluatePolicy({ action: "project.write", path: "src/app.ts" }, context);
  assert.equal(pending.effect, "require_approval");
  const approved = evaluatePolicy(
    { action: "project.write", path: "src/app.ts", approvalId: "approval-1" },
    { ...context, approvedActions: ["approval-1"] }
  );
  assert.equal(approved.effect, "allow");
});

test("terminal execution is denied without verified isolation", () => {
  const context = { grantedCapabilities: ["terminal.execute"], approvedActions: ["a"], sandboxMode: false };
  assert.equal(evaluatePolicy({ action: "terminal.execute", approvalId: "a" }, context).code, "ISOLATION_REQUIRED");
});

test("network requests require an explicitly allowed host and approval", () => {
  const context = {
    grantedCapabilities: ["network.access"],
    allowedNetworkHosts: ["api.example.com"],
    approvedActions: ["net-1"]
  };
  assert.equal(evaluatePolicy({ action: "network.request", url: "https://evil.example/x", approvalId: "net-1" }, context).effect, "deny");
  assert.equal(evaluatePolicy({ action: "network.request", url: "https://api.example.com/v1", approvalId: "net-1" }, context).effect, "allow");
});

test("secret reads require a separate explicit grant and approval", () => {
  const request = { action: "secret.read", approvalId: "secret-1" };
  const context = { grantedCapabilities: ["secret.read"], approvedActions: ["secret-1"] };
  assert.equal(evaluatePolicy(request, context).code, "SECRET_GRANT_REQUIRED");
  assert.equal(evaluatePolicy(request, { ...context, secretAccessGranted: true }).effect, "allow");
});

test("the public action registry is immutable and enumerable", () => {
  assert.ok(Object.isFrozen(listPolicyActions()));
  assert.ok(listPolicyActions().includes("deployment.execute"));
});
