import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("workspace connects to existing SUMAF schema and provides integrated chat and IDE", () => {
  const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  assert.match(source, /المحادثة/);
  assert.match(source, /مساحة العمل/);
  assert.match(source, /\/inference/);
  assert.match(source, /conversation_messages/);
  assert.match(source, /project_files/);
  assert.match(source, /sandbox="allow-scripts"/);
  assert.match(source, /activeWorkTab/);
  assert.match(source, /importProjectFiles/);
  assert.match(source, /fileInputRef\.current\?\.click\(\)/);
  assert.match(source, /Terminal غير متصل/);
  assert.match(source, /disabled title="يتطلب ربط Runtime آمن/);
  assert.match(source, /إنشاء مشروع/);
  assert.match(api, /schema\("sumaf_ai"\)/);
  assert.match(api, /fetchPublicRepoSnapshot/);
  assert.match(styles, /\.chat-pane/);
  assert.match(styles, /\.workbench/);
  assert.match(styles, /\.save-file-button/);
  assert.match(styles, /@media\(max-width:760px\)/);
});

test("browser API configuration never references service role or provider credentials", () => {
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  assert.match(api, /VITE_SUPABASE_ANON_KEY/);
  assert.doesNotMatch(api, /SERVICE_ROLE|OPENROUTER_API_KEY/);
});
