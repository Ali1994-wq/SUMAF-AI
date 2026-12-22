import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const RUNNER_TOKEN = Deno.env.get("ANDROID_BUILD_RUNNER_TOKEN") || "";
const BUCKET = "sumaf-ai-android-builds";
const MAX_ARCHIVE_BYTES = 48 * 1024 * 1024;
const MAX_APK_BYTES = 180 * 1024 * 1024;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const authClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, x-runner-id",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-max-age": "86400"
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function error(status: number, code: string, message: string) { return json({ error: { code, message } }, status); }
function bearer(req: Request) { return (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || ""; }
async function userFrom(req: Request) {
  const token = bearer(req);
  if (!token) return null;
  const { data, error: authError } = await authClient.auth.getUser(token);
  return authError ? null : data.user || null;
}
async function member(userId: string, workspaceId: string) {
  const { data, error: dbError } = await admin.schema("sumaf_ai").from("memberships")
    .select("role,status").eq("user_id", userId).eq("status", "active").maybeSingle();
  if (dbError || !data) return null;
  const { data: workspace } = await admin.schema("sumaf_ai").from("workspaces").select("id").eq("id", workspaceId).maybeSingle();
  return workspace ? data : null;
}
async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function constantTimeEqual(a: string, b: string) {
  const [x, y] = await Promise.all([digest(new TextEncoder().encode(a).buffer), digest(new TextEncoder().encode(b).buffer)]);
  return x === y;
}
function validUuid(value: unknown) { return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function validArchive(file: File) {
  return file.size > 0 && file.size <= MAX_ARCHIVE_BYTES &&
    (file.name.toLowerCase().endsWith(".zip") || file.type === "application/zip" || file.type === "application/x-zip-compressed");
}
async function createBuild(req: Request) {
  const user = await userFrom(req);
  if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  let form: FormData;
  try { form = await req.formData(); } catch { return error(400, "INVALID_MULTIPART", "Upload a project ZIP archive."); }
  const workspaceId = String(form.get("workspaceId") || "");
  const projectId = String(form.get("projectId") || "");
  const archive = form.get("archive");
  if (!validUuid(workspaceId) || !validUuid(projectId) || !(archive instanceof File) || !validArchive(archive)) {
    return error(400, "INVALID_BUILD_REQUEST", "Workspace, project and a ZIP archive up to 48 MiB are required.");
  }
  const membership = await member(user.id, workspaceId);
  if (!membership) return error(403, "WORKSPACE_FORBIDDEN", "Active SUMAF AI workspace membership is required.");
  const { data: project, error: projectError } = await admin.schema("sumaf_ai").from("projects")
    .select("id,workspace_id").eq("id", projectId).eq("workspace_id", workspaceId).maybeSingle();
  if (projectError || !project) return error(404, "PROJECT_NOT_FOUND", "Project was not found in this workspace.");
  const jobId = crypto.randomUUID();
  const sourcePath = workspaceId + "/" + projectId + "/" + jobId + "/source.zip";
  const bytes = await archive.arrayBuffer();
  const sourceSha256 = await digest(bytes);
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(sourcePath, new Blob([bytes], { type: "application/zip" }), {
    contentType: "application/zip", upsert: false
  });
  if (uploadError) return error(502, "SOURCE_ARCHIVE_UPLOAD_FAILED", "Project archive could not be stored securely.");
  const { data: job, error: insertError } = await admin.schema("sumaf_ai").from("android_build_jobs").insert({
    id: jobId, workspace_id: workspaceId, project_id: projectId, requested_by: user.id,
    framework: "auto", build_type: "debug", status: "queued",
    source_storage_path: sourcePath, source_sha256: sourceSha256
  }).select("id,workspace_id,project_id,framework,build_type,status,created_at").single();
  if (insertError) {
    await admin.storage.from(BUCKET).remove([sourcePath]);
    return error(500, "BUILD_JOB_CREATE_FAILED", "Build job could not be created.");
  }
  return json({ job, message: "تم رفع المشروع وإضافته إلى طابور البناء. ينتظر Runner معزولاً." }, 201);
}
async function getBuild(req: Request, id: string) {
  const user = await userFrom(req);
  if (!user) return error(401, "AUTH_REQUIRED", "A valid SUMAF AI session is required.");
  if (!validUuid(id)) return error(400, "INVALID_BUILD_ID", "Build id is invalid.");
  const { data: job, error: jobError } = await admin.schema("sumaf_ai").from("android_build_jobs").select("*").eq("id", id).maybeSingle();
  if (jobError || !job) return error(404, "BUILD_NOT_FOUND", "Build job was not found.");
  const membership = await member(user.id, job.workspace_id);
  if (!membership || (job.requested_by !== user.id && !["owner", "admin"].includes(membership.role))) {
    return error(403, "BUILD_FORBIDDEN", "You cannot access this build job.");
  }
  let downloadUrl: string | null = null;
  if (job.status === "succeeded" && job.artifact_storage_path) {
    const { data: signed, error: signedError } = await admin.storage.from(BUCKET).createSignedUrl(job.artifact_storage_path, 600, { download: job.artifact_filename || "app-debug.apk" });
    if (signedError) return error(502, "APK_DOWNLOAD_URL_FAILED", "A secure download URL could not be issued.");
    downloadUrl = signed.signedUrl;
  }
  return json({ job, downloadUrl });
}
async function runnerAuthorized(req: Request) {
  const token = bearer(req);
  return Boolean(RUNNER_TOKEN && token && await constantTimeEqual(token, RUNNER_TOKEN));
}
async function claimBuild(req: Request) {
  if (!await runnerAuthorized(req)) return error(401, "RUNNER_UNAUTHORIZED", "Build runner credential is missing or invalid.");
  const runnerId = req.headers.get("x-runner-id") || "";
  if (!/^[a-zA-Z0-9._-]{3,120}$/.test(runnerId)) return error(400, "INVALID_RUNNER_ID", "A valid x-runner-id header is required.");
  const { data, error: claimError } = await admin.schema("sumaf_ai").rpc("claim_android_build_job", { p_runner_id: runnerId });
  if (claimError) return error(500, "BUILD_CLAIM_FAILED", "The build queue could not be claimed.");
  const job = Array.isArray(data) ? data[0] : data;
  if (!job) return json({ job: null });
  const artifactPath = job.workspace_id + "/" + job.project_id + "/" + job.id + "/app-debug.apk";
  const [{ data: source, error: sourceError }, { data: upload, error: uploadError }] = await Promise.all([
    admin.storage.from(BUCKET).createSignedUrl(job.source_storage_path, 600),
    admin.storage.from(BUCKET).createSignedUploadUrl(artifactPath, { upsert: false })
  ]);
  if (sourceError || uploadError || !source || !upload) {
    await admin.schema("sumaf_ai").from("android_build_jobs").update({ status: "failed", error_code: "RUNNER_TRANSFER_URL_FAILED", diagnostics: "Could not issue secure source/artifact transfer URLs.", finished_at: new Date().toISOString() }).eq("id", job.id).eq("runner_id", runnerId);
    return error(502, "RUNNER_TRANSFER_URL_FAILED", "Secure transfer URLs could not be issued.");
  }
  return json({
    job: { id: job.id, workspaceId: job.workspace_id, projectId: job.project_id, sourceSha256: job.source_sha256, framework: job.framework, buildType: job.build_type, attempt: job.attempt },
    sourceDownloadUrl: source.signedUrl,
    artifactUpload: { path: artifactPath, token: upload.token },
    limits: { sourceBytes: MAX_ARCHIVE_BYTES, artifactBytes: MAX_APK_BYTES, timeoutSeconds: 900, network: "dependency-registry-allowlist-only" }
  });
}
async function completeBuild(req: Request) {
  if (!await runnerAuthorized(req)) return error(401, "RUNNER_UNAUTHORIZED", "Build runner credential is missing or invalid.");
  const runnerId = req.headers.get("x-runner-id") || "";
  let body: any;
  try { body = await req.json(); } catch { return error(400, "INVALID_JSON", "A JSON result is required."); }
  if (!validUuid(body?.jobId) || !["succeeded", "failed"].includes(body?.status)) return error(400, "INVALID_BUILD_RESULT", "jobId and a terminal status are required.");
  const { data: job, error: readError } = await admin.schema("sumaf_ai").from("android_build_jobs").select("*").eq("id", body.jobId).eq("runner_id", runnerId).eq("status", "building").maybeSingle();
  if (readError || !job) return error(409, "BUILD_LEASE_INVALID", "The runner does not own an active lease for this job.");
  const diagnostics = typeof body.diagnostics === "string" ? body.diagnostics.slice(0, 12000) : "";
  if (body.status === "failed") {
    const { error: updateError } = await admin.schema("sumaf_ai").from("android_build_jobs").update({
      status: "failed", diagnostics, error_code: String(body.errorCode || "ANDROID_BUILD_FAILED").slice(0, 100),
      exit_code: Number.isInteger(body.exitCode) ? body.exitCode : 1, finished_at: new Date().toISOString(), updated_at: new Date().toISOString()
    }).eq("id", job.id).eq("runner_id", runnerId);
    if (updateError) return error(500, "BUILD_RESULT_SAVE_FAILED", "Build failure result could not be saved.");
    return json({ ok: true, status: "failed" });
  }
  const expectedPath = job.workspace_id + "/" + job.project_id + "/" + job.id + "/app-debug.apk";
  const framework = ["flutter", "native-gradle", "react-native", "capacitor"].includes(body.framework) ? body.framework : "";
  const size = Number(body.artifactSizeBytes);
  const sha = String(body.artifactSha256 || "");
  if (!framework || body.artifactPath !== expectedPath || !Number.isSafeInteger(size) || size < 4 || size > MAX_APK_BYTES || !/^[a-f0-9]{64}$/.test(sha) || body.exitCode !== 0) {
    return error(400, "INVALID_APK_METADATA", "The APK metadata or artifact scope is invalid.");
  }
  const { data: signed, error: signedError } = await admin.storage.from(BUCKET).createSignedUrl(expectedPath, 60);
  if (signedError || !signed) return error(502, "APK_VALIDATION_URL_FAILED", "Uploaded APK could not be inspected.");
  const probe = await fetch(signed.signedUrl, { headers: { range: "bytes=0-3" } });
  if (probe.status !== 206) return error(400, "APK_RANGE_VALIDATION_FAILED", "Uploaded artifact could not be safely inspected.");
  const magic = new Uint8Array(await probe.arrayBuffer());
  if (magic.length !== 4 || magic[0] !== 0x50 || magic[1] !== 0x4b || magic[2] !== 0x03 || magic[3] !== 0x04) {
    return error(400, "APK_SIGNATURE_INVALID", "The uploaded artifact is not a valid APK/ZIP container.");
  }
  const { error: updateError } = await admin.schema("sumaf_ai").from("android_build_jobs").update({
    status: "succeeded", framework, artifact_storage_path: expectedPath, artifact_filename: "app-debug.apk",
    artifact_size_bytes: size, artifact_sha256: sha, diagnostics, exit_code: 0,
    finished_at: new Date().toISOString(), updated_at: new Date().toISOString(), runner_lease_expires_at: null
  }).eq("id", job.id).eq("runner_id", runnerId).eq("status", "building");
  if (updateError) return error(500, "BUILD_RESULT_SAVE_FAILED", "Build result could not be saved.");
  return json({ ok: true, status: "succeeded" });
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const last = parts.at(-1) || "";
  try {
    if (req.method === "GET" && last === "health") return json({ status: "ok", service: "sumaf-ai-android-builds", runnerConfigured: Boolean(RUNNER_TOKEN) });
    if (req.method === "POST" && last === "builds") return await createBuild(req);
    if (req.method === "GET" && parts.at(-2) === "builds") return await getBuild(req, last);
    if (req.method === "POST" && last === "claim") return await claimBuild(req);
    if (req.method === "POST" && last === "complete") return await completeBuild(req);
    return error(404, "NOT_FOUND", "Route not found.");
  } catch (e) {
    console.error("android_build_api_error", e instanceof Error ? e.message : "unknown");
    return error(500, "ANDROID_BUILD_API_ERROR", "Android build API request failed.");
  }
});
