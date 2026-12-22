import { useEffect, useMemo, useState, type FormEvent } from "react";
import Editor from "@monaco-editor/react";
import { ArrowUp, Bot, ChevronDown, Code2, Eye, FileCode2, Folder, FolderOpen, GitBranch, Loader2, LogOut, MessageSquarePlus, Paperclip, PanelLeftClose, PanelRightClose, Plus, RefreshCw, Save, Sparkles, TerminalSquare } from "lucide-react";
import { configurationReady, fetchPublicRepoSnapshot, gateway, loadProjectFiles, loadProjects, loadWorkspaces, supabase, type ChatMessage, type InferenceResponse, type Project, type ProjectFile, type Workspace } from "./lib/api";

function languageFor(path: string) { const ext = path.split(".").pop()?.toLowerCase(); return ({ ts:"typescript",tsx:"typescript",js:"javascript",jsx:"javascript",json:"json",py:"python",md:"markdown",css:"css",html:"html",sql:"sql",yml:"yaml",yaml:"yaml",sh:"shell",rs:"rust",go:"go",toml:"toml" } as Record<string,string>)[ext || ""] || "plaintext"; }

export default function App() {
  const [session,setSession] = useState<any>(null);
  const [email,setEmail] = useState(""); const [password,setPassword] = useState("");
  const [busy,setBusy] = useState(false); const [error,setError] = useState("");
  const [workspaces,setWorkspaces] = useState<Workspace[]>([]); const [workspaceId,setWorkspaceId] = useState("");
  const [projects,setProjects] = useState<Project[]>([]); const [projectId,setProjectId] = useState("");
  const [newProjectName,setNewProjectName] = useState("");
  const [owner,setOwner] = useState(""); const [repository,setRepository] = useState(""); const [branch,setBranch] = useState("");
  const [files,setFiles] = useState<ProjectFile[]>([]); const [selectedPath,setSelectedPath] = useState("");
  const [prompt,setPrompt] = useState(""); const [messages,setMessages] = useState<ChatMessage[]>([]);
  const [conversationId,setConversationId] = useState<string|null>(null);
  const [lastInference,setLastInference] = useState<InferenceResponse|null>(null);
  const [leftOpen,setLeftOpen] = useState(true); const [workOpen,setWorkOpen] = useState(true);
  const [activeWorkTab,setActiveWorkTab] = useState<"editor"|"preview"|"terminal">("editor");
  const client=supabase; const token=session?.access_token as string|undefined; const userId=session?.user?.id as string|undefined;
  const selectedFile = useMemo(()=>files.find(f=>f.path===selectedPath)||files[0], [files,selectedPath]);
  const previewDocument = useMemo(() => {
    const source = selectedFile?.path.toLowerCase().endsWith(".html") ? selectedFile.content :
      "<!doctype html><html lang='ar' dir='rtl'><meta charset='utf-8'><style>body{font:15px system-ui;padding:24px;background:#f4f6fa;color:#172033}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h2>معاينة ملف المشروع</h2><pre>" +
      (selectedFile?.content || "لا يوجد ملف محدد").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;") + "</pre></html>";
    return "<!doctype html><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'\">" + source;
  }, [selectedFile]);

  useEffect(()=>{ if(!client)return; client.auth.getSession().then(({data})=>setSession(data.session)); const {data}=client.auth.onAuthStateChange((_e,s)=>setSession(s)); return ()=>data.subscription.unsubscribe(); },[]);
  useEffect(()=>{ if(!client||!token)return; loadWorkspaces(client).then(items=>{setWorkspaces(items);const first=items[0];if(first)setWorkspaceId(v=>v||first.id);}).catch(e=>setError(e.message)); },[client,token]);
  useEffect(()=>{ if(!client||!workspaceId)return; loadProjects(client,workspaceId).then(items=>{setProjects(items);setProjectId(v=>items.some(p=>p.id===v)?v:(items[0]?.id||""));}).catch(e=>setError(e.message)); },[client,workspaceId]);
  useEffect(()=>{ if(!client||!workspaceId||!projectId)return; setFiles([]);setSelectedPath("");loadProjectFiles(client,workspaceId,projectId).then(async localFiles=>{
    if(localFiles.length){setFiles(localFiles);setSelectedPath(localFiles[0]?.path||"");return;}
    const project=projects.find(p=>p.id===projectId);
    if(project?.repository_url){try{const u=new URL(project.repository_url);const parts=u.pathname.split("/").filter(Boolean);const [repoOwner,repoName]=parts;if(repoOwner&&repoName){const snapshot=await fetchPublicRepoSnapshot(repoOwner,repoName,project.default_branch||"");const imported=snapshot.files.map(f=>({...f,workspace_id:workspaceId,project_id:projectId}));setFiles(imported);setSelectedPath(imported[0]?.path||"");}}catch(e:any){setError(e.message);}}
  }).catch(e=>setError(e.message)); },[client,workspaceId,projectId]);

  useEffect(()=>{if(!client||!workspaceId||!userId)return;client.schema("sumaf_ai").from("conversations").select("id").eq("workspace_id",workspaceId).eq("user_id",userId).order("updated_at",{ascending:false}).limit(1).maybeSingle().then(async({data,error})=>{if(error||!data)return;const {data:rows}=await client.schema("sumaf_ai").from("conversation_messages").select("role,content").eq("conversation_id",data.id).order("created_at",{ascending:true}).limit(40);setConversationId(data.id);setMessages((rows||[]).filter(m=>m.role==="user"||m.role==="assistant").map(m=>({role:m.role as "user"|"assistant",text:m.content})));});},[client,workspaceId,userId]);

  async function signIn(e:FormEvent){e.preventDefault();const auth=client;if(!auth)return;setBusy(true);setError("");const {data,error}=await auth.auth.signInWithPassword({email,password});setBusy(false);if(error)setError(error.message);else setSession(data.session);}
  async function createProject(e:FormEvent){e.preventDefault();if(!client||!workspaceId||!userId||!newProjectName.trim())return;setBusy(true);setError("");try{const {data,error}=await client.schema("sumaf_ai").from("projects").insert({workspace_id:workspaceId,name:newProjectName.trim(),created_by:userId}).select("id,workspace_id,name,repository_url,default_branch").single();if(error)throw error;setProjects(v=>[...v,data as Project]);setProjectId(data.id);setNewProjectName("");setMessages([]);setConversationId(null);}catch(e:any){setError(e.message);}finally{setBusy(false);}}
  async function connectRepo(e:FormEvent){e.preventDefault();if(!client||!projectId||!owner.trim()||!repository.trim())return;setBusy(true);setError("");try{const snapshot=await fetchPublicRepoSnapshot(owner.trim(),repository.trim(),branch);const repoUrl="https://github.com/"+owner.trim()+"/"+repository.trim();const {error}=await client.schema("sumaf_ai").from("projects").update({repository_url:repoUrl,default_branch:snapshot.branch}).eq("id",projectId).eq("workspace_id",workspaceId);if(error)throw error;const imported=snapshot.files.map(f=>({...f,workspace_id:workspaceId,project_id:projectId}));setFiles(imported);setSelectedPath(imported[0]?.path||"");setProjects(v=>v.map(p=>p.id===projectId?{...p,repository_url:repoUrl,default_branch:snapshot.branch}:p));}catch(e:any){setError(e.message);}finally{setBusy(false);}}
  async function refreshRepo(){const project=projects.find(p=>p.id===projectId);if(!project?.repository_url)return;setBusy(true);try{const u=new URL(project.repository_url);const parts=u.pathname.split("/").filter(Boolean);const [repoOwner,repoName]=parts;if(!repoOwner||!repoName)throw new Error("INVALID_GITHUB_REPOSITORY_URL");const snapshot=await fetchPublicRepoSnapshot(repoOwner,repoName,project.default_branch||"");setFiles(snapshot.files.map(f=>({...f,workspace_id:workspaceId,project_id:projectId})));setSelectedPath(snapshot.files[0]?.path||"");}catch(e:any){setError(e.message);}finally{setBusy(false);}}
  async function saveFile(){if(!client||!workspaceId||!projectId||!selectedFile||!userId)return;setBusy(true);setError("");try{const base={workspace_id:workspaceId,project_id:projectId,path:selectedFile.path,content:selectedFile.content,language:selectedFile.language||languageFor(selectedFile.path),updated_by:userId};let result;if(selectedFile.id){result=await client.schema("sumaf_ai").from("project_files").update(base).eq("id",selectedFile.id).select("id").single();}else{result=await client.schema("sumaf_ai").from("project_files").insert({...base,created_by:userId}).select("id").single();}if(result.error)throw result.error;setFiles(v=>v.map(f=>f.path===selectedFile.path?{...f,id:result.data.id}:f));}catch(e:any){setError(e.message);}finally{setBusy(false);}}
  function updateSelectedContent(value:string){if(!selectedFile)return;setFiles(v=>v.map(f=>f.path===selectedFile.path?{...f,content:value}:f));}
  function newChat(){setMessages([]);setConversationId(null);setLastInference(null);setPrompt("");}
  async function send(e?:FormEvent){e?.preventDefault();const text=prompt.trim();if(!text||!client||!token||!workspaceId||busy)return;setPrompt("");setMessages(v=>[...v,{role:"user",text}]);setBusy(true);setError("");try{
    let currentConversation=conversationId;
    if(!currentConversation){const {data,error}=await client.schema("sumaf_ai").from("conversations").insert({workspace_id:workspaceId,user_id:userId,title:text.slice(0,80),model_name:"sumaf-core"}).select("id").single();if(error)throw error;currentConversation=data.id;setConversationId(data.id);}
    const {error:userMessageError}=await client.schema("sumaf_ai").from("conversation_messages").insert({conversation_id:currentConversation,workspace_id:workspaceId,user_id:userId,role:"user",content:text,model_name:"sumaf-core"});if(userMessageError)throw userMessageError;
    const history=[...messages.slice(-18).map(m=>({role:m.role,content:m.text})),{role:"user",content:text}];
    if(selectedFile)history[history.length-1].content+="\n\nSelected project file: "+selectedFile.path+"\n"+selectedFile.content.slice(0,10000);
    const result=await gateway<InferenceResponse>("/inference",token,{method:"POST",body:JSON.stringify({messages:history,max_tokens:2048,temperature:0.2})});
    if(!result.reply)throw new Error("EMPTY_MODEL_REPLY");setLastInference(result);
    const {error:assistantMessageError}=await client.schema("sumaf_ai").from("conversation_messages").insert({conversation_id:currentConversation,workspace_id:workspaceId,user_id:userId,role:"assistant",content:result.reply,model_name:"sumaf-core",trace_id:result.trace_id,usage:result.usage||{}});if(assistantMessageError)throw assistantMessageError;
    setMessages(v=>[...v,{role:"assistant",text:result.reply}]);
  }catch(e:any){setError(e.message);setMessages(v=>[...v,{role:"assistant",text:"تعذر إكمال الطلب: "+e.message}]);}finally{setBusy(false);}}

  if(!configurationReady||!client)return <main className="setup"><div className="setup-card"><div className="brand-mark">S</div><h1>SUMAF AI</h1><p>يلزم إعداد اتصال Supabase وGateway.</p><code>.env.example</code></div></main>;
  if(!session)return <main className="login-shell"><form className="login-card" onSubmit={signIn}><div className="brand-mark">S</div><div className="eyebrow">SUMAF AI</div><h1>تسجيل الدخول</h1><p className="muted">ادخل إلى مساحة العمل البرمجية.</p><label>البريد الإلكتروني<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required/></label><label>كلمة المرور<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>{error&&<p className="notice error">{error}</p>}<button className="primary full" disabled={busy}>{busy?"جارٍ الدخول…":"دخول"}</button></form></main>;
  return <main className="ide-shell" dir="rtl">
    <header className="ide-topbar"><div className="ide-brand"><div className="brand-mark small">S</div><div><b>SUMAF AI</b><span>AI DEVELOPMENT WORKSPACE</span></div></div>
      <div className="ide-project"><Folder size={15}/><select value={projectId} onChange={e=>setProjectId(e.target.value)}><option value="">اختر المشروع</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><ChevronDown size={13}/></div>
      <div className="ide-actions"><span className="online-dot"/> متصل <button className="icon-button" title="محادثة جديدة" onClick={newChat}><MessageSquarePlus size={16}/></button><button className="icon-button" title="تسجيل الخروج" onClick={()=>{void client.auth.signOut();}}><LogOut size={16}/></button></div>
    </header>
    <div className="ide-body">
      {leftOpen&&<aside className="ide-explorer"><div className="pane-title"><span>المستكشف</span><button className="icon-button tiny" onClick={()=>setLeftOpen(false)}><PanelLeftClose size={14}/></button></div>
        <div className="repo-connect"><div className="eyebrow">مشروع جديد</div><form onSubmit={createProject}><input placeholder="اسم المشروع" value={newProjectName} onChange={e=>setNewProjectName(e.target.value)} required/><button className="secondary full" disabled={busy||!workspaceId}><Plus size={14}/> إنشاء مشروع</button></form></div>
        <div className="repo-connect"><div className="eyebrow">GITHUB · مستودع عام</div><form onSubmit={connectRepo}><div className="repo-fields"><input placeholder="Owner" value={owner} onChange={e=>setOwner(e.target.value)} required/><span>/</span><input placeholder="Repository" value={repository} onChange={e=>setRepository(e.target.value)} required/></div><input placeholder="Branch (اختياري)" value={branch} onChange={e=>setBranch(e.target.value)}/><button className="secondary full" disabled={busy||!projectId}><GitBranch size={14}/> ربط المستودع</button></form></div>
        <div className="pane-subtitle"><FolderOpen size={14}/> ملفات المشروع <button className="icon-button tiny" onClick={refreshRepo} disabled={busy}><RefreshCw size={13}/></button></div>
        <div className="tree-list">{files.map(f=><button key={f.path} className={selectedFile?.path===f.path?"tree-file active":"tree-file"} onClick={()=>setSelectedPath(f.path)}><FileCode2 size={14}/><span>{f.path}</span></button>)}</div>
        <div className="explorer-foot">{projects.find(p=>p.id===projectId)?.repository_url||"ملفات مساحة العمل"}</div>
      </aside>}
      <section className="chat-pane"><div className="pane-title chat-title">{!leftOpen&&<button className="icon-button tiny" onClick={()=>setLeftOpen(true)}><PanelLeftClose size={14}/></button>}<span>المحادثة</span><span className="chat-model"><Sparkles size={13}/> SUMAF Agent</span>{!workOpen&&<button className="icon-button tiny" onClick={()=>setWorkOpen(true)}><PanelRightClose size={14}/></button>}</div>
        <div className="chat-scroll">{messages.length===0?<div className="chat-welcome"><div className="welcome-orb"><Bot size={32}/></div><h1>ماذا تريد أن نبني اليوم؟</h1><p>اكتب طلبك مباشرة، وسأساعدك في تخطيط العمل على مشروعك.</p></div>:messages.map((m,i)=><div className={"chat-message "+m.role} key={i}><div className="message-avatar">{m.role==="assistant"?<Sparkles size={15}/>:"أنت"}</div><div className="message-content">{m.text}</div></div>)}
          {busy&&<div className="chat-message assistant"><div className="message-avatar"><Bot size={15}/></div><div className="message-content"><Loader2 className="spin" size={16}/> جارٍ تحليل الطلب والرد…</div></div>}</div>
        {error&&<div className="notice error">{error}</div>}
        <form className="chat-composer" onSubmit={send}><textarea value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="اكتب ما تريد من SUMAF AI..." rows={2}/><div className="composer-tools"><div><button type="button" className="icon-button" title="إضافة ملف"><Paperclip size={16}/></button><button type="button" className="icon-button" title="محادثة جديدة" onClick={newChat}><Plus size={16}/></button></div><button className="send-button" disabled={!prompt.trim()||busy||!workspaceId} title="إرسال"><ArrowUp size={19}/></button></div></form>
        <div className="chat-disclaimer">التنفيذ البرمجي وTerminal يحتاجان إلى Sandbox معزول متصل.</div>
      </section>
      {workOpen&&<section className="workbench"><div className="pane-title"><span>مساحة العمل</span><div className="work-tabs"><button className={activeWorkTab==="editor"?"selected":"tab-button"} onClick={()=>setActiveWorkTab("editor")}><Code2 size={13}/> المحرر</button><button className={activeWorkTab==="preview"?"selected":"tab-button"} onClick={()=>setActiveWorkTab("preview")}><Eye size={13}/> المعاينة</button><button className={activeWorkTab==="terminal"?"selected":"tab-button"} onClick={()=>setActiveWorkTab("terminal")}><TerminalSquare size={13}/> Terminal</button><button className="icon-button tiny" onClick={()=>setWorkOpen(false)}><PanelRightClose size={14}/></button></div></div>
        {activeWorkTab==="editor"&&<><div className="editor-tab"><span>{selectedFile?.path||"لم يتم اختيار ملف"}</span><button className="save-file-button" onClick={saveFile} disabled={!selectedFile||busy}><Save size={13}/> حفظ</button></div><div className="work-editor"><Editor height="100%" theme="vs-dark" language={languageFor(selectedFile?.path||"")} value={selectedFile?.content||"// أنشئ مشروعاً أو اربط مستودع GitHub لعرض الملفات هنا."} onChange={value=>updateSelectedContent(value||"")} options={{readOnly:!selectedFile,minimap:{enabled:false},fontSize:13,automaticLayout:true,wordWrap:"on",scrollBeyondLastLine:false}}/></div></>}
        {activeWorkTab==="preview"&&<div className="work-preview"><iframe title="معاينة آمنة للمشروع" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={previewDocument}/></div>}
        {activeWorkTab==="terminal"&&<div className="work-terminal"><div className="terminal-caption">SUMAF TERMINAL · غير متصل</div><pre>~/workspace $ {selectedFile?"ملف "+selectedFile.path:"لا يوجد مشروع محدد"}{"\n"}تشغيل الأوامر معطل حتى توصيل Sandbox معزول والتحقق من سياسة التنفيذ.</pre></div>}
        <div className="work-output"><div className="output-head"><TerminalSquare size={14}/> نتائج النموذج</div>{lastInference?<><b>{lastInference.model||"sumaf-core"}</b><p>زمن الاستجابة: {lastInference.latency_ms??"—"} ms · الرموز: {lastInference.usage?.total_tokens??"—"}</p>{lastInference.tool_invocations?.map((t,i)=><div className="output-change" key={i}>{t.tool_name} · {t.status}</div>)}</>:<p>ستظهر هنا معلومات النموذج واستدعاءات الأدوات ونتائجها.</p>}</div>
        <div className="work-status"><span><i/> اتصال قاعدة البيانات</span><span>{files.length} ملفات</span></div>
      </section>}
    </div>
  </main>;
}
