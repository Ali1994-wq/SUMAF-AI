import test from "node:test";
import assert from "node:assert/strict";
import { createResearchProvider } from "./research-provider.mjs";

test("news search returns source, publication date and feed update metadata", async () => {
  const rss = `<rss><channel><lastBuildDate>Fri, 02 Jan 2027 10:00:00 GMT</lastBuildDate><item><title>News item</title><link>https://news.example/story</link><description>Summary</description><pubDate>Fri, 02 Jan 2027 09:00:00 GMT</pubDate></item></channel></rss>`;
  const provider = createResearchProvider({ fetchImpl: async (url) => { assert.match(String(url), /format=rss/); return new Response(rss); } });
  const result = await provider.search({ query: "latest science news", mode: "news" });
  assert.equal(result.results[0].source, "news.example");
  assert.equal(result.results[0].published_at, "2027-01-02T09:00:00.000Z");
  assert.equal(result.results[0].feed_updated_at, "2027-01-02T10:00:00.000Z");
});

test("scientific search returns DOI, publisher and publication date", async () => {
  const payload = { message: { items: [{ title: ["Research paper"], DOI: "10.1234/example", URL: "https://doi.org/10.1234/example", publisher: "Example Press", author: [{ given: "A", family: "Researcher" }], published: { "date-parts": [[2024, 5, 2]] } }] } };
  const provider = createResearchProvider({ fetchImpl: async (url) => { assert.match(String(url), /api.crossref.org/); return Response.json(payload); } });
  const result = await provider.search({ query: "climate modelling", mode: "scientific" });
  assert.equal(result.results[0].doi, "10.1234/example");
  assert.equal(result.results[0].published_at, "2024-05-02T00:00:00.000Z");
  assert.match(result.results[0].snippet, /Example Press/);
});

test("geographic search returns coordinates and an OpenStreetMap link", async () => {
  const provider = createResearchProvider({ fetchImpl: async () => Response.json([{ name: "Frankfurt", display_name: "Frankfurt am Main, Germany", lat: "50.1109", lon: "8.6821", type: "city" }]) });
  const result = await provider.search({ query: "Frankfurt", mode: "geographic" });
  assert.equal(result.results[0].latitude, 50.1109);
  assert.match(result.results[0].url, /^https:\/\/www\.openstreetmap\.org\//);
});

test("rejects unsafe URLs and invalid queries", async () => {
  const provider = createResearchProvider({ fetchImpl: async () => Response.json({ message: { items: [{ title: ["Bad"], URL: "javascript:alert(1)" }] } }) });
  await assert.rejects(() => provider.search({ query: " " }), /INVALID_SEARCH_QUERY/);
  const result = await provider.search({ query: "topic", mode: "scientific" });
  assert.equal(result.results.length, 0);
});

test("automatically selects scientific and news modes from clear query wording", async () => {
  const scientific = createResearchProvider({ fetchImpl: async () => Response.json({ message: { items: [] } }) });
  const news = createResearchProvider({ fetchImpl: async () => new Response("<rss><channel></channel></rss>") });
  assert.equal((await scientific.search({ query: "scientific papers about solar cells" })).mode, "scientific");
  assert.equal((await news.search({ query: "latest news about solar energy" })).mode, "news");
});
