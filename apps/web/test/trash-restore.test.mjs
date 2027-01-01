import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("trash supports searching, refreshing, and restoring archived chats and projects", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");

  assert.match(app, /async function loadTrash\(/);
  assert.match(app, /not\("deleted_at","is",null\)/);
  assert.match(app, /async function restoreDeletedItem\(/);
  assert.match(app, /p_restore:true/);
  assert.match(app, /setHistoryItems\(items=>\[restored\.data/);
  assert.match(app, /const latest=await loadProjects\(client,workspaceId\)/);
  assert.match(app, /ابحث في المحذوفات/);
  assert.match(app, /onClick=\{\(\)=>void loadTrash\(\)\}/);
  assert.match(app, /onClick=\{\(\)=>void restoreDeletedItem\(item\)\}/);
  assert.match(styles, /\.trash-toolbar/);
  assert.match(styles, /\.trash-count/);
});

test("trash restore remains a reversible archive operation, not a hard delete", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const start = app.indexOf("async function restoreDeletedItem");
  const end = app.indexOf("async function addConversationToProject", start);
  assert.ok(start >= 0 && end > start);
  const restore = app.slice(start, end);
  assert.match(restore, /manage_deleted_item/);
  assert.match(restore, /p_restore:true/);
  assert.doesNotMatch(restore, /\.delete\(/);
});
