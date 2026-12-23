import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const APP_ORIGIN = (Deno.env.get("SUMAF_APP_ORIGIN") || "https://sumaf-ai.vercel.app").replace(/\/$/, "");
const CALLBACK_BASE = SUPABASE_URL.replace(/\/$/, "") + "/functions/v1/sumaf-ai-oauth/callback/";
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const auth = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const providers = new Set(["google_drive", "onedrive", "slack", "dropbox", "zoom", "spotify"]);
const scopes: Record<string, string> = {
  github: "read:user user:email repo",
  google_drive: "openid email profile https://www.googleapis.com/auth/drive.file",
  onedrive: "openid profile email offline_access https://graph.microsoft.com/Files.ReadWrite.AppFolder",
  slack: "channels:read",
  dropbox: "account_info.read files.metadata.read files.content.read",
  zoom: "user:read",
  spotify: "user-read-private user-read-email"
};
type ProviderConfig = { clientId: string; clientSecret: string; authorize: string; token: string; profile: string; publicClient: boolean };
function config(provider: string): ProviderConfig | null {
  const prefix = "SUMAF_OAUTH_" + provider.toUpperCase();
  const clientId = Deno.env.get(prefix + "_CLIENT_ID") || "";
  const clientSecret = Deno.env.get(prefix + "_CLIENT_SECRET") || "";
  const publicClient = provider === "slack" || provider === "dropbox" || provider === "zoom" || provider === "spotify";
  if (!clientId || (!publicClient && !clientSecret)) return null;
  const endpoints: Record<string, Omit<ProviderConfig, "clientId" | "clientSecret" | "publicClient">> = {
    github: { authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", profile: "https://api.github.com/user" },
    google_drive: { authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", profile: "https://www.googleapis.com/drive/v3/about?fields=user" },
    onedrive: { authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", token: "https://login.microsoftonline.com/common/oauth2/v2.0/token", profile: "https://graph.microsoft.com/v1.0/me/drive/special/approot" },
    slack: { authorize: "https://slack.com/oauth/v2/authorize", token: "https://slack.com/api/oauth.v2.access", profile: "https://slack.com/api/auth.test" },
    dropbox: { authorize: "https://www.dropbox.com/oauth2/authorize", token: "https://api.dropboxapi.com/oauth2/token", profile: "https://api.dropboxapi.com/2/users/get_current_account" },
    zoom: { authorize: "https://zoom.us/oauth/authorize", token: "https://zoom.us/oauth/token", profile: "https://api.zoom.us/v2/users/me" },
    spotify: { authorize: "https://accounts.spotify.com/authorize", token: "https://accounts.spotify.com/api/token", profile: "https://api.spotify.com/v1/me" }
  };
  const endpointsForProvider = endpoints[provider];
  return endpointsForProvider ? { clientId, clientSecret, publicClient, ...endpointsForProvider } : null;
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
function html(message: string, status = 200) {
  return new Response("<!doctype html><meta charset=utf-8><title>SUMAF AI Connect</title><main style='font:16px system-ui;max-width:560px;margin:12vh auto;padding:24px'><h2>SUMAF AI</h2><p>" + message + "</p><p>يمكنك العودة إلى نافذة SUMAF AI.</p></main>", { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" } });
}
function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function sha256(value: string) {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}
function randomToken(size = 32) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}
function bearer(req: Request) {
  return (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
}
async function isMember(userId: string, workspaceId: string) {
  const { data, error } = await admin.schema("sumaf_ai").from("memberships").select("user_id")
    .eq("user_id", userId).eq("workspace_id", workspaceId).eq("status", "active").maybeSingle();
  return !error && Boolean(data);
}
async function exchange(provider: string, cfg: ProviderConfig, code: string, verifier: string) {
  const body = new URLSearchParams({
    client_id: cfg.clientId, code, redirect_uri: CALLBACK_BASE + provider,
    grant_type: "authorization_code", code_verifier: verifier
  });
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (cfg.clientSecret) body.set("client_secret", cfg.clientSecret);
  if (provider === "dropbox" && cfg.clientSecret) {
    body.delete("client_secret");
    headers.authorization = "Basic " + btoa(cfg.clientId + ":" + cfg.clientSecret);
  }
  const response = await fetch(cfg.token, { method: "POST", headers, body, signal: AbortSignal.timeout(15000) });
  const tokens = await response.json().catch(() => ({}));
  if (!response.ok || tokens.error || typeof tokens.access_token !== "string") throw new Error("TOKEN_EXCHANGE_REJECTED");
  return tokens;
}
async function verifyProviderAccount(provider: string, cfg: ProviderConfig, accessToken: string) {
  const headers: Record<string, string> = { authorization: "Bearer " + accessToken, accept: "application/json" };
  if (provider === "slack") headers["content-type"] = "application/x-www-form-urlencoded";
  const response = await fetch(cfg.profile, {
    method: provider === "slack" ? "POST" : provider === "dropbox" ? "POST" : "GET",
    headers, body: provider === "dropbox" ? "{}" : undefined, signal: AbortSignal.timeout(12000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || (provider === "slack" && data.ok !== true)) throw new Error("PROVIDER_PROFILE_REJECTED");
  const label = provider === "github" ? data.login
    : provider === "google_drive" ? data.user?.displayName
    : provider === "onedrive" ? data.name
    : provider === "slack" ? (data.team || data.user)
    : provider === "dropbox" ? data.name?.display_name
    : provider === "zoom" ? (data.email || data.first_name)
    : provider === "spotify" ? (data.display_name || data.id) : "";
  return String(label || provider + " account").slice(0, 160);
}
async function handle(req: Request) {
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname.endsWith("/start")) {
    const token = bearer(req);
    if (!token) return json({ error: "AUTH_REQUIRED" }, 401);
    const { data: userData, error: userError } = await auth.auth.getUser(token);
    if (userError || !userData.user) return json({ error: "AUTH_REQUIRED" }, 401);
    let body: any;
    try { body = await req.json(); } catch { return json({ error: "INVALID_JSON" }, 400); }
    const provider = String(body?.provider || ""), workspaceId = String(body?.workspaceId || "");
    if (!providers.has(provider) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)) return json({ error: "INVALID_INPUT" }, 422);
    if (!await isMember(userData.user.id, workspaceId)) return json({ error: "WORKSPACE_FORBIDDEN" }, 403);
    const cfg = config(provider);
    if (!cfg) return json({ error: "OAUTH_PROVIDER_NOT_CONFIGURED", provider }, 409);
    const state = randomToken(32), verifier = randomToken(48), challenge = await sha256(verifier);
    const { error } = await admin.schema("sumaf_ai").from("oauth_transactions").insert({
      state_hash: await sha256(state), provider, user_id: userData.user.id, workspace_id: workspaceId,
      code_verifier: verifier, redirect_uri: CALLBACK_BASE + provider, frontend_origin: APP_ORIGIN
    });
    if (error) return json({ error: "OAUTH_TRANSACTION_CREATE_FAILED" }, 500);
    const authorization = new URL(cfg.authorize);
    authorization.searchParams.set("client_id", cfg.clientId);
    authorization.searchParams.set("redirect_uri", CALLBACK_BASE + provider);
    authorization.searchParams.set("response_type", "code");
    authorization.searchParams.set("scope", scopes[provider]);
    authorization.searchParams.set("state", state);
    authorization.searchParams.set("code_challenge", challenge);
    authorization.searchParams.set("code_challenge_method", "S256");
    if (provider === "google_drive") { authorization.searchParams.set("access_type", "offline"); authorization.searchParams.set("prompt", "consent"); }
    if (provider === "onedrive") authorization.searchParams.set("response_mode", "query");
    if (provider === "dropbox") authorization.searchParams.set("token_access_type", "offline");
    if (provider === "slack") authorization.searchParams.set("user_scope", "");
    return json({ ok: true, authorizationUrl: authorization.toString(), provider });
  }
  if (req.method === "GET" && url.pathname.includes("/callback/")) {
    const callbackProvider = url.pathname.split("/").filter(Boolean).at(-1) || "";
    const code = url.searchParams.get("code") || "", state = url.searchParams.get("state") || "", error = url.searchParams.get("error");
    if (error || !code || !state) return html("لم تكتمل موافقة مزود الخدمة. يمكنك العودة والمحاولة مجدداً.", 400);
    const stateHash = await sha256(state);
    const { data: tx, error: txError } = await admin.schema("sumaf_ai").from("oauth_transactions")
      .update({ consumed_at: new Date().toISOString() }).eq("state_hash", stateHash)
      .is("consumed_at", null).gt("expires_at", new Date().toISOString()).select("*").maybeSingle();
    if (txError || !tx) return html("انتهت صلاحية طلب الربط أو استُخدم مسبقاً. ابدأ عملية Connect جديدة.", 400);
    if (callbackProvider !== tx.provider || tx.redirect_uri !== CALLBACK_BASE + tx.provider) return html("رفض التحقق من مزود المصادقة المرتبط بهذه العملية.", 400);
    const cfg = config(tx.provider);
    if (!cfg) return html("لم يتم إعداد بيانات اعتماد هذا المزود على الخادم.", 503);
    try {
      const tokens = await exchange(tx.provider, cfg, code, tx.code_verifier);
      const accountLabel = await verifyProviderAccount(tx.provider, cfg, tokens.access_token);
      const { error: storeError } = await admin.schema("sumaf_ai").rpc("store_oauth_tokens", {
        p_workspace_id: tx.workspace_id, p_user_id: tx.user_id, p_provider: tx.provider,
        p_access_token: tokens.access_token, p_refresh_token: tokens.refresh_token || null,
        p_account_label: accountLabel, p_scopes: String(tokens.scope || scopes[tx.provider]).split(/[ ,]+/).filter(Boolean),
        p_expires_at: tokens.expires_in ? new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString() : null
      });
      if (storeError) throw new Error("VAULT_STORAGE_FAILED");
      return Response.redirect(tx.frontend_origin + "/?integration_oauth=connected&provider=" + encodeURIComponent(tx.provider), 303);
    } catch (error) {
      console.error("OAuth callback failed", tx.provider, String((error as Error).message || "OAUTH_ERROR"));
      return Response.redirect(tx.frontend_origin + "/?integration_oauth=failed&provider=" + encodeURIComponent(tx.provider), 303);
    }
  }
  return json({ error: "NOT_FOUND" }, 404);
}
Deno.serve(handle);
