const SEARCH_ENDPOINT = "https://html.duckduckgo.com/html/";
const MAX_QUERY_CHARS = 500;
const MAX_RESULTS = 8;

function decodeHtml(value) {
  return value.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#x27;|&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">");
}
function stripTags(value) {
  return decodeHtml(value.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim());
}
function safeResultUrl(raw) {
  try {
    const url = new URL(decodeHtml(raw));
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    if (url.hostname === "duckduckgo.com" && url.pathname.startsWith("/l/")) {
      const target = url.searchParams.get("uddg");
      if (target) return safeResultUrl(decodeURIComponent(target));
    }
    return url.toString();
  } catch { return null; }
}
export function createWebSearchProvider({ fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  return Object.freeze({
    async search({ query, limit = 5 }) {
      if (typeof query !== "string" || !query.trim() || query.length > MAX_QUERY_CHARS) throw new Error("INVALID_SEARCH_QUERY");
      const count = Math.max(1, Math.min(MAX_RESULTS, Number.isInteger(limit) ? limit : 5));
      const response = await fetchImpl(SEARCH_ENDPOINT + "?q=" + encodeURIComponent(query.trim()), {
        headers: { "user-agent": "SUMAF-AI/1.0 (+https://github.com/Ali1994-wq/SUMAF-AI)", "accept": "text/html" },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) throw new Error("WEB_SEARCH_UPSTREAM_" + response.status);
      const html = (await response.text()).slice(0, 1_500_000);
      const results = [];
      const blocks = html.split(/<div[^>]+class=["'][^"']*result[^"']*["'][^>]*>/i).slice(1);
      for (const block of blocks) {
        const link = block.match(/<a[^>]+class=["'][^"']*result__a[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i)
          || block.match(/<a[^>]+href=["']([^"']+)["'][^>]+class=["'][^"']*result__a[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
        if (!link) continue;
        const url = safeResultUrl(link[1]);
        if (!url || results.some(item => item.url === url)) continue;
        const snippet = block.match(/<(?:a|div)[^>]+class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div)>/i);
        results.push({ title: stripTags(link[2]).slice(0, 240), url, snippet: snippet ? stripTags(snippet[1]).slice(0, 700) : "" });
        if (results.length >= count) break;
      }
      return { query: query.trim(), provider: "DuckDuckGo HTML", results };
    }
  });
}
