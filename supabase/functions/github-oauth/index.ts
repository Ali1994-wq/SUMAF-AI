import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const CLIENT_ID = Deno.env.get("GITHUB_CLIENT_ID") || "";
const CLIENT_SECRET = Deno.env.get("GITHUB_CLIENT_SECRET") || "";
const APP_URL = "https://sumaf-ai.vercel.app/";
const CALLBACK_URL = SUPABASE_URL.replace(/\/$/, "") + "/functions/v1/github-oauth/callback";
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const authClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = {
  "access-control-allow-origin": "https://sumaf-ai.vercel.app",
  "access-control-allow-headers": "authorization, content-type, apikey, x-client-info",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-max-age": "86400",
  "vary": "origin"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function fail(status: number, code: string, message: string) {
  return json({ error: { code, message } }, status);
}
function bearer(req: Request) {
  return (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
}
function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function decodeBase64url(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
async function signState(payload: Record<string, unknown>) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(CLIENT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const encoded = base64url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded));
  return encoded + "." + base64url(new Uint8Array(signature));
}
async function verifyState(state: string) {
  const parts = state.split(".");
  if (parts.length !== 2 || parts.some(part => !part)) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(CLIENT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, decodeBase64url(parts[1]), new TextEncoder().encode(parts[0]));
  if (!valid) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64url(parts[0])));
    const now = Math.floor(Date.now() / 1000);
    if (!payload?.uid || !payload?.wid || !payload?.nonce || !Number.isInteger(payload?.exp) || payload.exp < now || payload.exp > now + 600) return null;
    return payload as { uid: string; wid: string; exp: number; nonce: string };
  } catch {
    return null;
  }
}
async function getUser(req: Request) {
  const token = bearer(req);
  if (!token) return null;
  const { data, error } = await authClient.auth.getUser(token);
  return error ? null : data.user || null;
}
async function isMember(userId: string, workspaceId: string) {
  const { data, error } = await admin.schema("sumaf_ai").from("memberships")
    .select("user_id").eq("user_id", userId).eq("workspace_id", workspaceId).eq("status", "active").maybeSingle();
  return !error && Boolean(data);
}
function redirect(status: string, reason?: string, account?: string) {
  const url = new URL(APP_URL);
  url.searchParams.set("github_oauth", status);
  if (reason) url.searchParams.set("reason", reason);
  if (account) url.searchParams.set("account", account);
  return Response.redirect(url.toString(), 303);
}
async function handle(req: Request) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(req.url);

  if (req.method === "GET" && url.pathname.endsWith("/health")) {
    return json({ ok: true, client_id_configured: Boolean(CLIENT_ID), client_secret_configured: Boolean(CLIENT_SECRET), callback_url: CALLBACK_URL });
  }

  if (req.method === "POST" && url.pathname.endsWith("/start")) {
    const user = await getUser(req);
    if (!user) return fail(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
    if (!CLIENT_ID || !CLIENT_SECRET) return fail(503, "GITHUB_OAUTH_NOT_CONFIGURED", "GitHub OAuth secrets are not configured in Supabase.");
    let body: any;
    try { body = await req.json(); } catch { return fail(400, "INVALID_JSON", "A JSON body is required."); }
    const workspaceId = String(body?.workspaceId || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId) || !await isMember(user.id, workspaceId)) {
      return fail(403, "WORKSPACE_FORBIDDEN", "Workspace access is not available.");
    }
    const now = Math.floor(Date.now() / 1000);
    const state = await signState({ uid: user.id, wid: workspaceId, iat: now, exp: now + 600, nonce: crypto.randomUUID() });
    const authorization = new URL("https://github.com/login/oauth/authorize");
    authorization.searchParams.set("client_id", CLIENT_ID);
    authorization.searchParams.set("redirect_uri", CALLBACK_URL);
    authorization.searchParams.set("scope", "read:user repo");
    authorization.searchParams.set("state", state);
    return json({ authorizationUrl: authorization.toString(), expiresIn: 600 });
  }

  if (req.method === "GET" && url.pathname.endsWith("/callback")) {
    if (url.searchParams.get("error")) return redirect("error", "authorization_denied");
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    if (!code || code.length > 512 || !state || state.length > 4096 || !CLIENT_ID || !CLIENT_SECRET) return redirect("error", "invalid_callback");
    const payload = await verifyState(state);
    if (!payload) return redirect("error", "invalid_or_expired_state");

    try {
      const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code, redirect_uri: CALLBACK_URL }),
        signal: AbortSignal.timeout(15000)
      });
      const tokenData: any = await tokenResponse.json().catch(() => ({}));
      const accessToken = typeof tokenData.access_token === "string" ? tokenData.access_token : "";
      if (!tokenResponse.ok || !accessToken) return redirect("error", "token_exchange_failed");

      const headers = { authorization: "Bearer " + accessToken, accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
      const userResponse = await fetch("https://api.github.com/user", { headers, signal: AbortSignal.timeout(12000) });
      const githubUser: any = await userResponse.json().catch(() => ({}));
      if (!userResponse.ok || !githubUser.login) return redirect("error", "github_identity_check_failed");

      const repoResponse = await fetch("https://api.github.com/user/repos?per_page=1&visibility=all&affiliation=owner,collaborator,organization_member", { headers, signal: AbortSignal.timeout(12000) });
      const repos: any = await repoResponse.json().catch(() => null);
      if (!repoResponse.ok || !Array.isArray(repos)) return redirect("error", "github_repository_access_check_failed");

      const scopes = String(tokenData.scope || "").split(/[ ,]+/).filter(Boolean);
      const { data, error } = await admin.schema("sumaf_ai").rpc("store_integration_secret", {
        p_workspace_id: payload.wid,
        p_user_id: payload.uid,
        p_provider: "github",
        p_secret: accessToken,
        p_account_label: String(githubUser.login).slice(0, 160),
        p_scopes: scopes.length ? scopes : ["read:user", "repo"]
      });
      if (error || !data) return redirect("error", "secure_storage_failed");
      return redirect("connected", undefined, String(githubUser.login));
    } catch {
      return redirect("error", "provider_connection_failed");
    }
  }

  return fail(404, "NOT_FOUND", "GitHub OAuth endpoint not found.");
}
Deno.serve(handle);
