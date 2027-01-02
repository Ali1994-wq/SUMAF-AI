import test from "node:test";
import assert from "node:assert/strict";
import { createResearchProvider } from "./research-provider.mjs";

const ddgResults = `<div class="result results_links results_links_deep"><h2><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnews.example%2Fstory&amp;rut=abc">Example headline</a></h2><a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnews.example%2Fstory">Search excerpt</a></div>`;

test("news search unwraps publisher links and extracts publication and update dates", async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes("html.duckduckgo.com")) return new Response(ddgResults, { headers: { "content-type": "text/html" } });
    assert.equal(String(url), "https://news.example/story");
    return new Response(`<html><head><meta property="article:published_time" content="2027-01-02T09:00:00Z"><script type="application/ld+json">{"@type":"NewsArticle","datePublished":"2027-01-02T09:00:00Z","dateModified":"2027-01-02T10:00:00Z","description":"Publisher summary","publisher":{"name":"Example News"}}</script></head></html>`, { headers: { "content-type": "text/html" } });
  };
  const provider = createResearchProvider({ fetchImpl });
  const result = await provider.search({ query: "latest technology news", mode: "news" });
  assert.equal(result.provider, "DuckDuckGo Search + publisher metadata");
  assert.equal(result.results[0].url, "https://news.example/story");
  assert.equal(result.results[0].source, "Example News");
  assert.equal(result.results[0].published_at, "2027-01-02T09:00:00.000Z");
  assert.equal(result.results[0].updated_at, "2027-01-02T10:00:00.000Z");
  assert.equal(result.results[0].snippet, "Publisher summary");
});

test("scientific search returns DOI, journal, publisher and publication date", async () => {
  const payload = {
    message: {
      items: [{
        title: ["Research paper"], DOI: "10.1234/example", URL: "https://doi.org/10.1234/example",
        publisher: "Example Press", author: [{ given: "A", family: "Researcher" }],
        "container-title": ["Journal of Examples"], type: "journal-article",
        published: { "date-parts": [[2024, 5, 2]] }
      }]
    }
  };
  const provider = createResearchProvider({ fetchImpl: async (url) => { assert.match(String(url), /filter=type:journal-article/); return Response.json(payload); } });
  const result = await provider.search({ query: "climate modelling", mode: "scientific" });
  assert.equal(result.results[0].doi, "10.1234/example");
  assert.equal(result.results[0].published_at, "2024-05-02T00:00:00.000Z");
  assert.equal(result.results[0].journal, "Journal of Examples");
  assert.match(result.results[0].citation, /10\.1234\/example/);
});

test("geographic search returns coordinates and an OpenStreetMap link", async () => {
  const provider = createResearchProvider({ fetchImpl: async () => Response.json([{ name: "Frankfurt", display_name: "Frankfurt am Main, Germany", lat: "50.1109", lon: "8.6821", type: "city" }]) });
  const result = await provider.search({ query: "Frankfurt", mode: "geographic" });
  assert.equal(result.results[0].latitude, 50.1109);
  assert.match(result.results[0].url, /^https:\/\/www\.openstreetmap\.org\//);
});

test("general search unwraps DuckDuckGo redirects and rejects private or unsafe URLs", async () => {
  const html = `<div class="result results_links_deep"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Farticle&amp;rut=abc">A public result</a><a class="result__snippet">A summary</a></div>`;
  const provider = createResearchProvider({ fetchImpl: async () => new Response(html, { headers: { "content-type": "text/html" } }) });
  const result = await provider.search({ query: "renewable energy", mode: "general" });
  assert.equal(result.results[0].url, "https://example.com/article");
  assert.equal(result.results[0].source, "example.com");
  const invalid = createResearchProvider({ fetchImpl: async () => Response.json({ message: { items: [{ title: ["Bad"], URL: "javascript:alert(1)" }, { title: ["Local"], URL: "https://127.0.0.1/private" }] } }) });
  const unsafe = await invalid.search({ query: "topic", mode: "scientific" });
  assert.equal(unsafe.results.length, 0);
});

test("rejects invalid queries and automatically selects scientific and news modes", async () => {
  const provider = createResearchProvider({ fetchImpl: async (url) => String(url).includes("crossref") ? Response.json({ message: { items: [] } }) : new Response("<html></html>", { headers: { "content-type": "text/html" } }) });
  await assert.rejects(() => provider.search({ query: " " }), /INVALID_SEARCH_QUERY/);
  assert.equal((await provider.search({ query: "scientific papers about solar cells" })).mode, "scientific");
  assert.equal((await provider.search({ query: "latest news about solar energy" })).mode, "news");
});
