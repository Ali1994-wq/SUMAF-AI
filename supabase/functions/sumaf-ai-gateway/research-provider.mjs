const MAX_QUERY_CHARS = 500;
const MAX_RESULTS = 8;
const MODES = new Set(["general", "news", "scientific", "historical", "geographic"]);
function inferMode(query) {
  if (/\b(news|headlines|breaking|latest updates)\b|أخبار|آخر الأخبار|أحدث الأخبار|مستجدات/i.test(query)) return "news";
  if (/\b(scientific|academic|scholarly|papers?|studies|doi|citations?)\b|علمي|علمية|أكاديمي|أكاديمية|أبحاث علمية|دراسات/i.test(query)) return "scientific";
  if (/\b(historical|history|timeline|primary sources)\b|تاريخي|تاريخية|التاريخ|تسلسل زمني/i.test(query)) return "historical";
  if (/\b(geographic|geography|map|maps|coordinates|location)\b|جغرافي|جغرافيا|خريطة|خرائط|إحداثيات|موقع جغرافي/i.test(query)) return "geographic";
  return "general";
}

function decodeXml(value = "") {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ").trim();
}
function safeUrl(value) {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null; }
  catch { return null; }
}
function sourceFor(url) { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Unknown source"; } }
function dateParts(value) {
  const parts = value?.["date-parts"]?.[0];
  if (!Array.isArray(parts) || !parts.length) return undefined;
  const [year, month = 1, day = 1] = parts;
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
async function request(fetchImpl, url, headers, timeoutMs) {
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error("RESEARCH_UPSTREAM_" + response.status);
  return response;
}
async function searchNews(query, limit, fetchImpl, timeoutMs) {
  const url = "https://www.bing.com/search?format=rss&q=" + encodeURIComponent(query);
  const response = await request(fetchImpl, url, { "User-Agent": "SUMAF-AI/1.0", Accept: "application/rss+xml, application/xml, text/xml" }, timeoutMs);
  const xml = (await response.text()).slice(0, 1_000_000);
  const channel = xml.match(/<channel\b[\s\S]*?<\/channel>/i)?.[0] || xml;
  const updated = channel.match(/<lastBuildDate>([\s\S]*?)<\/lastBuildDate>/i)?.[1];
  const items = channel.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const results = [];
  for (const item of items) {
    const title = decodeXml(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
    const rawUrl = decodeXml(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "");
    const resultUrl = safeUrl(rawUrl);
    if (!title || !resultUrl || results.some((entry) => entry.url === resultUrl)) continue;
    const published = decodeXml(item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "");
    results.push({ title: title.slice(0, 240), url: resultUrl,
      snippet: decodeXml(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "").slice(0, 700),
      source: sourceFor(resultUrl), ...(published && !Number.isNaN(Date.parse(published)) ? { published_at: new Date(published).toISOString() } : {}),
      ...(updated && !Number.isNaN(Date.parse(decodeXml(updated))) ? { feed_updated_at: new Date(decodeXml(updated)).toISOString() } : {}) });
    if (results.length >= limit) break;
  }
  return { provider: "Bing News RSS", results };
}
async function searchScientific(query, limit, fetchImpl, timeoutMs) {
  const url = "https://api.crossref.org/works?rows=" + limit + "&select=DOI,title,author,publisher,URL,published,published-print,published-online,issued,type&query.bibliographic=" + encodeURIComponent(query);
  const response = await request(fetchImpl, url, { "User-Agent": "SUMAF-AI/1.0 (mailto:research@sumaf-ai.app)", Accept: "application/json" }, timeoutMs);
  const payload = await response.json();
  const items = payload?.message?.items;
  if (!Array.isArray(items)) throw new Error("CROSSREF_RESPONSE_INVALID");
  const results = items.map((item) => {
    const title = Array.isArray(item.title) ? item.title[0] : "";
    const resultUrl = safeUrl(item.URL || (item.DOI ? "https://doi.org/" + item.DOI : ""));
    if (!title || !resultUrl) return null;
    const authors = Array.isArray(item.author) ? item.author.slice(0, 8).map((author) => [author.given, author.family].filter(Boolean).join(" ")).filter(Boolean) : [];
    const published = dateParts(item["published-online"]) || dateParts(item["published-print"]) || dateParts(item.published) || dateParts(item.issued);
    return { title: String(title).slice(0, 300), url: resultUrl, snippet: [item.publisher, authors.join(", "), item.type].filter(Boolean).join(" · ").slice(0, 700), source: "Crossref", ...(published ? { published_at: published } : {}), ...(item.DOI ? { doi: item.DOI } : {}), ...(item.type ? { publication_type: item.type } : {}) };
  }).filter(Boolean);
  return { provider: "Crossref", results };
}
async function searchGeographic(query, limit, fetchImpl, timeoutMs) {
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=" + limit + "&q=" + encodeURIComponent(query);
  const response = await request(fetchImpl, url, { "User-Agent": "SUMAF-AI/1.0 geographic search", Accept: "application/json" }, timeoutMs);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error("NOMINATIM_RESPONSE_INVALID");
  const results = rows.map((row) => {
    const latitude = Number(row.lat), longitude = Number(row.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !row.display_name) return null;
    const mapUrl = "https://www.openstreetmap.org/?mlat=" + latitude + "&mlon=" + longitude + "#map=12/" + latitude + "/" + longitude;
    return { title: String(row.name || row.display_name).slice(0, 240), url: mapUrl, snippet: String(row.display_name).slice(0, 700), source: "OpenStreetMap / Nominatim", latitude, longitude, category: row.type || row.class || "place", ...(row.address ? { address: row.address } : {}) };
  }).filter(Boolean);
  return { provider: "OpenStreetMap Nominatim", results };
}
async function searchGeneral(query, limit, fetchImpl, timeoutMs) {
  const url = "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query);
  const response = await request(fetchImpl, url, { "User-Agent": "Mozilla/5.0 (compatible; SUMAF-AI/1.0)", Accept: "text/html" }, timeoutMs);
  const html = (await response.text()).slice(0, 1_500_000);
  const results = [];
  const blocks = html.split(/<div[^>]+class=["'][^"']*result[^"']*["'][^>]*>/i).slice(1);
  for (const block of blocks) {
    const match = block.match(/<a[^>]+class=["'][^"']*result__a[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i)
      || block.match(/<a[^>]+href=["']([^"']+)["'][^>]+class=["'][^"']*result__a[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!match) continue;
    const resultUrl = safeUrl(decodeXml(match[1]));
    if (!resultUrl || results.some((entry) => entry.url === resultUrl)) continue;
    const snippet = block.match(/<(?:a|div)[^>]+class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div)>/i);
    results.push({ title: decodeXml(match[2]).slice(0, 240), url: resultUrl, snippet: snippet ? decodeXml(snippet[1]).slice(0, 700) : "", source: sourceFor(resultUrl) });
    if (results.length >= limit) break;
  }
  return { provider: "DuckDuckGo", results };
}
export function createResearchProvider({ fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  return Object.freeze({
    async search({ query, limit = 5, mode = "general" }) {
      if (typeof query !== "string" || !query.trim() || query.length > MAX_QUERY_CHARS) throw new Error("INVALID_SEARCH_QUERY");
      const count = Math.max(1, Math.min(MAX_RESULTS, Number.isInteger(limit) ? limit : 5));
      const selectedMode = mode === "general" ? inferMode(query.trim()) : (MODES.has(mode) ? mode : "general");
      if (selectedMode === "news") return { query: query.trim(), mode: selectedMode, ...(await searchNews(query.trim(), count, fetchImpl, timeoutMs)) };
      if (selectedMode === "scientific") return { query: query.trim(), mode: selectedMode, ...(await searchScientific(query.trim(), count, fetchImpl, timeoutMs)) };
      if (selectedMode === "geographic") return { query: query.trim(), mode: selectedMode, ...(await searchGeographic(query.trim(), count, fetchImpl, timeoutMs)) };
      const adjustedQuery = selectedMode === "historical" ? query.trim() + " historical sources chronology primary sources" : query.trim();
      try { return { query: query.trim(), mode: selectedMode, ...(await searchGeneral(adjustedQuery, count, fetchImpl, timeoutMs)) }; }
      catch (error) {
        if (selectedMode !== "general" && selectedMode !== "historical") throw error;
        return { query: query.trim(), mode: selectedMode, ...(await searchNews(adjustedQuery, count, fetchImpl, timeoutMs)) };
      }
    }
  });
}
