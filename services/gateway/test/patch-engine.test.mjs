import test from "node:test";
import assert from "node:assert/strict";
import { preparePatchSet } from "../src/patch-engine.mjs";

const source = "const value = 1;\n";
const diff = "diff --git a/src/index.js b/src/index.js\nindex 1111111..2222222 100644\n--- a/src/index.js\n+++ b/src/index.js\n@@ -1 +1 @@\n-const value = 1;\n+const value = 2;\n";

test("prepares a context-exact patch in memory and returns content digests", () => {
  const result = preparePatchSet({ snapshotFiles: [{ path: "src/index.js", content: source }], changes: [{ path: "src/index.js", unifiedDiff: diff }] });
  assert.equal(result.status, "prepared");
  assert.equal(result.files[0].content, "const value = 2;\n");
  assert.match(result.patchDigest, /^[a-f0-9]{64}$/);
  assert.equal(result.writesPerformed, false);
});

test("rejects patch context drift instead of fuzzy applying", () => {
  assert.throws(() => preparePatchSet({
    snapshotFiles: [{ path: "src/index.js", content: "const value = 3;\n" }],
    changes: [{ path: "src/index.js", unifiedDiff: diff }]
  }), /PATCH_CONTEXT_MISMATCH/);
});

test("rejects path traversal", () => {
  assert.throws(() => preparePatchSet({
    snapshotFiles: [{ path: "src/index.js", content: source }],
    changes: [{ path: "../outside.js", unifiedDiff: diff }]
  }), /UNSAFE_PATCH_PATH/);
});

test("rejects new-file and delete-file operations", () => {
  const create = "diff --git a/src/new.js b/src/new.js\nnew file mode 100644\n--- /dev/null\n+++ b/src/new.js\n@@ -0,0 +1 @@\n+new\n";
  assert.throws(() => preparePatchSet({ snapshotFiles: [], changes: [{ path: "src/new.js", unifiedDiff: create }] }), /PATCH_TARGET_NOT_IN_SNAPSHOT/);
});

test("rejects patches that target a different path than their declared target", () => {
  const mismatch = diff.replaceAll("src/index.js", "src/other.js");
  assert.throws(() => preparePatchSet({
    snapshotFiles: [{ path: "src/index.js", content: source }],
    changes: [{ path: "src/index.js", unifiedDiff: mismatch }]
  }), /PATCH_PATH_MISMATCH/);
});
