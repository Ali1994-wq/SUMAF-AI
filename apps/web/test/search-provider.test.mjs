import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const gateway = await readFile(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
const provider = await readFile(new URL("../../../supabase/functions/sumaf-ai-gateway/research-provider.mjs", import.meta.url), "utf8");

test("authenticated Gateway routes research through the shared multi-mode provider", () => {
  assert.match(gateway, /import \{ createResearchProvider \} from "\.\/research-provider\.mjs"/);
  assert.match(gateway, /researchProvider\.search\(\{query,limit,mode\}\)/);
  assert.match(gateway, /mode:\{type:"string",enum:\["general","scientific","news","historical","geographic"\]\}/);
});

test("research provider includes source metadata and dedicated news, scientific and geographic adapters", () => {
  assert.match(provider, /async function searchNews/);
  assert.match(provider, /async function searchScientific/);
  assert.match(provider, /async function searchGeographic/);
  assert.match(provider, /published_at/);
  assert.match(provider, /feed_updated_at/);
  assert.match(provider, /doi/);
  assert.match(provider, /OpenStreetMap Nominatim/);
  assert.match(provider, /safeUrl/);
});
