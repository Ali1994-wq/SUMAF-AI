import { createClient } from "@supabase/supabase-js";
import { readInferenceStream } from "./inference-stream.mjs";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const gatewayUrl = (import.meta.env.VITE_GATEWAY_URL as string | undefined)?.replace(/\/$/, "");
export const configurationReady = Boolean(supabaseUrl && supabaseAnonKey && gatewayUrl);
export const supabase: any = configurationReady ? createClient(supabaseUrl!, supabaseAnonKey!, { auth: { persistSession: true, autoRefreshToken: true }, db: { schema: "sumaf_ai" } }) : null;

export type Workspace = { id: string; name: string; slug: string };
export type Project = { id: string; workspace_id: string; name: string; project_type?: string; repository_url?: string | null; default_branch?: string };
export type ProjectFile = { id?: string; workspace_id: string; project_id: string | null; path: string; content: string; language: string; created_by?: string; updated_by?: string };
export type ChatMessage = { role: "user" | "assistant"; text: string; contextText?: string; attachments?: Array<{name:string;mime_type:string;preview_url?:string}> };
export type InferenceResponse = { ok: boolean; reply: string; trace_id: string; model?: string; usage?: { input_tokens: number; output_tokens: number; total_tokens: number }; latency_ms?: number; tool_invocations?: Array<{ tool_name: string; status: string; latency_ms: number; project_id?: string; project_name?: string; task_id?: string; file_paths?: string[] }> };
export type RemoteDevice = { id:string; device_name:string; platform:string; status:string; last_seen_at:string|null; agent_version:string|null };
export type RemoteWorker = { id:string; worker_name:string; status:string; scopes:string[]; last_seen_at:string|null; expires_at:string|null };
export async function loadRemoteDevices(token:string) { return gateway<{ok:boolean;devices:RemoteDevice[];workers:RemoteWorker[];role:string}>("/dashboard",token); }
export type LocalDeviceCommand = "pwd"|"node_version"|"python_version"|"git_version";
export async function requestLocalDeviceTask(token:string,command:LocalDeviceCommand){return gateway<{ok:boolean;task:{id:string;title:string;status:string}}>("/tasks",token,{method:"POST",body:JSON.stringify({title:"فحص Termux محلي: "+command,task_type:"device_info",input_context:{command}})});}

export async function gateway<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  if (!gatewayUrl) throw new Error("VITE_GATEWAY_URL is not configured");
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(gatewayUrl + path, { ...init, signal: controller.signal, headers: { authorization: "Bearer " + token, apikey: supabaseAnonKey!, "x-client-info": "SUMAF-AI-Web/1.0.0", "content-type": "application/json", ...(init.headers || {}) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = String(payload?.code || payload?.error?.code || "");
      const messages: Record<string,string> = {
        LLM_EMPTY_RESPONSE: "لم يُنتج مزوّد الذكاء الاصطناعي إجابة نصية. أعد المحاولة؛ لم يتم تنفيذ أي إجراء إضافي.",
        LLM_INVALID_RESPONSE: "وصل رد من مزوّد الذكاء الاصطناعي بصيغة غير متوقعة. تمت معالجة الخطأ دون عرض تفاصيل تقنية داخل المحادثة.",
        LLM_PROVIDER_REQUEST_FAILED: "تعذر على SUMAF AI الحصول على رد من مزوّد النموذج. تحقق من حالة الاتصال أو أعد المحاولة.",
        AGENT_FOLLOWUP_FAILED: "تعذر استكمال الرد بعد استخدام إحدى الأدوات. راجع الاتصال ثم أعد المحاولة.",
        AGENT_FINALIZATION_FAILED: "تعذر إنشاء الملخص النهائي بعد تنفيذ الأدوات. لم يتم تأكيد اكتمال الطلب.",
        INFERENCE_RATE_LIMITED: "تم بلوغ حد الطلبات المؤقت. انتظر قليلاً ثم أعد المحاولة."
      };
      throw new Error(messages[code] || payload?.message || payload?.error?.message || code || "Gateway request failed (" + response.status + ")");
    }
    return payload as T;
  } catch (error:any) {
    if (error?.name === "AbortError") throw new Error("انتهت مهلة الاتصال بخدمة SUMAF AI بعد 120 ثانية. احتُفظ بنص رسالتك ويمكنك إعادة المحاولة.");
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}


export type InferenceStreamEvent =
  | { type: "status"; stage: string; phase?: string; message?: string }
  | { type: "token"; text: string }
  | { type: "tool_start"; tool_name: string; round: number }
  | { type: "tool_result"; tool_name: string; status: string; latency_ms: number; round: number; task_id?: string; project_id?: string; file_paths?: string[] }
  | { type: "done"; data: Partial<InferenceResponse>; reply: string }
  | { type: "error"; status?: number; error: any };

export async function streamInference(
  token: string,
  body: Record<string, unknown>,
  onEvent: (event: InferenceStreamEvent) => void,
  signal?: AbortSignal
): Promise<InferenceResponse> {
  if (!gatewayUrl) throw new Error("VITE_GATEWAY_URL is not configured");
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 120000);
  const requestSignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  const messages: Record<string,string> = {
    LLM_EMPTY_RESPONSE: "لم يُنتج مزوّد الذكاء الاصطناعي إجابة نصية. أعد المحاولة؛ لم يتم تنفيذ أي إجراء إضافي.",
    LLM_INVALID_RESPONSE: "وصل رد من مزوّد الذكاء الاصطناعي بصيغة غير متوقعة.",
    LLM_PROVIDER_REQUEST_FAILED: "تعذر الحصول على رد من مزوّد النموذج. تحقق من الاتصال أو أعد المحاولة.",
    AGENT_FOLLOWUP_FAILED: "تعذر استكمال الرد بعد استخدام إحدى الأدوات.",
    AGENT_FINALIZATION_FAILED: "تعذر إنشاء الملخص النهائي بعد تنفيذ الأدوات.",
    INFERENCE_RATE_LIMITED: "تم بلوغ حد الطلبات المؤقت. انتظر قليلاً ثم أعد المحاولة."
  };
  try {
    const response = await fetch(gatewayUrl + "/inference?stream=1", {
      method: "POST",
      signal: requestSignal,
      headers: {
        authorization: "Bearer " + token,
        apikey: supabaseAnonKey!,
        "x-client-info": "SUMAF-AI-Web/1.0.0",
        "content-type": "application/json",
        accept: "text/event-stream, application/json"
      },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const code = String(payload?.code || payload?.error?.code || "");
      throw new Error(messages[code] || payload?.message || code || "Gateway request failed (" + response.status + ")");
    }
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/event-stream")) {
      const payload = await response.json() as InferenceResponse;
      onEvent({ type: "done", data: payload, reply: payload.reply || "" });
      return payload;
    }
    const resolveStreamError = (payload: any) => {
      const code = String(payload?.code || payload?.error?.code || "");
      return messages[code] || payload?.message || code || "تعذر إكمال بث الاستدلال.";
    };
    return await readInferenceStream<InferenceResponse>(response, onEvent, resolveStreamError);
  } catch (error: any) {
    if (signal?.aborted) throw new Error("تم إيقاف توليد الرد.");
    if (error?.name === "AbortError") throw new Error("انتهت مهلة الاتصال بخدمة SUMAF AI بعد 120 ثانية.");
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function loadWorkspaces(client: any) {
  const { data, error } = await client.schema("sumaf_ai").from("workspaces").select("id,name,slug").order("created_at", { ascending: true });
  if (error) throw error;
  return (data || []) as Workspace[];
}
export async function loadProjects(client: any, workspaceId: string) {
  const { data, error } = await client.schema("sumaf_ai").from("projects").select("id,workspace_id,name,project_type,repository_url,default_branch").eq("workspace_id", workspaceId).is("deleted_at", null).order("created_at", { ascending: true });
  if (error) throw error;
  return (data || []) as Project[];
}
export async function loadProjectFiles(client: any, workspaceId: string, projectId: string) {
  const { data, error } = await client.schema("sumaf_ai").from("project_files").select("id,workspace_id,project_id,path,content,language").eq("workspace_id", workspaceId).eq("project_id", projectId).order("path", { ascending: true });
  if (error) throw error;
  return (data || []) as ProjectFile[];
}

const SAFE_EXTENSIONS = new Set(["ts","tsx","js","jsx","json","py","md","css","html","sql","yml","yaml","sh","rs","go","toml"]);
const BLOCKED_PARTS = new Set([".git","node_modules","dist","build",".next","coverage","vendor","secrets","credentials"]);
function isSafePath(path: string) {
  const parts = path.split("/");
  const lower = path.toLowerCase();
  return path.length <= 240 && !path.startsWith("/") && !path.includes("..") &&
    !parts.some(part => BLOCKED_PARTS.has(part.toLowerCase())) &&
    !/(^|\/)\.env(?:\.|$)|\.pem$|\.key$|\.p12$|\.pfx$|secret|credential/i.test(lower) &&
    SAFE_EXTENSIONS.has(path.split(".").pop()?.toLowerCase() || "");
}
export async function fetchPublicRepoSnapshot(owner: string, repo: string, requestedBranch = "") {
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const root = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  const metaResponse = await fetch(root, { headers });
  if (!metaResponse.ok) throw new Error(metaResponse.status === 404 ? "GITHUB_REPOSITORY_NOT_FOUND_OR_PRIVATE" : "GITHUB_REPOSITORY_READ_FAILED");
  const metadata = await metaResponse.json() as { default_branch: string; full_name: string };
  const branch = requestedBranch.trim() || metadata.default_branch;
  const treeResponse = await fetch(root + "/git/trees/" + encodeURIComponent(branch) + "?recursive=1", { headers });
  if (!treeResponse.ok) throw new Error("GITHUB_TREE_READ_FAILED");
  const tree = await treeResponse.json() as { truncated?: boolean; tree?: Array<{ path: string; type: string; sha: string; size?: number }> };
  if (tree.truncated) throw new Error("GITHUB_TREE_TOO_LARGE");
  const candidates = (tree.tree || []).filter(item => item.type === "blob" && isSafePath(item.path) && (item.size ?? 0) <= 20000).slice(0, 20);
  const files: Array<{ path: string; content: string; language: string }> = [];
  let total = 0;
  for (const item of candidates) {
    if (total >= 100000) break;
    const blobResponse = await fetch(root + "/git/blobs/" + item.sha, { headers });
    if (!blobResponse.ok) continue;
    const blob = await blobResponse.json() as { encoding: string; content: string; size: number };
    if (blob.encoding !== "base64" || blob.size > 20000 || total + blob.size > 100000) continue;
    const binary = atob(blob.content.replace(/\s/g, ""));
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    total += bytes.byteLength;
    const ext = item.path.split(".").pop()?.toLowerCase() || "";
    const language = ({ ts:"typescript",tsx:"typescript",js:"javascript",jsx:"javascript",json:"json",py:"python",md:"markdown",css:"css",html:"html",sql:"sql",yml:"yaml",yaml:"yaml",sh:"shell",rs:"rust",go:"go",toml:"toml" } as Record<string,string>)[ext] || "plaintext";
    files.push({ path: item.path, content, language });
  }
  return { fullName: metadata.full_name, branch, files, fileCount: (tree.tree || []).filter(item => item.type === "blob").length };
}


export type AndroidBuildJob = {
  id: string;
  workspace_id: string;
  project_id: string;
  framework: string;
  build_type: string;
  status: "queued" | "building" | "succeeded" | "failed" | "cancelled";
  created_at: string;
  diagnostics?: string;
  error_code?: string | null;
  artifact_filename?: string | null;
};
const androidBuildUrl = supabaseUrl ? (supabaseUrl.endsWith("/") ? supabaseUrl.slice(0, -1) : supabaseUrl) + "/functions/v1/sumaf-ai-android-builds" : "";
export async function createAndroidBuild(token: string, workspaceId: string, projectId: string, archive: File) {
  const form = new FormData();
  form.append("workspaceId", workspaceId);
  form.append("projectId", projectId);
  form.append("archive", archive, archive.name);
  const response = await fetch(androidBuildUrl + "/builds", { method: "POST", headers: { authorization: "Bearer " + token }, body: form });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || payload?.error?.code || "تعذر إرسال مشروع Android إلى طابور البناء.");
  return payload as { job: AndroidBuildJob; message: string };
}
export async function getAndroidBuild(token: string, jobId: string) {
  const response = await fetch(androidBuildUrl + "/builds/" + encodeURIComponent(jobId), { headers: { authorization: "Bearer " + token } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || payload?.error?.code || "تعذر جلب حالة البناء.");
  return payload as { job: AndroidBuildJob; downloadUrl: string | null };
}

export async function loadLatestAndroidBuild(client: any, workspaceId: string, projectId: string) {
  const { data, error } = await client.schema("sumaf_ai").from("android_build_jobs")
    .select("id,workspace_id,project_id,framework,build_type,status,created_at,diagnostics,error_code,artifact_filename")
    .eq("workspace_id", workspaceId).eq("project_id", projectId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return (data || null) as AndroidBuildJob | null;
}


export type VideoGenerationJob = {
  id: string; workspace_id: string; project_id: string; model: string;
  prompt: string; duration_seconds: number; ratio: string;
  status: "submitted" | "running" | "succeeded" | "failed" | "cancelled";
  estimated_cost_usd: number; output_filename?: string | null; diagnostics?: string;
};
export type MegaConnection = {
  id: string; provider: "mega"; status: "pending_local_auth" | "connected" | "disconnected" | "error";
  connection_mode: "megacmd_local"; account_label?: string | null; remote_root: string; diagnostics?: string;
};
const mediaApiUrl = supabaseUrl ? (supabaseUrl.endsWith("/") ? supabaseUrl.slice(0,-1) : supabaseUrl) + "/functions/v1/sumaf-ai-media" : "";
export async function createVideoGeneration(token:string,workspaceId:string,projectId:string,prompt:string,durationSeconds:number,ratio:string,confirmCost:boolean) {
  const response=await fetch(mediaApiUrl+"/videos",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({workspaceId,projectId,prompt,durationSeconds,ratio,confirmCost})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||payload?.error?.code||"تعذر إرسال طلب توليد الفيديو.");
  return payload as {job:VideoGenerationJob;estimatedCostUsd:number;currency:string};
}
export async function getVideoGeneration(token:string,jobId:string) {
  const response=await fetch(mediaApiUrl+"/videos/"+encodeURIComponent(jobId),{headers:{authorization:"Bearer "+token}});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||payload?.error?.code||"تعذر جلب حالة الفيديو.");
  return payload as {job:VideoGenerationJob;downloadUrl:string|null};
}
export async function prepareMegaConnection(token:string,workspaceId:string) {
  const response=await fetch(mediaApiUrl+"/connections/mega",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({workspaceId})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||payload?.error?.code||"تعذر إعداد MEGA.");
  return payload as {connection:MegaConnection;connected:boolean;nextStep:string};
}
export async function getMegaConnection(token:string,workspaceId:string) {
  const response=await fetch(mediaApiUrl+"/connections/mega?workspaceId="+encodeURIComponent(workspaceId),{headers:{authorization:"Bearer "+token}});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||payload?.error?.code||"تعذر قراءة حالة MEGA.");
  return payload as {connection:MegaConnection|null;connected:boolean};
}

export async function loadLatestVideoGeneration(client:any,workspaceId:string,projectId:string) {
  const {data,error}=await client.schema("sumaf_ai").from("video_generation_jobs")
    .select("id,workspace_id,project_id,model,prompt,duration_seconds,ratio,status,estimated_cost_usd,output_filename,diagnostics")
    .eq("workspace_id",workspaceId).eq("project_id",projectId)
    .order("created_at",{ascending:false}).limit(1).maybeSingle();
  if(error)throw error;
  return (data||null) as VideoGenerationJob|null;
}

export type ImageSearchResult = { title: string; imageUrl: string; pageUrl: string; creator: string; license: string; licenseUrl: string };
const imageApiUrl = supabaseUrl ? (supabaseUrl.endsWith("/") ? supabaseUrl.slice(0,-1) : supabaseUrl) + "/functions/v1/sumaf-ai-images" : "";
export async function searchImages(token:string,workspaceId:string,query:string) {
  const response=await fetch(imageApiUrl+"/search",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({workspaceId,query})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||payload?.error?.code||"تعذر البحث عن الصور.");
  return payload as {provider:string;results:ImageSearchResult[]};
}
export async function generateImage(token:string,workspaceId:string,projectId:string,prompt:string,confirmCost:boolean) {
  const response=await fetch(imageApiUrl+"/generate",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({workspaceId,projectId,prompt,confirmCost})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||payload?.error?.code||"تعذر توليد الصورة.");
  return payload as {imageUrl:string;storagePath:string;mediaType:string;model:string;costUsd:number|null};
}

export type LocalImageEngineStatus = {
  status:string; service:string; engine:string; engine_ready:boolean; model:string;
  model_ready:boolean; model_bytes:number; total_memory_mb:number;
  available_memory_mb:number; device:string; mode:string; port:number;
};
function localImageOrigin(baseUrl:string) {
  let url:URL;
  try { url=new URL(baseUrl); } catch { throw new Error("عنوان محرك الصور المحلي غير صالح."); }
  if(url.protocol!=="http:"||!["127.0.0.1","localhost"].includes(url.hostname)||url.port!=="8369"||url.username||url.password||url.pathname!=="/"&&url.pathname!=="")
    throw new Error("لأسباب أمنية، يجب أن يكون المحرك على http://127.0.0.1:8369 فقط.");
  return url.origin;
}
export async function checkLocalImageEngine(baseUrl:string) {
  const origin=localImageOrigin(baseUrl);
  const response=await fetch(origin+"/health",{method:"GET",mode:"cors",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(8000)});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.message||payload?.error||"تعذر الاتصال بمحرك الصور المحلي.");
  return payload as LocalImageEngineStatus;
}
export async function generateLocalImage(baseUrl:string,localKey:string,prompt:string,style:string,width:number,height:number,seed=-1) {
  const origin=localImageOrigin(baseUrl);
  if(localKey.trim().length<40)throw new Error("أدخل رمز الربط المحلي الذي يعرضه Termux.");
  const response=await fetch(origin+"/generate",{method:"POST",mode:"cors",credentials:"omit",headers:{"content-type":"application/json","X-SUMAF-Local-Key":localKey.trim()},body:JSON.stringify({prompt,style,width,height,steps:4,seed}),signal:AbortSignal.timeout(900000)});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.message||payload?.error||"تعذر التوليد المحلي.");
  return payload as {image:string;filename:string;width:number;height:number;steps:number;seed:number;model:string;engine:string;local:boolean;elapsed_seconds:number;bytes:number};
}
export type WebSearchResult = { title: string; url: string; snippet: string; source?: string; published_at?: string; updated_at?: string; doi?: string; citation?: string; journal?: string; publication_type?: string; latitude?: number; longitude?: number; category?: string; address?: Record<string, string> };
export type ResearchMode = "general" | "scientific" | "news" | "historical" | "geographic";
export async function searchWeb(token: string, workspaceId: string, query: string, limit = 5, mode: ResearchMode = "general") {
  return gateway<{ search: { query: string; mode: ResearchMode; provider: string; results: WebSearchResult[] }; traceId: string }>(
    "/api/v1/search", token, { method: "POST", body: JSON.stringify({ workspaceId, query, limit, mode }) }
  );
}

export type IntegrationConnection = { provider:string; status:"connected"|"error"|"disconnected"; account_label:string|null; scopes:string[]; last_verified_at:string|null; updated_at:string };
const integrationApiUrl = supabaseUrl ? (supabaseUrl.endsWith("/")?supabaseUrl.slice(0,-1):supabaseUrl)+"/functions/v1/sumaf-ai-integrations" : "";
async function integrationRequest<T>(path:string,token:string,init:RequestInit={}):Promise<T>{
  const response=await fetch(integrationApiUrl+path,{...init,headers:{authorization:"Bearer "+token,"content-type":"application/json",...(init.headers||{})}});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||payload?.error?.code||"تعذر تنفيذ اتصال التطبيق.");
  return payload as T;
}
const githubOAuthUrl = supabaseUrl ? (supabaseUrl.endsWith("/")?supabaseUrl.slice(0,-1):supabaseUrl)+"/functions/v1/github-oauth" : "";
export async function startGitHubOAuth(token:string,workspaceId:string){
  const response=await fetch(githubOAuthUrl+"/start",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({workspaceId})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok||typeof payload?.authorizationUrl!=="string")throw new Error(payload?.error?.message||payload?.error?.code||"تعذر بدء GitHub OAuth.");
  return payload as {authorizationUrl:string;expiresIn:number};
}
export async function loadIntegrationConnections(token:string,workspaceId:string){
  return integrationRequest<{connections:IntegrationConnection[]}>("/connections?workspaceId="+encodeURIComponent(workspaceId),token);
}
export type ProviderWalletItem = {provider:string;status:string;account_label?:string|null;balance_available:boolean;total_credits?:number;total_usage?:number;remaining_credit?:number;currency?:string;reason?:string;source?:string;checked_at?:string};
export async function loadProviderWallet(token:string,workspaceId:string){
  return integrationRequest<{providers:ProviderWalletItem[];policy:string}>("/wallet?workspaceId="+encodeURIComponent(workspaceId),token);
}
export async function connectApiIntegration(token:string,workspaceId:string,provider:string,credential:string){
  return integrationRequest<{ok:boolean;connection:IntegrationConnection}>("/connections",token,{method:"POST",body:JSON.stringify({workspaceId,provider,credential})});
}
export async function disconnectApiIntegration(token:string,workspaceId:string,provider:string){
  return integrationRequest<{ok:boolean;provider:string;disconnected:boolean}>("/connections?workspaceId="+encodeURIComponent(workspaceId)+"&provider="+encodeURIComponent(provider),token,{method:"DELETE"});
}

export type McpServer = { id:string; provider:string; endpoint_url:string; status:string; created_at?:string };
export type McpTool = { name:string; description?:string; inputSchema?:Record<string,unknown> };
export type McpToolPermission = { tool_name:string; access_mode:"read"|"write"; enabled:boolean };
export async function registerMcpServer(token:string,provider:string){
  return gateway<{ok:boolean;server:McpServer;permissions:string}>("/mcp/servers",token,{method:"POST",body:JSON.stringify({provider})});
}
export async function loadMcpServers(token:string){
  return gateway<{ok:boolean;servers:McpServer[]}>("/mcp/servers",token);
}
export async function loadMcpTools(token:string,serverId:string){
  return gateway<{ok:boolean;server:{id:string;provider:string};tools:McpTool[];permissions:McpToolPermission[]}>("/mcp/servers/"+encodeURIComponent(serverId)+"/tools",token);
}
export async function grantMcpTool(token:string,serverId:string,toolName:string,accessMode:"read"|"write"="read"){
  return gateway<{ok:boolean;permission:McpToolPermission;write_execution:string}>("/mcp/permissions",token,{method:"POST",body:JSON.stringify({server_id:serverId,tool_name:toolName,access_mode:accessMode})});
}