import { parsePatch, applyPatch } from "diff";
import { normalizeProjectPath } from "@sumaf-ai/policy";
import { canonicalJson, sha256 } from "./domain.mjs";

const MAX_FILES = 30;
const MAX_FILE_BYTES = 100_000;
const MAX_TOTAL_BYTES = 1_000_000;
const MAX_PATCH_BYTES = 50_000;

export function preparePatchSet({ snapshotFiles, changes }) {
  if (!Array.isArray(snapshotFiles) || !Array.isArray(changes) || changes.length < 1 || changes.length > MAX_FILES) {
    throw new Error("INVALID_PATCH_SET");
  }
  const sources = new Map();
  let total = 0;
  for (const file of snapshotFiles) {
    if (!file || typeof file.path !== "string" || typeof file.content !== "string") throw new Error("INVALID_SNAPSHOT_FILE");
    const safe = normalizeProjectPath(file.path);
    if (!safe.ok || sources.has(safe.path)) throw new Error("UNSAFE_SNAPSHOT_PATH");
    const bytes = Buffer.byteLength(file.content, "utf8");
    if (bytes > MAX_FILE_BYTES) throw new Error("PATCH_FILE_TOO_LARGE");
    total += bytes;
    if (total > MAX_TOTAL_BYTES) throw new Error("PATCH_SNAPSHOT_TOO_LARGE");
    sources.set(safe.path, file.content);
  }

  const prepared = [];
  const seen = new Set();
  let patchBytes = 0;
  for (const change of changes) {
    if (!change || typeof change.path !== "string" || typeof change.unifiedDiff !== "string") throw new Error("INVALID_PATCH");
    const safe = normalizeProjectPath(change.path);
    if (!safe.ok || seen.has(safe.path)) throw new Error("UNSAFE_PATCH_PATH");
    seen.add(safe.path);
    patchBytes += Buffer.byteLength(change.unifiedDiff, "utf8");
    if (patchBytes > MAX_PATCH_BYTES) throw new Error("PATCH_TOO_LARGE");
    const source = sources.get(safe.path);
    if (typeof source !== "string") throw new Error("PATCH_TARGET_NOT_IN_SNAPSHOT");
    const parsed = parsePatch(change.unifiedDiff);
    if (parsed.length !== 1) throw new Error("PATCH_MUST_TARGET_ONE_FILE");
    const patch = parsed[0];
    const oldPath = normalizeProjectPath(String(patch.oldFileName || "").replace(/^a\//, ""));
    const newPath = normalizeProjectPath(String(patch.newFileName || "").replace(/^b\//, ""));
    if (!oldPath.ok || !newPath.ok || oldPath.path !== safe.path || newPath.path !== safe.path) {
      throw new Error("PATCH_PATH_MISMATCH");
    }
    if (patch.oldFileName === "/dev/null" || patch.newFileName === "/dev/null" || patch.renameFrom || patch.renameTo || patch.binary) {
      throw new Error("PATCH_OPERATION_NOT_SUPPORTED");
    }
    const result = applyPatch(source, patch, { fuzzFactor: 0 });
    if (typeof result !== "string") throw new Error("PATCH_CONTEXT_MISMATCH");
    const bytes = Buffer.byteLength(result, "utf8");
    if (bytes > MAX_FILE_BYTES) throw new Error("PATCH_RESULT_TOO_LARGE");
    prepared.push({
      path: safe.path,
      sourceDigest: sha256(source),
      resultDigest: sha256(result),
      content: result
    });
  }
  const patchDigest = sha256(canonicalJson(prepared.map(({ path, sourceDigest, resultDigest }) => ({ path, sourceDigest, resultDigest }))));
  return Object.freeze({ status: "prepared", patchDigest, files: prepared, writesPerformed: false, executionStarted: false });
}
