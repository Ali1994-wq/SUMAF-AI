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
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host.includes(":")) return null;
    const octets = host.split(".");
    if (octets.length === 4 && octets.every((part) => /^\d{1,3}$/.test(part))) {
      const [a, b] = octets.map(Number);
      if (octets.some((part) => Number(part) > 255) || a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return null;
    }
    return url.toString();
  } catch { return null; }
}
function normalizeSearchUrl(value) {
  try {
    const url = new URL(value, "https://duckduckgo.com");
    if (url.hostname.endsWith("duckduckgo.com") && url.pathname.startsWith("/l/")) {
      const destination = url.searchParams.get("uddg");
      return destination ? safeUrl(destination) : null;
    }
    return safeUrl(url.toString());
  } catch { return null; }
}
function sourceFor(url) { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Unknown source"; } }
function dateParts(value) {
  const parts = value?.["date-parts"]?.[0];
  if (!Array.isArray(parts) || !parts.length) return undefined;
  const [year, month = 1, day = 1] = parts;
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
function isoDate(value) {
  if (!value || typeof value !== "string") return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
}
function readAttribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match?.[1] ?? match?.[2] ?? match?.[3];
}
function extractArticleMetadata(html) {
  let publishedAt, updatedAt, description, publisher;
  const visit = (value) => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    publishedAt ||= isoDate(value.datePublished);
    updatedAt ||= isoDate(value.dateModified);
    description ||= typeof value.description === "string" ? value.description : undefined;
    const publisherValue = Array.isArray(value.publisher) ? value.publisher[0] : value.publisher;
    publisher ||= typeof publisherValue === "string" ? publisherValue : publisherValue?.name;
    Object.values(value).forEach((child) => { if (child && typeof child === "object") visit(child); });
  };
  const scripts = html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];
  for (const script of scripts) {
    const body = script.replace(/^.*?>/s, "").replace(/<\/script>\s*$/i, "").trim();
    try { visit(JSON.parse(body)); } catch { /* malformed publisher JSON-LD is ignored */ }
  }
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const meta = new Map();
  for (const tag of tags) {
    const key = (readAttribute(tag, "property") || readAttribute(tag, "name") || readAttribute(tag, "itemprop") || "").toLowerCase();
    const content = readAttribute(tag, "content");
    if (key && content) meta.set(key, content);
  }
  publishedAt ||= isoDate(meta.get("article:published_time") || meta.get("datepublished") || meta.get("date") || meta.get("publishdate") || meta.get("pubdate"));
  updatedAt ||= isoDate(meta.get("article:modified_time") || meta.get("og:updated_time") || meta.get("datemodified") || meta.get("last-modified"));
  description ||= meta.get("og:description") || meta.get("description");
  const times = html.match(/<time\b[^>]*>/gi) || [];
  for (const tag of times) {
    const itemprop = (readAttribute(tag, "itemprop") || "").toLowerCase();
    const className = (readAttribute(tag, "class") || "").toLowerCase();
    const value = isoDate(readAttribute(tag, "datetime"));
    if (!value) continue;
    if (!publishedAt && (itemprop === "datepublished" || /publish|posted/.test(className))) publishedAt = value;
    if (!updatedAt && (itemprop === "datemodified" || /updated|modified/.test(className))) updatedAt = value;
  }
  return { publishedAt, updatedAt, description: description ? decodeXml(description).slice(0, 700) : undefined, publisher: publisher ? String(publisher).slice(0, 160) : undefined };
}
async function request(fetchImpl, url, headers, timeoutMs) {
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error("RESEARCH_UPSTREAM_" + response.status);
  return response;
}
async function searchGeneral(query, limit, fetchImpl, timeoutMs) {
  const url = "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query);
  const response = await request(fetchImpl, url, { "User-Agent": "Mozilla/5.0 (compatible; SUMAF-AI/1.0)", Accept: "text/html" }, timeoutMs);
  const html = (await response.text()).slice(0, 1_500_000);
  const blocks = html.split(/<div[^>]+class=["'][^"']*\bresult(?:\s|["'])[^"']*["'][^>]*>/i).slice(1);
  const results = [];
  for (const block of blocks) {
    const anchor = block.match(/<a\b[^>]*class=["'][^"']*\bresult__a\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const anchorTag = anchor[0];
    const rawUrl = readAttribute(anchorTag, "href");
    const resultUrl = rawUrl ? normalizeSearchUrl(decodeXml(rawUrl)) : null;
    if (!resultUrl || results.some((entry) => entry.url === resultUrl)) continue;
    const snippet = block.match(/<a\b[^>]*class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    results.push({ title: decodeXml(anchor[1]).slice(0, 240), url: resultUrl, snippet: snippet ? decodeXml(snippet[1]).slice(0, 700) : "", source: sourceFor(resultUrl) });
    if (results.length >= limit) break;
  }
  return { provider: "DuckDuckGo", results };
}
async function fetchArticleMetadata(url, fetchImpl, timeoutMs) {
  try {
    const response = await fetchImpl(url, { headers: { "User-Agent": "SUMAF-AI/1.0 (+https://sumaf-ai.vercel.app/)", Accept: "text/html,application/xhtml+xml" }, signal: AbortSignal.timeout(Math.min(timeoutMs, 8000)) });
    if (!response.ok || !(response.headers.get("content-type") || "").toLowerCase().includes("html")) return {};
    const html = (await response.text()).slice(0, 1_500_000);
    return extractArticleMetadata(html);
  } catch { return {}; }
}
async function searchNews(query, limit, fetchImpl, timeoutMs) {
  const found = await searchGeneral(query.trim() + " latest news article", limit, fetchImpl, timeoutMs);
  const candidates = found.results.filter((item) => !/(?:wikipedia|wikimedia|wikidata|britannica|encyclopedia|dictionary)\./i.test(item.source));
  const results = await Promise.all(candidates.map(async (item) => {
    const metadata = await fetchArticleMetadata(item.url, fetchImpl, timeoutMs);
    return { ...item, source: metadata.publisher || item.source, snippet: metadata.description || item.snippet,
      ...(metadata.publishedAt ? { published_at: metadata.publishedAt } : {}),
      ...(metadata.updatedAt ? { updated_at: metadata.updatedAt } : {}) };
  }));
  return { provider: "DuckDuckGo Search + publisher metadata", results };
}
async function searchScientific(query, limit, fetchImpl, timeoutMs) {
  const url = "https://api.crossref.org/works?rows=" + limit + "&filter=type:journal-article&select=DOI,title,author,publisher,URL,published,published-print,published-online,issued,type,container-title,volume,issue,page&query.bibliographic=" + encodeURIComponent(query);
  const response = await request(fetchImpl, url, { "User-Agent": "SUMAF-AI/1.0 (https://sumaf-ai.vercel.app/)", Accept: "application/json" }, timeoutMs);
  const payload = await response.json();
  const items = payload?.message?.items;
  if (!Array.isArray(items)) throw new Error("CROSSREF_RESPONSE_INVALID");
  const results = items.map((item) => {
    const title = Array.isArray(item.title) ? item.title[0] : "";
    const resultUrl = safeUrl(item.URL || (item.DOI ? "https://doi.org/" + item.DOI : ""));
    if (!title || !resultUrl) return null;
    const authors = Array.isArray(item.author) ? item.author.slice(0, 8).map((author) => [author.given, author.family].filter(Boolean).join(" ")).filter(Boolean) : [];
    const published = dateParts(item["published-online"]) || dateParts(item["published-print"]) || dateParts(item.published) || dateParts(item.issued);
    const journal = Array.isArray(item["container-title"]) ? item["container-title"][0] : "";
    const year = published?.slice(0, 4);
    const citation = [authors.length ? authors.join(", ") : undefined, year ? `(${year})` : undefined, String(title), journal, item.DOI ? `https://doi.org/${item.DOI}` : undefined].filter(Boolean).join(". ");
    return { title: String(title).slice(0, 300), url: resultUrl, snippet: [item.publisher, authors.join(", "), journal, item.type].filter(Boolean).join(" · ").slice(0, 700), source: "Crossref", citation, ...(journal ? { journal } : {}), ...(published ? { published_at: published } : {}), ...(item.DOI ? { doi: item.DOI } : {}), ...(item.type ? { publication_type: item.type } : {}) };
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
      return { query: query.trim(), mode: selectedMode, ...(await searchGeneral(adjustedQuery, count, fetchImpl, timeoutMs)) };
    }
  });
}
