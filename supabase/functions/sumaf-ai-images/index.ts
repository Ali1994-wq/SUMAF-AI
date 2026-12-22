import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const OPENROUTER_KEY = Deno.env.get("OPENROUTER_API_KEY") || "";
const BUCKET = "sumaf-ai-media";
const MODEL = "bytedance-seed/seedream-4.5";
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const auth = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-max-age": "86400" };
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }); }
function error(status: number, code: string, message: string) { return json({ error: { code, message } }, status); }
function bearer(req: Request) { return (req.headers.get("authorization") || "").match(/^Bearer\\s+(.+)$/i)?.[1] || ""; }
function uuid(v: unknown) { return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v); }
async function userFrom(req: Request) { const token = bearer(req); if (!token) return null; const { data, error } = await auth.auth.getUser(token); return error ? null : data.user || null; }
async function isMember(userId: string, workspaceId: string) {
  const { data, error } = await admin.schema("sumaf_ai").from("memberships").select("role").eq("user_id", userId).eq("workspace_id", workspaceId).eq("status", "active").maybeSingle();
  if (error || !data) return false;
  const { data: workspace, error: workspaceError } = await admin.schema("sumaf_ai").from("workspaces").select("id").eq("id", workspaceId).maybeSingle();
  return !workspaceError && Boolean(workspace);
}
async function validProject(workspaceId: string, projectId: string) {
  const { data } = await admin.schema("sumaf_ai").from("projects").select("id").eq("id", projectId).eq("workspace_id", workspaceId).maybeSingle();
  return Boolean(data);
}
async function searchWikimedia(query: string) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({ action: "query", generator: "search", gsrsearch: query, gsrnamespace: "6", gsrlimit: "12", prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: "640", format: "json", origin: "*" }).toString();
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "SUMAF-AI/1.0 (image search)" }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("WIKIMEDIA_SEARCH_" + response.status);
  const payload = await response.json();
  const pages = Object.values(payload?.query?.pages || {}) as any[];
  return pages.flatMap((page: any) => {
    const info = page?.imageinfo?.[0]; if (!info?.thumburl || !info?.descriptionurl) return [];
    try {
      const imageUrl = new URL(info.thumburl), pageUrl = new URL(info.descriptionurl);
      if (imageUrl.protocol !== "https:" || pageUrl.protocol !== "https:") return [];
      const meta = info.extmetadata || {};
      return [{ title: String(page.title || "Wikimedia image").replace(/^File:/, "").slice(0, 180), imageUrl: imageUrl.toString(), pageUrl: pageUrl.toString(), creator: String(meta.Artist?.value || "").replace(/<[^>]*>/g, "").slice(0, 120), license: String(meta.LicenseShortName?.value || "See source page").slice(0, 40), licenseUrl: String(meta.LicenseUrl?.value || "").slice(0, 300) }];
    } catch { return []; }
  });
}
async function searchImages(req: Request) {
  const user = await userFrom(req); if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  let body: any; try { body = await req.json(); } catch { return error(400, "INVALID_JSON", "A JSON request body is required."); }
  const workspaceId = String(body?.workspaceId || "");
  const query = typeof body?.query === "string" ? body.query.trim() : "";
  if (!uuid(workspaceId) || query.length < 2 || query.length > 200) return error(400, "INVALID_IMAGE_SEARCH", "A valid workspaceId and query (2–200 characters) are required.");
  if (!await isMember(user.id, workspaceId)) return error(403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
  try {
    const response = await fetch("https://api.openverse.org/v1/images/?q=" + encodeURIComponent(query) + "&page_size=12", { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    if (response.ok) {
      const payload = await response.json();
      const results = (Array.isArray(payload?.results) ? payload.results : []).flatMap((item: any) => {
        try {
          const imageUrl = new URL(item.thumbnail || item.url), pageUrl = new URL(item.foreign_landing_url);
          if (imageUrl.protocol !== "https:" || pageUrl.protocol !== "https:") return [];
          return [{ title: String(item.title || "Image").slice(0, 180), imageUrl: imageUrl.toString(), pageUrl: pageUrl.toString(), creator: String(item.creator || "").slice(0, 120), license: String(item.license || "").slice(0, 40), licenseUrl: String(item.license_url || "").slice(0, 300) }];
        } catch { return []; }
      });
      if (results.length) return json({ provider: "Openverse", results });
    }
  } catch { /* Use Wikimedia Commons as the independent fallback. */ }
  try {
    const results = await searchWikimedia(query);
    return json({ provider: "Wikimedia Commons", results });
  } catch {
    return error(502, "IMAGE_SEARCH_UPSTREAM_FAILED", "Openverse and Wikimedia image search are temporarily unavailable.");
  }
}
async function generateImage(req: Request) {
  const user = await userFrom(req); if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  if (!OPENROUTER_KEY) return error(503, "IMAGE_PROVIDER_NOT_CONFIGURED", "Image generation is not activated. Configure OPENROUTER_API_KEY in the Supabase Edge Function secrets.");
  let body: any; try { body = await req.json(); } catch { return error(400, "INVALID_JSON", "A JSON request body is required."); }
  const workspaceId = String(body?.workspaceId || ""), projectId = String(body?.projectId || "");
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!uuid(workspaceId) || !uuid(projectId) || prompt.length < 8 || prompt.length > 4000) return error(400, "INVALID_IMAGE_REQUEST", "A valid workspaceId, projectId and prompt (8–4,000 characters) are required.");
  if (body?.confirmCost !== true) return error(402, "COST_CONFIRMATION_REQUIRED", "Confirm the provider charge before generating an image.");
  if (!await isMember(user.id, workspaceId)) return error(403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
  if (!await validProject(workspaceId, projectId)) return error(404, "PROJECT_NOT_FOUND", "Project was not found in this workspace.");
  const response = await fetch("https://openrouter.ai/api/v1/images", {
    method: "POST",
    headers: { authorization: "Bearer " + OPENROUTER_KEY, "content-type": "application/json", "http-referer": "https://sumaf-ai-site.am6616097.workers.dev/", "x-title": "SUMAF AI Image Studio" },
    body: JSON.stringify({ model: MODEL, prompt }),
    signal: AbortSignal.timeout(120000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("openrouter_image_failed", { status: response.status, message: String(payload?.error?.message || "").slice(0, 300) });
    return error(502, "IMAGE_PROVIDER_FAILED", "The image provider rejected the request. Check the OpenRouter account balance and model availability.");
  }
  const encoded = payload?.data?.[0]?.b64_json;
  if (typeof encoded !== "string" || !encoded.length || encoded.length > 24_000_000) return error(502, "IMAGE_OUTPUT_INVALID", "The image provider returned an invalid or oversized image.");
  const mediaType = ["image/png", "image/jpeg", "image/webp"].includes(payload?.data?.[0]?.media_type) ? payload.data[0].media_type : "image/png";
  let bytes: Uint8Array;
  try { const binary = atob(encoded); bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i); } catch { return error(502, "IMAGE_OUTPUT_INVALID", "The generated image could not be decoded."); }
  const ext = mediaType === "image/jpeg" ? "jpg" : mediaType === "image/webp" ? "webp" : "png";
  const path = workspaceId + "/" + projectId + "/" + crypto.randomUUID() + "/generated." + ext;
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, new Blob([bytes], { type: mediaType }), { contentType: mediaType, upsert: false });
  if (uploadError) return error(502, "IMAGE_STORAGE_FAILED", "The generated image could not be saved to private storage.");
  const { data: signed, error: signedError } = await admin.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (signedError || !signed?.signedUrl) return error(502, "IMAGE_URL_FAILED", "A temporary image URL could not be created.");
  return json({ imageUrl: signed.signedUrl, storagePath: path, mediaType, model: MODEL, costUsd: payload?.usage?.cost ?? null }, 201);
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const path = new URL(req.url).pathname.split("/").filter(Boolean).at(-1);
  try {
    if (req.method === "GET" && path === "health") return json({ status: "ok", service: "sumaf-ai-images", imageSearch: "openverse", imageGenerationConfigured: Boolean(OPENROUTER_KEY), model: MODEL });
    if (req.method === "POST" && path === "search") return await searchImages(req);
    if (req.method === "POST" && path === "generate") return await generateImage(req);
    return error(404, "NOT_FOUND", "Route not found.");
  } catch (e) {
    console.error("sumaf_ai_images_error", e instanceof Error ? e.message : "unknown");
    return error(500, "IMAGE_API_ERROR", "The image service request failed.");
  }
});
