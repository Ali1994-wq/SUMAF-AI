# Web search provider

The Gateway exposes an authenticated, workspace-scoped web search endpoint. The initial provider uses DuckDuckGo's HTML search page and returns bounded HTTPS citations (title, URL, excerpt). It does not fetch arbitrary user-supplied URLs and does not treat search snippets as verified facts.

- Query limit: 500 characters.
- Result limit: 1–8.
- Upstream timeout: 12 seconds.
- Search errors fail visibly; the assistant must not fabricate citations.
- For higher reliability, configure a dedicated search provider (e.g. Firecrawl/Tavily) behind the same interface. No API key or paid service is required by this initial adapter.

The web search endpoint is a repository capability until the Gateway deployment and chat client are connected to it.
