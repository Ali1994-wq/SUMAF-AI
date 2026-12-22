import test from "node:test";
import assert from "node:assert/strict";
import { createWebSearchProvider } from "../src/web-search-provider.mjs";

test("search returns bounded HTTPS results and strips markup", async () => {
  const fetchImpl = async (url) => {
    assert.match(String(url), /^https:\/\/html\.duckduckgo\.com\/html\//);
    return new Response(`<div class="result"><a class="result__a" href="https://example.org/page">Example <b>Page</b></a><a class="result__snippet">Useful &amp; safe excerpt</a></div>`, { status: 200 });
  };
  const result = await createWebSearchProvider({ fetchImpl }).search({ query: "test", limit: 3 });
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].title, "Example Page");
  assert.equal(result.results[0].snippet, "Useful & safe excerpt");
});

test("rejects empty or oversized queries", async () => {
  const provider = createWebSearchProvider({ fetchImpl: async () => { throw new Error("must not fetch"); } });
  await assert.rejects(() => provider.search({ query: " " }), /INVALID_SEARCH_QUERY/);
  await assert.rejects(() => provider.search({ query: "x".repeat(501) }), /INVALID_SEARCH_QUERY/);
});

test("drops non-HTTPS and duplicate results", async () => {
  const html = `<div class="result"><a class="result__a" href="http://bad.example/">Bad</a></div><div class="result"><a class="result__a" href="https://good.example/">Good</a></div><div class="result"><a class="result__a" href="https://good.example/">Duplicate</a></div>`;
  const provider = createWebSearchProvider({ fetchImpl: async () => new Response(html) });
  const result = await provider.search({ query: "test" });
  assert.deepEqual(result.results.map(item => item.title), ["Good"]);
});
