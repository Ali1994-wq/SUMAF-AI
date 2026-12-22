import test from "node:test";
import assert from "node:assert/strict";
import { createAgentPlan } from "../src/agent-orchestrator.mjs";

const validPlan = {
  summary: "Review the application entry point.",
  steps: ["Inspect the entry point", "Prepare a minimal patch"],
  changes: [{
    path: "src/app.mjs",
    rationale: "Make the route explicit.",
    unifiedDiff: "diff --git a/src/app.mjs b/src/app.mjs\n--- a/src/app.mjs\n+++ b/src/app.mjs\n@@ -1 +1 @@\n-old\n+new\n"
  }],
  risks: ["The patch has not been applied."],
  tests: ["Run the gateway test suite"]
};

test("agent planner returns a digest-bound, non-executed proposal", async () => {
  const result = await createAgentPlan({
    model: { generatePlan: async () => validPlan },
    goal: "Review the application route",
    contextFiles: [{ path: "src/app.mjs", content: "export default 1;" }]
  });
  assert.equal(result.plan.changes[0].path, "src/app.mjs");
  assert.match(result.proposalDigest, /^[a-f0-9]{64}$/);
  assert.equal(result.contextFileCount, 1);
});

test("agent planner rejects path traversal in supplied context", async () => {
  await assert.rejects(() => createAgentPlan({
    model: { generatePlan: async () => validPlan },
    goal: "Review the application route",
    contextFiles: [{ path: "../secrets.env", content: "not a secret" }]
  }), /UNSAFE_CONTEXT_PATH/);
});

test("agent planner rejects model changes outside the project root", async () => {
  const unsafe = { ...validPlan, changes: [{ ...validPlan.changes[0], path: "../../etc/passwd" }] };
  await assert.rejects(() => createAgentPlan({
    model: { generatePlan: async () => unsafe },
    goal: "Review the application route"
  }), /UNSAFE_MODEL_CHANGE_PATH/);
});

test("agent planner rejects arbitrary command-shaped output", async () => {
  const unsafe = { ...validPlan, changes: [{ path: "src/app.mjs", rationale: "run", unifiedDiff: "node -e 'bad'" }] };
  await assert.rejects(() => createAgentPlan({
    model: { generatePlan: async () => unsafe },
    goal: "Review the application route"
  }), /INVALID_MODEL_CHANGE/);
});

test("agent planner rejects a diff that targets a different file", async () => {
  const mismatched = { ...validPlan, changes: [{
    ...validPlan.changes[0],
    unifiedDiff: validPlan.changes[0].unifiedDiff.replaceAll("src/app.mjs", "src/other.mjs")
  }] };
  await assert.rejects(() => createAgentPlan({
    model: { generatePlan: async () => mismatched },
    goal: "Review the application route"
  }), /DIFF_PATH_MISMATCH/);
});
