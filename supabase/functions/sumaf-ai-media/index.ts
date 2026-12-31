import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const RUNWAY_KEY = Deno.env.get("RUNWAYML_API_SECRET") || "";
const MEDIA_BUCKET = "sumaf-ai-media";
const RUNWAY_VERSION = "2024-11-06";
const VIDEO_PRICE_PER_SECOND_USD = 0.094;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const authClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-max-age": "86400"
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function error(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return json({ error: { code, message }, ...extra }, status);
}
function bearer(req: Request) {
  return (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
}
function validUuid(value: unknown) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
async function userFrom(req: Request) {
  const token = bearer(req);
  if (!token) return null;
  const { data, error: authError } = await authClient.auth.getUser(token);
  return authError ? null : data.user || null;
}
async function member(userId: string, workspaceId: string) {
  const { data, error: membershipError } = await admin.schema("sumaf_ai").from("memberships")
    .select("role,status").eq("user_id", userId).eq("workspace_id", workspaceId).eq("status", "active").maybeSingle();
  if (membershipError || !data) return null;
  const { data: workspace } = await admin.schema("sumaf_ai").from("workspaces").select("id").eq("id", workspaceId).maybeSingle();
  return workspace ? data : null;
}
function runwayHeaders() {
  return { authorization: "Bearer " + RUNWAY_KEY, "content-type": "application/json", "X-Runway-Version": RUNWAY_VERSION };
}
async function createVideo(req: Request) {
  const user = await userFrom(req);
  if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  if (!RUNWAY_KEY) return error(503, "VIDEO_PROVIDER_NOT_CONFIGURED", "Video generation is prepared but not activated. Add RUNWAYML_API_SECRET in the Supabase Edge Function secrets.");
  let body: any;
  try { body = await req.json(); } catch { return error(400, "INVALID_JSON", "A JSON request body is required."); }
  const workspaceId = String(body?.workspaceId || "");
  const projectId = String(body?.projectId || "");
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  const duration = Number(body?.durationSeconds);
  const ratio = String(body?.ratio || "1280:720");
  if (!validUuid(workspaceId) || !validUuid(projectId) || prompt.length < 8 || prompt.length > 11000 ||
      !Number.isInteger(duration) || duration < 3 || duration > 20 ||
      !["1280:720","720:1280","960:960","1464:628"].includes(ratio)) {
    return error(400, "INVALID_VIDEO_REQUEST", "Workspace, project, prompt (8–11,000 chars), duration (3–20 seconds), and supported ratio are required.");
  }
  const estimate = Number((duration * VIDEO_PRICE_PER_SECOND_USD).toFixed(4));
  if (body?.confirmCost !== true) {
    return error(402, "COST_CONFIRMATION_REQUIRED", "Explicit confirmation of the estimated provider cost is required.", { estimatedCostUsd: estimate, currency: "USD" });
  }
  const membership = await member(user.id, workspaceId);
  if (!membership) return error(403, "WORKSPACE_FORBIDDEN", "Active SUMAF AI workspace membership is required.");
  const { data: project, error: projectError } = await admin.schema("sumaf_ai").from("projects")
    .select("id,workspace_id").eq("id", projectId).eq("workspace_id", workspaceId).maybeSingle();
  if (projectError || !project) return error(404, "PROJECT_NOT_FOUND", "Project was not found in this workspace.");

  const { data: job, error: insertError } = await admin.schema("sumaf_ai").from("video_generation_jobs").insert({
    workspace_id: workspaceId, project_id: projectId, created_by: user.id,
    provider: "runway", model: "kling_4_flash", prompt, duration_seconds: duration,
    ratio, status: "submitted", estimated_cost_usd: estimate
  }).select("*").single();
  if (insertError || !job) return error(500, "VIDEO_JOB_CREATE_FAILED", "Video generation job could not be saved.");

  try {
    const response = await fetch("https://api.dev.runwayml.com/v1/text_to_video", {
      method: "POST", headers: runwayHeaders(),
      body: JSON.stringify({ model: "kling_4_flash", promptText: prompt, ratio, duration })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || typeof result?.id !== "string") {
      await admin.schema("sumaf_ai").from("video_generation_jobs").update({
        status: "failed", error_code: "RUNWAY_SUBMISSION_FAILED",
        diagnostics: String(result?.error?.message || result?.message || "Provider rejected the generation request.").slice(0, 1000),
        finished_at: new Date().toISOString(), updated_at: new Date().toISOString()
      }).eq("id", job.id);
      return error(502, "VIDEO_PROVIDER_REJECTED", "The video provider did not accept the request.");
    }
    const { data: updated, error: updateError } = await admin.schema("sumaf_ai").from("video_generation_jobs")
      .update({ provider_task_id: result.id, updated_at: new Date().toISOString() })
      .eq("id", job.id).select("*").single();
    if (updateError) return error(500, "VIDEO_TASK_SAVE_FAILED", "Provider task was created but its reference could not be saved.");
    return json({ job: updated, estimatedCostUsd: estimate, currency: "USD", message: "تم إرسال طلب الفيديو إلى مزود التوليد." }, 201);
  } catch {
    await admin.schema("sumaf_ai").from("video_generation_jobs").update({
      status: "failed", error_code: "VIDEO_PROVIDER_UNREACHABLE",
      diagnostics: "Could not reach the video provider.", finished_at: new Date().toISOString()
    }).eq("id", job.id);
    return error(502, "VIDEO_PROVIDER_UNREACHABLE", "The video provider could not be reached.");
  }
}
async function getVideo(req: Request, id: string) {
  const user = await userFrom(req);
  if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  if (!validUuid(id)) return error(400, "INVALID_VIDEO_ID", "Video job id is invalid.");
  const { data: job, error: readError } = await admin.schema("sumaf_ai").from("video_generation_jobs").select("*").eq("id", id).maybeSingle();
  if (readError || !job) return error(404, "VIDEO_NOT_FOUND", "Video job was not found.");
  const membership = await member(user.id, job.workspace_id);
  if (!membership || (job.created_by !== user.id && !["owner","admin"].includes(membership.role))) {
    return error(403, "VIDEO_FORBIDDEN", "You cannot access this video job.");
  }
  if (job.status !== "succeeded" && job.status !== "failed" && job.provider_task_id && RUNWAY_KEY) {
    try {
      const response = await fetch("https://api.dev.runwayml.com/v1/tasks/" + encodeURIComponent(job.provider_task_id), {
        headers: runwayHeaders(), redirect: "error"
      });
      const task = await response.json().catch(() => ({}));
      if (!response.ok) return error(502, "VIDEO_STATUS_PROVIDER_FAILED", "The provider status could not be retrieved.");
      if (task.status === "FAILED" || task.status === "CANCELED") {
        await admin.schema("sumaf_ai").from("video_generation_jobs").update({
          status: "failed", error_code: String(task.failureCode || task.status).slice(0,100),
          diagnostics: String(task.failure || "Video generation did not complete.").slice(0,1000),
          actual_cost_credits: task.cost?.credits ?? null,
          finished_at: new Date().toISOString(), updated_at: new Date().toISOString()
        }).eq("id", job.id);
      } else if (task.status === "SUCCEEDED" && Array.isArray(task.output) && typeof task.output[0] === "string") {
        const outputUrl = new URL(task.output[0]);
        if (outputUrl.protocol !== "https:" || !outputUrl.hostname.endsWith(".cloudfront.net") || outputUrl.username || outputUrl.password) {
          return error(502, "VIDEO_OUTPUT_HOST_REJECTED", "The provider returned an unsupported output host.");
        }
        const mediaResponse = await fetch(outputUrl, { redirect: "error" });
        const contentLength = Number(mediaResponse.headers.get("content-length") || "0");
        const contentType = mediaResponse.headers.get("content-type") || "";
        if (!mediaResponse.ok || !contentType.toLowerCase().includes("video/") || (contentLength && contentLength > MAX_VIDEO_BYTES)) {
          return error(502, "VIDEO_OUTPUT_INVALID", "The generated video output is not a supported file or exceeds 200 MiB.");
        }
        const bytes = await mediaResponse.arrayBuffer();
        if (!bytes.byteLength || bytes.byteLength > MAX_VIDEO_BYTES) return error(413, "VIDEO_OUTPUT_TOO_LARGE", "Generated video exceeds 200 MiB.");
        const path = job.workspace_id + "/" + job.project_id + "/" + job.id + "/generated.mp4";
        const { error: uploadError } = await admin.storage.from(MEDIA_BUCKET).upload(path, new Blob([bytes], { type: "video/mp4" }), {
          contentType: "video/mp4", upsert: true
        });
        if (uploadError) return error(502, "VIDEO_STORAGE_FAILED", "Generated video could not be saved to private storage.");
        await admin.schema("sumaf_ai").from("video_generation_jobs").update({
          status: "succeeded", output_storage_path: path, output_filename: "generated.mp4",
          output_size_bytes: bytes.byteLength, actual_cost_credits: task.cost?.credits ?? null,
          finished_at: new Date().toISOString(), updated_at: new Date().toISOString()
        }).eq("id", job.id);
      } else if (["RUNNING","PENDING","THROTTLED"].includes(task.status)) {
        await admin.schema("sumaf_ai").from("video_generation_jobs").update({
          status: task.status === "RUNNING" ? "running" : "submitted", updated_at: new Date().toISOString()
        }).eq("id", job.id);
      }
    } catch (e) {
      console.error("video_status_error", e instanceof Error ? e.message : "unknown");
    }
  }
  const { data: latest, error: latestError } = await admin.schema("sumaf_ai").from("video_generation_jobs").select("*").eq("id", id).single();
  if (latestError || !latest) return error(500, "VIDEO_READ_FAILED", "Video job could not be refreshed.");
  let downloadUrl: string | null = null;
  if (latest.status === "succeeded" && latest.output_storage_path) {
    const { data: signed, error: signedError } = await admin.storage.from(MEDIA_BUCKET).createSignedUrl(latest.output_storage_path, 600, { download: latest.output_filename || "generated.mp4" });
    if (signedError) return error(502, "VIDEO_DOWNLOAD_URL_FAILED", "A private video download URL could not be created.");
    downloadUrl = signed.signedUrl;
  }
  return json({ job: latest, downloadUrl });
}

async function createAttachment(req: Request) {
  const user = await userFrom(req);
  if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  const form = await req.formData().catch(() => null);
  if (!form) return error(400, "MULTIPART_REQUIRED", "A multipart file upload is required.");
  const workspaceId = String(form.get("workspaceId") || "");
  const projectId = String(form.get("projectId") || "");
  const file = form.get("file");
  if (!validUuid(workspaceId) || (projectId && !validUuid(projectId)) || !(file instanceof File))
    return error(400, "INVALID_ATTACHMENT_REQUEST", "A valid workspace and image file are required; projectId is optional.");
  const membership = await member(user.id, workspaceId);
  if (!membership) return error(403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
  if (projectId) {
    const { data: project } = await admin.schema("sumaf_ai").from("projects").select("id")
      .eq("id", projectId).eq("workspace_id", workspaceId).maybeSingle();
    if (!project) return error(404, "PROJECT_NOT_FOUND", "Project was not found in this workspace.");
  }
  const allowed = new Set(["image/jpeg","image/png","image/webp","image/gif","image/avif"]);
  if (!allowed.has(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024)
    return error(413, "ATTACHMENT_TYPE_OR_SIZE_REJECTED", "Only JPEG, PNG, WebP, GIF or AVIF images up to 5 MiB are accepted.");
  const id = crypto.randomUUID();
  const ext = ({ "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp", "image/gif":"gif", "image/avif":"avif" } as Record<string,string>)[file.type];
  const path = workspaceId + "/" + user.id + "/" + (projectId || "chat") + "/" + id + "." + ext;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { error: uploadError } = await admin.storage.from(MEDIA_BUCKET).upload(path, bytes, {
    contentType: file.type, upsert: false, cacheControl: "60"
  });
  if (uploadError) return error(502, "ATTACHMENT_STORAGE_FAILED", "Image could not be stored privately.");
  const { data: signed, error: signedError } = await admin.storage.from(MEDIA_BUCKET).createSignedUrl(path, 300);
  if (signedError || !signed?.signedUrl) {
    await admin.storage.from(MEDIA_BUCKET).remove([path]);
    return error(502, "ATTACHMENT_SIGNING_FAILED", "A temporary private image URL could not be created.");
  }
  return json({ ok: true, attachment: { id, name: file.name.slice(0,160), mimeType: file.type, size: file.size, signedUrl: signed.signedUrl, expiresIn: 300 } }, 201);
}

async function prepareMega(req: Request) {
  const user = await userFrom(req);
  if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  let body: any;
  try { body = await req.json(); } catch { return error(400, "INVALID_JSON", "A JSON request body is required."); }
  const workspaceId = String(body?.workspaceId || "");
  if (!validUuid(workspaceId)) return error(400, "INVALID_WORKSPACE_ID", "A valid workspaceId is required.");
  if (!await member(user.id, workspaceId)) return error(403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
  const { data: existing, error: existingError } = await admin.schema("sumaf_ai").from("storage_connections")
    .select("id,provider,status,connection_mode,remote_root,created_at")
    .eq("workspace_id", workspaceId).eq("provider", "mega").eq("created_by", user.id).maybeSingle();
  if (existingError) return error(500, "MEGA_CONNECTION_READ_FAILED", "Existing MEGA connection could not be read.");
  if (existing) return json({
    connection: existing,
    connected: existing.status === "connected",
    nextStep: existing.status === "connected"
      ? "MEGA is already connected to this workspace."
      : "Install official MEGAcmd on a trusted Linux/desktop runtime and sign in there. SUMAF AI does not collect or store the MEGA password or session token."
  }, 200);
  const { data, error: upsertError } = await admin.schema("sumaf_ai").from("storage_connections").upsert({
    workspace_id: workspaceId, provider: "mega", connection_mode: "megacmd_local",
    status: "pending_local_auth", remote_root: "/SUMAF-AI", created_by: user.id,
    diagnostics: "Waiting for a trusted host with the official MEGAcmd client. Authenticate outside SUMAF AI; credentials are never submitted to this API."
  }, { onConflict: "workspace_id,provider,created_by" }).select("id,provider,status,connection_mode,remote_root,created_at").single();
  if (upsertError || !data) return error(500, "MEGA_CONNECTION_PREPARE_FAILED", "MEGA connection could not be prepared.");
  return json({
    connection: data,
    connected: false,
    nextStep: "Install official MEGAcmd on a trusted Linux/desktop runtime and sign in there. SUMAF AI does not collect or store the MEGA password or session token."
  }, 202);
}
async function megaStatus(req: Request) {
  const user = await userFrom(req);
  if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  const workspaceId = new URL(req.url).searchParams.get("workspaceId") || "";
  if (!validUuid(workspaceId) || !await member(user.id, workspaceId)) return error(403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
  const { data, error: readError } = await admin.schema("sumaf_ai").from("storage_connections")
    .select("id,provider,status,connection_mode,account_label,remote_root,last_verified_at,diagnostics,created_at")
    .eq("workspace_id", workspaceId).eq("provider", "mega").eq("created_by", user.id).maybeSingle();
  if (readError) return error(500, "MEGA_STATUS_FAILED", "MEGA connection status could not be read.");
  return json({ connection: data || null, connected: data?.status === "connected" });
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const last = parts.at(-1) || "";
  try {
    if (req.method === "GET" && last === "health") return json({
      status: "ok", service: "sumaf-ai-media",
      videoProvider: "runway/kling_4_flash",
      providerConfigured: Boolean(RUNWAY_KEY),
      megaAdapter: "megacmd_local",
      megaConnectionAvailable: false
    });
    if (req.method === "POST" && last === "attachments") return await createAttachment(req);
    if (req.method === "POST" && last === "videos") return await createVideo(req);
    if (req.method === "GET" && parts.at(-2) === "videos") return await getVideo(req, last);
    if (req.method === "POST" && last === "mega" && parts.at(-2) === "connections") return await prepareMega(req);
    if (req.method === "GET" && last === "mega" && parts.at(-2) === "connections") return await megaStatus(req);
    return error(404, "NOT_FOUND", "Route not found.");
  } catch (e) {
    console.error("sumaf_media_api_error", e instanceof Error ? e.message : "unknown");
    return error(500, "MEDIA_API_ERROR", "SUMAF media API request failed.");
  }
});
