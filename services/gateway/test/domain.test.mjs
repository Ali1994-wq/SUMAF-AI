import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, isWorkspaceAdmin, needsHumanApproval, parseBearer, taskPayloadDigest } from "../src/domain.mjs";

test("canonical JSON sorts object keys recursively", () => {
  assert.equal(canonicalJson({ z: 1, a: { y: 2, b: 3 } }), '{"a":{"b":3,"y":2},"z":1}');
});

test("task digest is stable across object key ordering", () => {
  const a = { projectId: "p1", kind: "code_review", input: { z: 2, a: 1 }, requestedCapabilities: ["project.read"] };
  const b = { requestedCapabilities: ["project.read"], input: { a: 1, z: 2 }, kind: "code_review", projectId: "p1" };
  assert.equal(taskPayloadDigest(a), taskPayloadDigest(b));
});

test("elevated capabilities trigger approval", () => {
  assert.equal(needsHumanApproval(["project.read"]), false);
  assert.equal(needsHumanApproval(["project.write"]), true);
});

test("bearer parser rejects malformed authorization headers", () => {
  assert.equal(parseBearer("Bearer abc.def"), "abc.def");
  assert.equal(parseBearer("Basic abc"), null);
  assert.equal(parseBearer(undefined), null);
});

test("only owner and admin can decide approvals", () => {
  assert.equal(isWorkspaceAdmin("owner"), true);
  assert.equal(isWorkspaceAdmin("admin"), true);
  assert.equal(isWorkspaceAdmin("member"), false);
});
