import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const authClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const providers = new Set(["supabase","github","vercel","cloudflare","stripe","openai","openrouter","huggingface","notion","slack","discord","dropbox","figma","gitlab","bitbucket","linear","google_drive","onedrive","canva","airtable","asana","jira"]);
const cors = { "access-control-allow-origin":"*", "access-control-allow-headers":"authorization, content-type", "access-control-allow-methods":"GET, POST, DELETE, OPTIONS", "access-control-max-age":"86400" };
function json(body: unknown, status=200) { return new Response(JSON.stringify(body), { status, headers:{...cors,"content-type":"application/json; charset=utf-8","cache-control":"no-store"} }); }
function fail(status:number, code:string, message:string) { return json({error:{code,message}},status); }
class ProviderVerificationError extends Error { constructor(public status:number) { super("PROVIDER_HTTP_"+status); } }
function bearer(req:Request) { return (req.headers.get("authorization")||"").match(/^Bearer\s+(.+)$/i)?.[1]||""; }
function validUuid(v:unknown) { return typeof v==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v); }
async function getUser(req:Request) { const token=bearer(req); if(!token)return null; const {data,error}=await authClient.auth.getUser(token); return error?null:data.user||null; }
async function isMember(userId:string,workspaceId:string) {
  const {data:workspace,error:workspaceError}=await admin.schema("sumaf_ai").from("workspaces").select("id").eq("id",workspaceId).maybeSingle();
  if(workspaceError||!workspace)return false;
  const {data,error}=await admin.schema("sumaf_ai").from("memberships").select("role").eq("user_id",userId).eq("workspace_id",workspaceId).eq("status","active").maybeSingle();
  return !error && Boolean(data);
}
async function requestJson(url:string,init:RequestInit) {
  const response=await fetch(url,{...init,signal:AbortSignal.timeout(12000)});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new ProviderVerificationError(response.status);
  return {ok:true,status:response.status,payload};
}
async function verifyCredential(provider:string,token:string):Promise<{accountLabel:string;scopes:string[]}|null> {
  const auth={authorization:"Bearer "+token};
  let result:any;
  switch(provider) {
    case "supabase":
      result=await requestJson("https://api.supabase.com/v1/projects",{headers:{authorization:"Bearer "+token,accept:"application/json"}});
      if(!result.ok||!Array.isArray(result.payload))return null;
      return {accountLabel:"Supabase account",scopes:["projects:read"]};
    case "github":
      result=await requestJson("https://api.github.com/user",{headers:{...auth,accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"}});
      if(!result.ok||!result.payload?.login)return null;
      {
        const repoAccess=await requestJson("https://api.github.com/user/repos?per_page=1&visibility=all",{headers:{...auth,accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"}});
        if(!repoAccess.ok||!Array.isArray(repoAccess.payload))return null;
      }
      return {accountLabel:String(result.payload.login),scopes:["user:read","repositories:read"]};
    case "vercel":
      result=await requestJson("https://api.vercel.com/v2/user",{headers:auth});
      if(!result.payload?.user?.id)return null;
      const projectAccess=await requestJson("https://api.vercel.com/v10/projects?limit=1",{headers:auth});
      if(!Array.isArray(projectAccess.payload?.projects))return null;
      return {accountLabel:String(result.payload.user.username||result.payload.user.email||"Vercel account"),scopes:["user:verified","projects:read"]};
    case "cloudflare":
      result=await requestJson("https://api.cloudflare.com/client/v4/user/tokens/verify",{headers:auth});
      if(!result.payload?.success)return null;
      const zoneAccess=await requestJson("https://api.cloudflare.com/client/v4/zones?per_page=1",{headers:auth});
      if(!Array.isArray(zoneAccess.payload?.result))return null;
      return {accountLabel:String(result.payload?.result?.status||"Cloudflare token"),scopes:["token:verified","zones:read"]};
    case "stripe":
      result=await requestJson("https://api.stripe.com/v1/account",{headers:{authorization:"Basic "+btoa(token+":" )}});
      if(!result.ok||!result.payload?.id)return null;
      return {accountLabel:String(result.payload.business_profile?.name||result.payload.email||result.payload.id),scopes:["account:read"]};
    case "openai":
      result=await requestJson("https://api.openai.com/v1/models",{headers:auth});
      if(!result.ok||!Array.isArray(result.payload?.data))return null;
      return {accountLabel:"OpenAI API key",scopes:["models:read"]};
    case "openrouter":
      result=await requestJson("https://openrouter.ai/api/v1/auth/key",{headers:auth});
      if(!result.ok||!result.payload?.data)return null;
      return {accountLabel:String(result.payload.data.label||"OpenRouter API key"),scopes:["key:verified"]};
    case "huggingface":
      result=await requestJson("https://huggingface.co/api/whoami-v2",{headers:auth});
      if(!result.ok||!result.payload?.name)return null;
      return {accountLabel:String(result.payload.fullname||result.payload.name),scopes:["identity:read"]};
    case "notion":
      result=await requestJson("https://api.notion.com/v1/users/me",{headers:{...auth,"Notion-Version":"2022-06-28"}});
      if(!result.payload?.id)return null;
      const contentAccess=await requestJson("https://api.notion.com/v1/search",{method:"POST",headers:{...auth,"Notion-Version":"2022-06-28","content-type":"application/json"},body:JSON.stringify({page_size:1})});
      if(!Array.isArray(contentAccess.payload?.results))return null;
      return {accountLabel:String(result.payload.name||result.payload.bot?.owner?.workspace_name||"Notion integration"),scopes:["user:read","content:search"]};
    case "slack":
      result=await requestJson("https://slack.com/api/auth.test",{method:"POST",headers:{...auth,"content-type":"application/x-www-form-urlencoded"},body:""});
      if(result.payload?.ok!==true)throw new ProviderVerificationError(result.payload?.error==="missing_scope"?403:401);
      const channelAccess=await requestJson("https://slack.com/api/conversations.list?limit=1&types=public_channel",{headers:auth});
      if(channelAccess.payload?.ok!==true)throw new ProviderVerificationError(channelAccess.payload?.error==="missing_scope"?403:401);
      return {accountLabel:String(result.payload.team||result.payload.user||"Slack workspace"),scopes:["auth:test","channels:read"]};
    case "discord":
      result=await requestJson("https://discord.com/api/v10/users/@me",{headers:{authorization:token.startsWith("Bot ")?token:"Bot "+token}});
      if(!result.ok||!result.payload?.id)return null;
      return {accountLabel:String(result.payload.global_name||result.payload.username||"Discord bot"),scopes:["bot:verified"]};
    case "dropbox":
      result=await requestJson("https://api.dropboxapi.com/2/files/list_folder",{method:"POST",headers:{...auth,"content-type":"application/json"},body:JSON.stringify({path:"",limit:1})});
      if(!Array.isArray(result.payload?.entries))return null;
      return {accountLabel:"Dropbox account",scopes:["files.metadata.read"]};
    case "figma":
      result=await requestJson("https://api.figma.com/v1/me",{headers:{"X-Figma-Token":token}});
      if(!result.ok||!result.payload?.id)return null;
      return {accountLabel:String(result.payload.handle||result.payload.email||"Figma account"),scopes:["user:read"]};
    case "gitlab":
      result=await requestJson("https://gitlab.com/api/v4/projects?membership=true&per_page=1",{headers:{"PRIVATE-TOKEN":token}});
      if(!Array.isArray(result.payload))return null;
      return {accountLabel:"GitLab account",scopes:["read_api","projects:read"]};
    case "bitbucket":
      {
        const [email,apiToken]=token.includes(":")?token.split(":",2):["",token];
        const headers=email?{authorization:"Basic "+btoa(email+":"+apiToken)}:auth;
        result=await requestJson("https://api.bitbucket.org/2.0/user",{headers});
        if(!result.payload?.uuid)return null;
        return {accountLabel:String(result.payload.display_name||result.payload.username||"Bitbucket account"),scopes:["user:read"]};
      }
    case "canva":
      result=await requestJson("https://api.canva.com/rest/v1/designs?limit=1",{headers:auth});
      if(!Array.isArray(result.payload?.items))return null;
      const owner=result.payload.items[0]?.owner;
      return {accountLabel:owner?.team_id?"Canva team "+String(owner.team_id):"Canva account",scopes:["design:meta:read"]};
    case "airtable":
      result=await requestJson("https://api.airtable.com/v0/meta/bases?pageSize=1",{headers:auth});
      if(!Array.isArray(result.payload?.bases))return null;
      return {accountLabel:"Airtable account",scopes:["schema.bases:read"]};
    case "asana":
      result=await requestJson("https://app.asana.com/api/1.0/workspaces?limit=1",{headers:auth});
      if(!Array.isArray(result.payload?.data))return null;
      return {accountLabel:"Asana account",scopes:["workspaces:read"]};
    case "jira": {
      const [baseUrl,login]=token.split("|",2);
      const [email,apiToken]=String(login||"").split(":",2);
      let parsed:URL;try{parsed=new URL(baseUrl);}catch{return null;}
      if(parsed.protocol!=="https:"||!/^([a-z0-9-]+\.)?atlassian\.net$/i.test(parsed.hostname)||!email||!apiToken)return null;
      result=await requestJson(parsed.origin+"/rest/api/3/project/search?maxResults=1",{headers:{authorization:"Basic "+btoa(email+":"+apiToken),accept:"application/json"}});
      if(!Array.isArray(result.payload?.values))return null;
      return {accountLabel:"Jira account",scopes:["projects:read"]};
    }
    case "google_drive":
      result=await requestJson("https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id,name)",{headers:auth});
      if(!result.ok||!Array.isArray(result.payload?.files))return null;
      return {accountLabel:"Google Drive",scopes:["drive.file"]};
    case "onedrive":
      result=await requestJson("https://graph.microsoft.com/v1.0/me/drive/special/approot",{headers:auth});
      if(!result.payload?.id)return null;
      return {accountLabel:String(result.payload.name||"OneDrive app folder"),scopes:["Files.ReadWrite.AppFolder"]};
    case "linear":
      result=await requestJson("https://api.linear.app/graphql",{method:"POST",headers:{authorization:token,"content-type":"application/json"},body:JSON.stringify({query:"query { viewer { id name } issues(first: 1) { nodes { id } } }"})});
      if(result.payload?.errors?.length)throw new ProviderVerificationError(403);
      if(!result.payload?.data?.viewer?.id||!Array.isArray(result.payload?.data?.issues?.nodes))return null;
      return {accountLabel:String(result.payload.data.viewer.name||"Linear account"),scopes:["viewer:read","issues:read"]};
    default:return null;
  }
}
async function handle(req:Request) {
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  const user=await getUser(req);if(!user)return fail(401,"AUTH_REQUIRED","A valid SUMAF AI session is required.");
  const url=new URL(req.url);
  if(req.method==="GET"&&url.pathname.endsWith("/wallet")) {
    const workspaceId=url.searchParams.get("workspaceId")||"";
    if(!validUuid(workspaceId)||!await isMember(user.id,workspaceId))return fail(403,"WORKSPACE_FORBIDDEN","Workspace access is not available.");
    const {data:connections,error}=await admin.schema("sumaf_ai").from("integration_connections").select("provider,status,account_label").eq("workspace_id",workspaceId).eq("user_id",user.id).eq("status","connected");
    if(error)return fail(500,"WALLET_CONNECTIONS_FAILED","Could not load provider connections.");
    const providers=(connections||[]).map((connection:any)=>({provider:connection.provider,status:"connected",account_label:connection.account_label,balance_available:false,reason:"BALANCE_API_NOT_SUPPORTED"}));
    const openrouter=(connections||[]).find((connection:any)=>connection.provider==="openrouter");
    if(openrouter){
      const {data:secret,error:secretError}=await admin.schema("sumaf_ai").rpc("read_integration_secret",{p_workspace_id:workspaceId,p_user_id:user.id,p_provider:"openrouter"});
      if(!secretError&&typeof secret==="string"&&secret.length>=8){
        try{
          const response=await fetch("https://openrouter.ai/api/v1/credits",{headers:{authorization:"Bearer "+secret,accept:"application/json"},signal:AbortSignal.timeout(10000)});
          const payload:any=await response.json().catch(()=>({}));
          if(response.ok&&payload?.data&&Number.isFinite(Number(payload.data.total_credits))&&Number.isFinite(Number(payload.data.total_usage))){
            const totalCredits=Number(payload.data.total_credits),totalUsage=Number(payload.data.total_usage);
            const item=providers.find((entry:any)=>entry.provider==="openrouter");
            Object.assign(item,{balance_available:true,total_credits:totalCredits,total_usage:totalUsage,remaining_credit:Math.max(0,totalCredits-totalUsage),currency:"USD",source:"openrouter_credits_api",checked_at:new Date().toISOString()});
          }else{
            const item=providers.find((entry:any)=>entry.provider==="openrouter");if(item)Object.assign(item,{reason:response.status===403?"BALANCE_PERMISSION_DENIED":response.status===429?"PROVIDER_RATE_LIMITED":"BALANCE_API_UNAVAILABLE"});
          }
        }catch{const item=providers.find((entry:any)=>entry.provider==="openrouter");if(item)Object.assign(item,{reason:"BALANCE_API_UNAVAILABLE"});}
      }else{const item=providers.find((entry:any)=>entry.provider==="openrouter");if(item)Object.assign(item,{reason:"CREDENTIAL_UNAVAILABLE"});}
    }
    return json({providers,policy:"Only provider-reported figures are returned; unsupported balances are omitted."});
  }
  if(req.method==="GET"&&url.pathname.endsWith("/connections")) {
    const workspaceId=url.searchParams.get("workspaceId")||"";
    if(!validUuid(workspaceId)||!await isMember(user.id,workspaceId))return fail(403,"WORKSPACE_FORBIDDEN","Workspace access is not available.");
    const {data,error}=await admin.schema("sumaf_ai").from("integration_connections").select("provider,status,account_label,scopes,last_verified_at,updated_at").eq("workspace_id",workspaceId).eq("user_id",user.id).order("provider");
    if(error)return fail(500,"CONNECTION_LIST_FAILED","Could not load integrations.");
    return json({connections:data||[]});
  }
  if(req.method==="POST"&&url.pathname.endsWith("/connections")) {
    let body:any;try{body=await req.json();}catch{return fail(400,"INVALID_JSON","A JSON body is required.");}
    const workspaceId=String(body?.workspaceId||""),provider=String(body?.provider||""),credential=typeof body?.credential==="string"?body.credential.trim():"";
    if(!validUuid(workspaceId)||!providers.has(provider)||credential.length<8||credential.length>8192)return fail(422,"INVALID_CONNECTION_INPUT","Choose a supported app and provide its API token.");
    if(!await isMember(user.id,workspaceId))return fail(403,"WORKSPACE_FORBIDDEN","Workspace access is not available.");
    let verified:{accountLabel:string;scopes:string[]}|null=null;
    try{verified=await verifyCredential(provider,credential);}
    catch(error){
      if(error instanceof ProviderVerificationError){
        if(error.status===401)return fail(401,"PROVIDER_CREDENTIAL_REJECTED","رفضت الخدمة بيانات الاعتماد. تحقق من نوع المفتاح وصلاحيته.");
        if(error.status===403)return fail(403,"PROVIDER_PERMISSION_DENIED","المفتاح صحيح، لكنه لا يملك صلاحية القراءة المطلوبة لهذا التطبيق.");
        if(error.status===404)return fail(422,"PROVIDER_ENDPOINT_UNAVAILABLE","لم يتم العثور على واجهة الخدمة المطلوبة؛ راجع نوع التطبيق أو عنوان الحساب.");
        if(error.status===429)return fail(429,"PROVIDER_RATE_LIMITED","الخدمة حدّت طلبات التحقق مؤقتاً. أعد المحاولة لاحقاً.");
        if(error.status>=500)return fail(502,"PROVIDER_SERVICE_UNAVAILABLE","خدمة التطبيق غير متاحة حالياً.");
        return fail(422,"PROVIDER_REQUEST_REJECTED","رفضت الخدمة طلب التحقق (HTTP "+error.status+").");
      }
      return fail(502,"PROVIDER_UNREACHABLE","تعذر الوصول إلى الخدمة للتحقق من المفتاح. تحقق من الاتصال ثم أعد المحاولة.");
    }
    if(!verified)return fail(422,"PROVIDER_PERMISSION_UNCONFIRMED","استجابت الخدمة، لكن لم نستطع تأكيد صلاحية الوصول المطلوبة. راجع نوع الرمز والصلاحيات.");
    const {data,error}=await admin.schema("sumaf_ai").rpc("store_integration_secret",{p_workspace_id:workspaceId,p_user_id:user.id,p_provider:provider,p_secret:credential,p_account_label:verified.accountLabel,p_scopes:verified.scopes});
    if(error||!data)return fail(500,"SECRET_STORE_FAILED","The credential was verified but could not be stored securely.");
    return json({
      ok:true,
      connection:{provider,status:"connected",account_label:verified.accountLabel,scopes:verified.scopes,last_verified_at:new Date().toISOString()},
      agent_tools:{available:true,mode:"provider_rest_api"},
      nextStep:"Credential verified and stored. SUMAF AI can use this provider's API through the connected-app bridge. Read requests execute directly; write requests require administrator approval."
    });
  }
  if(req.method==="DELETE"&&url.pathname.endsWith("/connections")) {
    const workspaceId=url.searchParams.get("workspaceId")||"",provider=url.searchParams.get("provider")||"";
    if(!validUuid(workspaceId)||!providers.has(provider)||!await isMember(user.id,workspaceId))return fail(403,"WORKSPACE_FORBIDDEN","Workspace access is not available.");
    const {error:mcpDeleteError}=await admin.schema("sumaf_ai").from("mcp_servers").delete().eq("workspace_id",workspaceId).eq("user_id",user.id).eq("provider",provider);
    if(mcpDeleteError)return fail(500,"MCP_DISCONNECT_FAILED","Could not remove the provider's MCP registration.");
    const {data,error}=await admin.schema("sumaf_ai").rpc("delete_integration_secret",{p_workspace_id:workspaceId,p_user_id:user.id,p_provider:provider});
    if(error||data!==true)return fail(500,"DISCONNECT_FAILED","Could not securely disconnect this integration.");
    return json({ok:true,provider,disconnected:true});
  }
  return fail(404,"NOT_FOUND","Integration endpoint not found.");
}
Deno.serve(handle);
