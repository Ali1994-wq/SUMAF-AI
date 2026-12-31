import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");

test("web search falls back to Bing RSS when DuckDuckGo has no usable results", () => {
  assert.match(source, /https:\/\/www\.bing\.com\/search\?format=rss&q=/);
  assert.match(source, /provider="Bing RSS"/);
});

test("web search does not report success when all providers return zero results", () => {
  assert.match(source, /SEARCH_NO_RESULTS/);
  assert.match(source, /if\(results\.length===0\)throw new Error/);
});

test("Bing RSS results preserve publication dates when supplied", () => {
  assert.match(source, /published_at:decode\(dateMatch\[1\]\)/);
});
