import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const here = dirname(fileURLToPath(import.meta.url));
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);

const validators = new Map();

function validator(name) {
  if (!validators.has(name)) {
    const schema = JSON.parse(readFileSync(resolve(here, "../schemas", name), "utf8"));
    validators.set(name, ajv.compile(schema));
  }
  return validators.get(name);
}

test("task request accepts a scoped, versioned request", () => {
  const validate = validator("task-request.schema.json");
  assert.equal(validate({
    protocolVersion: "1.0",
    taskId: "task_123",
    workspaceId: "00000000-0000-4000-8000-000000000001",
    projectId: null,
    kind: "code_review",
    input: { repository: "project-a" },
    requestedCapabilities: ["project.read"],
    traceId: "trace_123",
    idempotencyKey: "idempotency-key-123456"
  }), true);
});

test("task request rejects unknown fields and arbitrary task kinds", () => {
  const validate = validator("task-request.schema.json");
  const base = {
    protocolVersion: "1.0", taskId: "t", workspaceId: "00000000-0000-4000-8000-000000000001", projectId: null,
    kind: "code_review", input: {}, requestedCapabilities: ["project.read"],
    traceId: "trace", idempotencyKey: "idempotency-key-123456"
  };
  assert.equal(validate({ ...base, shell: "rm -rf /" }), false);
  assert.equal(validate({ ...base, kind: "run_anything" }), false);
});

test("task event requires a valid timestamp and monotonic sequence field shape", () => {
  const validate = validator("task-event.schema.json");
  const event = {
    protocolVersion: "1.0", eventId: "evt_1", taskId: "t", traceId: "trace",
    sequence: 1, type: "task.progress", occurredAt: "2026-12-22T12:00:00.000Z", data: { percent: 20 }
  };
  assert.equal(validate(event), true);
  assert.equal(validate({ ...event, sequence: 0 }), false);
  assert.equal(validate({ ...event, occurredAt: "yesterday" }), false);
});

test("approval is bound to a SHA-256 proposal digest", () => {
  const validate = validator("approval-request.schema.json");
  const approval = {
    approvalId: "ap_1", taskId: "t", proposalDigest: "a".repeat(64),
    action: "project.write", scope: { path: "src/" }, policyVersion: "v1",
    expiresAt: "2026-12-22T12:05:00.000Z"
  };
  assert.equal(validate(approval), true);
  assert.equal(validate({ ...approval, proposalDigest: "not-a-digest" }), false);
});

test("runtime lease requires explicit capability scope and expiry timestamps", () => {
  const validate = validator("runtime-lease.schema.json");
  const lease = {
    leaseId: "lease_1", deviceId: "device_1", workspaceId: "ws_1", projectId: "p1",
    taskId: "t1", capabilities: ["project.read"], issuedAt: "2026-12-22T12:00:00.000Z",
    expiresAt: "2026-12-22T12:01:00.000Z", traceId: "trace_1"
  };
  assert.equal(validate(lease), true);
  assert.equal(validate({ ...lease, capabilities: ["root.shell"] }), false);
});

test("runtime result validates artifact digests and terminal status", () => {
  const validate = validator("runtime-result.schema.json");
  const result = {
    taskId: "t", executionId: "exec_1", status: "succeeded", exitCode: 0,
    summary: "Completed", artifacts: [{ name: "report.json", mediaType: "application/json", digest: "b".repeat(64) }],
    traceId: "trace"
  };
  assert.equal(validate(result), true);
  assert.equal(validate({ ...result, status: "done" }), false);
});
