export default {
  async fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405, headers: { "Allow": "GET, HEAD" } });
    const incoming = new URL(request.url);
    const path = incoming.pathname === "/" ? "/index.html" : incoming.pathname;
    const segments = path.split("/");
    if (segments.some((part) => part === "." || part === ".." || part.includes("\\"))) return new Response("Bad Request", { status: 400 });
    const upstreamUrl = "https://github.com/Ali1994-wq/SUMAF-AI/raw/refs/heads/gh-pages" + path + "?sumaf_build=c082328eb7b2b6f5a97083940c5ba75e79f2b511";
    const upstream = await fetch(upstreamUrl, { method: request.method, headers: { "Accept": "*/*", "User-Agent": "SUMAF-AI-Static-Edge/1.0" }, redirect: "follow", cf: { cacheTtl: 0, cacheEverything: false } });
    if (!upstream.ok) return new Response(upstream.status === 404 ? "Not Found" : "Upstream Unavailable", { status: upstream.status });
    const headers = new Headers(upstream.headers);
    const lower = path.toLowerCase();
    if (lower.endsWith(".html")) headers.set("Content-Type", "text/html; charset=utf-8");
    else if (lower.endsWith(".js")) headers.set("Content-Type", "text/javascript; charset=utf-8");
    else if (lower.endsWith(".css")) headers.set("Content-Type", "text/css; charset=utf-8");
    else if (lower.endsWith(".json")) headers.set("Content-Type", "application/json; charset=utf-8");
    else if (lower.endsWith(".svg")) headers.set("Content-Type", "image/svg+xml");
    else if (lower.endsWith(".woff2")) headers.set("Content-Type", "font/woff2");
    headers.set("Cache-Control", lower.endsWith(".html") ? "no-store" : "public, max-age=31536000, immutable");
    headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' http://127.0.0.1:8369 http://localhost:8369 https://bafggqlzhykdjejvbcko.supabase.co wss://bafggqlzhykdjejvbcko.supabase.co https://api.github.com https://cdn.jsdelivr.net https://tessdata.projectnaptha.com https://huggingface.co https://*.huggingface.co https://*.hf.co; img-src 'self' data: blob: https:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("x-sumaf-edge-proxy", "cloudflare-worker");
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  }
};