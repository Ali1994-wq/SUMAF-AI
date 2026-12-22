import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("web workspace provides a single chat with an integrated project workbench", () => {
  const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  assert.match(source, /المحادثة/);
  assert.match(source, /مساحة العمل/);
  assert.match(source, /agents\/plan/);
  assert.match(source, /@monaco-editor\/react|Editor/);
  assert.match(styles, /\.chat-pane/);
  assert.match(styles, /\.workbench/);
  assert.match(styles, /@media\(max-width:760px\)/);
});

test("browser API configuration never references service role or provider credentials", () => {
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  assert.match(api, /VITE_SUPABASE_ANON_KEY/);
  assert.doesNotMatch(api, /SERVICE_ROLE|OPENROUTER_API_KEY/);
});
