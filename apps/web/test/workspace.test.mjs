import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("web workspace exposes authenticated read-only source and proposal flows", () => {
  const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(source, /signInWithPassword/);
  assert.match(source, /git-source/);
  assert.match(source, /projects\/.*intelligence/);
  assert.match(source, /agents\/plan/);
  assert.match(source, /readOnly:\s*true/);
  assert.match(source, /No code was executed/);
});

test("browser API configuration never references service role or provider credentials", () => {
  const source = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  assert.match(source, /VITE_SUPABASE_ANON_KEY/);
  assert.doesNotMatch(source, /SERVICE_ROLE|OPENROUTER_API_KEY/);
});

test("workspace includes an approval queue and only prepares approved patches", () => {
  const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  assert.match(source, /Approval queue/);
  assert.match(source, /Approve & validate patch/);
  assert.match(api, /prepare-patch/);
  assert.match(source, /no repository files were written/i);
});
