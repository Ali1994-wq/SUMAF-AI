import { useEffect, useMemo, useState, type FormEvent } from "react";
import Editor from "@monaco-editor/react";
import { ArrowUp, Bot, ChevronDown, Code2, FileCode2, Folder, FolderOpen, GitBranch, Loader2, LogOut, Paperclip, Plus, RefreshCw, Sparkles, TerminalSquare, Eye, PanelLeftClose, PanelRightClose } from "lucide-react";
import { configurationReady, gateway, loadProjects, loadWorkspaces, supabase, type AgentPlan, type Project, type ProjectIntelligence, type Workspace } from "./lib/api";

type ChatMessage = { role: "user" | "assistant"; text: string };
const EMPTY: ProjectIntelligence = { repository: { fullName: "", branch: "", defaultBranch: "" }, summary: { fileCount: 0, extensionCounts: {}, entryPoints: [], manifests: [], hasReadme: false }, dependencies: {}, contextFiles: [], limits: { filesIncluded: 0, bytesIncluded: 0, maxFiles: 20, maxBytes: 100000 } };
function languageFor(path: string) { const ext = path.split(".").pop()?.toLowerCase(); return ({ ts:"typescript",tsx:"typescript",js:"javascript",jsx:"javascript",json:"json",py:"python",md:"markdown",css:"css",html:"html",sql:"sql",yml:"yaml",yaml:"yaml",sh:"shell",rs:"rust",go:"go" } as Record<string,string>)[ext || ""] || "plaintext"; }

export default function App() {
  const [session,setSession] = useState<any>(null);
  const [email,setEmail] = useState(""); const [password,setPassword] = useState("");
  const [busy,setBusy] = useState(false); const [error,setError] = useState("");
  const [workspaces,setWorkspaces] = useState<Workspace[]>([]); const [workspaceId,setWorkspaceId] = useState("");
  const [projects,setProjects] = useState<Project[]>([]); const [projectId,setProjectId] = useState("");
  const [owner,setOwner] = useState(""); const [repository,setRepository] = useState(""); const [branch,setBranch] = useState("");
  const [intelligence,setIntelligence] = useState<ProjectIntelligence>(EMPTY); const [selectedPath,setSelectedPath] = useState("");
  const [prompt,setPrompt] = useState(""); const [messages,setMessages] = useState<ChatMessage[]>([]);
  const [plan,setPlan] = useState<AgentPlan|null>(null); const [leftOpen,setLeftOpen] = useState(true); const [workOpen,setWorkOpen] = useState(true); const [activeWorkTab,setActiveWorkTab] = useState<"editor"|"preview"|"terminal">("editor");
  const token = session?.access_token as string|undefined;
  const selectedFile = useMemo(()=>intelligence.contextFiles.find(f=>f.path===selectedPath)||intelligence.contextFiles[0], [intelligence.contextFiles,selectedPath]);
  const previewDocument = useMemo(() => {
    const source = selectedFile?.path.toLowerCase().endsWith(".html")
      ? selectedFile.content
      : "<!doctype html><html lang='ar' dir='rtl'><meta charset='utf-8'><style>body{font:15px system-ui;padding:24px;background:#f4f6fa;color:#172033}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h2>معاينة ملف المشروع</h2><pre></pre></html>".replace("<pre></pre>", "<pre>" + (selectedFile?.content || "لا يوجد ملف محدد").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;") + "</pre>");
    return "<!doctype html><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'\">" + source;
  }, [selectedFile]);

  useEffect(()=>{ if(!supabase)return; supabase.auth.getSession().then(({data})=>setSession(data.session)); const {data}=supabase.auth.onAuthStateChange((_e,s)=>setSession(s)); return ()=>data.subscription.unsubscribe(); },[]);
  useEffect(()=>{ if(!token)return; loadWorkspaces(token).then(items=>{setWorkspaces(items);const first=items[0];if(first)setWorkspaceId(v=>v||first.id);}).catch(e=>setError(e.message)); },[token]);
  useEffect(()=>{ if(!workspaceId||!supabase)return; loadProjects(supabase,workspaceId).then(items=>{setProjects(items);setProjectId(v=>items.some(p=>p.id===v)?v:(items[0]?.id||""));}).catch(e=>setError(e.message)); },[workspaceId]);
  async function signIn(e:FormEvent){e.preventDefault();const client=supabase;if(!client)return;setBusy(true);setError("");const {data,error}=await client.auth.signInWithPassword({email,password});setBusy(false);if(error)setError(error.message);else setSession(data.session);}
  async function connectRepo(e:FormEvent){e.preventDefault();if(!token||!projectId)return;setBusy(true);setError("");try{await gateway("/api/v1/projects/"+projectId+"/git-source",token,{method:"PUT",body:JSON.stringify({workspaceId,owner,repository,branch:branch||undefined})});const r=await gateway<{intelligence:ProjectIntelligence}>("/api/v1/projects/"+projectId+"/intelligence?workspaceId="+encodeURIComponent(workspaceId),token);setIntelligence(r.intelligence);setSelectedPath(r.intelligence.contextFiles[0]?.path||"");}catch(e:any){setError(e.message);}finally{setBusy(false);}}
  async function refreshRepo(){if(!token||!projectId)return;setBusy(true);try{const r=await gateway<{intelligence:ProjectIntelligence}>("/api/v1/projects/"+projectId+"/intelligence?workspaceId="+encodeURIComponent(workspaceId),token);setIntelligence(r.intelligence);setSelectedPath(r.intelligence.contextFiles[0]?.path||"");}catch(e:any){setError(e.message);}finally{setBusy(false);}}
  async function send(e?:FormEvent){e?.preventDefault();const text=prompt.trim();if(!text||!token||!projectId||busy)return;setMessages(v=>[...v,{role:"user",text}]);setPrompt("");setBusy(true);setError("");try{const result=await gateway<AgentPlan>("/api/v1/agents/plan",token,{method:"POST",body:JSON.stringify({workspaceId,projectId,goal:text,idempotencyKey:crypto.randomUUID()})});setPlan(result);setMessages(v=>[...v,{role:"assistant",text:result.plan.summary+"\n\nتم إعداد خطة ومقترحات تغييرات للمراجعة. لم يتم تنفيذ أو تشغيل أي كود."}]);}catch(e:any){setError(e.message);setMessages(v=>[...v,{role:"assistant",text:"تعذر إعداد الخطة: "+e.message}]);}finally{setBusy(false);}}
  if(!configurationReady||!supabase)return <main className="setup"><div className="setup-card"><div className="brand-mark">S</div><h1>SUMAF AI</h1><p>يلزم إعداد اتصال Supabase وGateway.</p><code>.env.example</code></div></main>;
  if(!session)return <main className="login-shell"><form className="login-card" onSubmit={signIn}><div className="brand-mark">S</div><div className="eyebrow">SUMAF AI</div><h1>تسجيل الدخول</h1><p className="muted">ادخل إلى مساحة العمل البرمجية.</p><label>البريد الإلكتروني<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required/></label><label>كلمة المرور<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>{error&&<p className="notice error">{error}</p>}<button className="primary full" disabled={busy}>{busy?"جارٍ الدخول…":"دخول"}</button></form></main>;
  return <main className="ide-shell" dir="rtl">
    <header className="ide-topbar">
      <div className="ide-brand"><div className="brand-mark small">S</div><div><b>SUMAF AI</b><span>AI DEVELOPMENT WORKSPACE</span></div></div>
      <div className="ide-project"><Folder size={15}/><select value={projectId} onChange={e=>setProjectId(e.target.value)}><option value="">اختر المشروع</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><ChevronDown size={13}/></div>
      <div className="ide-actions"><span className="online-dot"/> متصل <button className="icon-button" title="تسجيل الخروج" onClick={()=>{void supabase?.auth.signOut();}}><LogOut size={16}/></button></div>
    </header>
    <div className="ide-body">
      {leftOpen&&<aside className="ide-explorer">
        <div className="pane-title"><span>المستكشف</span><button className="icon-button tiny" onClick={()=>setLeftOpen(false)}><PanelLeftClose size={14}/></button></div>
        <div className="repo-connect">
          <div className="eyebrow">GITHUB REPOSITORY</div>
          <form onSubmit={connectRepo}><div className="repo-fields"><input placeholder="Owner" value={owner} onChange={e=>setOwner(e.target.value)} required/><span>/</span><input placeholder="Repository" value={repository} onChange={e=>setRepository(e.target.value)} required/></div><input placeholder="Branch (اختياري)" value={branch} onChange={e=>setBranch(e.target.value)}/><button className="secondary full" disabled={busy||!projectId}><GitBranch size={14}/> ربط المستودع</button></form>
        </div>
        <div className="pane-subtitle"><FolderOpen size={14}/> ملفات المشروع <button className="icon-button tiny" onClick={refreshRepo} disabled={busy}><RefreshCw size={13}/></button></div>
        <div className="tree-list">{intelligence.contextFiles.map(f=><button key={f.path} className={selectedFile?.path===f.path?"tree-file active":"tree-file"} onClick={()=>setSelectedPath(f.path)}><FileCode2 size={14}/><span>{f.path}</span></button>)}</div>
        <div className="explorer-foot">{intelligence.repository.fullName||"لم يتم ربط مشروع بعد"}</div>
      </aside>}
      <section className="chat-pane">
        <div className="pane-title chat-title">{!leftOpen&&<button className="icon-button tiny" onClick={()=>setLeftOpen(true)}><PanelLeftClose size={14}/></button>}<span>المحادثة</span><span className="chat-model"><Sparkles size={13}/> SUMAF Agent</span>{!workOpen&&<button className="icon-button tiny" onClick={()=>setWorkOpen(true)}><PanelRightClose size={14}/></button>}</div>
        <div className="chat-scroll">
          {messages.length===0?<div className="chat-welcome"><div className="welcome-orb"><Bot size={32}/></div><h1>ماذا تريد أن نبني اليوم؟</h1><p>اكتب طلبك مباشرة، وسأساعدك في تخطيط العمل على مشروعك.</p></div>:messages.map((m,i)=><div className={"chat-message "+m.role} key={i}><div className="message-avatar">{m.role==="assistant"?<Sparkles size={15}/>: "أنت"}</div><div className="message-content">{m.text}</div></div>)}
          {busy&&<div className="chat-message assistant"><div className="message-avatar"><Bot size={15}/></div><div className="message-content"><Loader2 className="spin" size={16}/> جارٍ تحليل الطلب وإعداد الخطة…</div></div>}
        </div>
        {error&&<div className="notice error">{error}</div>}
        <form className="chat-composer" onSubmit={send}><textarea value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="اكتب ما تريد من SUMAF AI..." rows={2}/><div className="composer-tools"><div><button type="button" className="icon-button" title="إضافة ملف"><Paperclip size={16}/></button><button type="button" className="icon-button" title="خيارات"><Plus size={16}/></button></div><button className="send-button" disabled={!prompt.trim()||busy||!projectId} title="إرسال"><ArrowUp size={19}/></button></div></form>
        <div className="chat-disclaimer">قد تحتاج مقترحات التغيير إلى مراجعة وموافقة قبل التنفيذ.</div>
      </section>
      {workOpen&&<section className="workbench">
        <div className="pane-title"><span>مساحة العمل</span><div className="work-tabs"><button className={activeWorkTab==="editor"?"selected":"tab-button"} onClick={()=>setActiveWorkTab("editor")}><Code2 size={13}/> المحرر</button><button className={activeWorkTab==="preview"?"selected":"tab-button"} onClick={()=>setActiveWorkTab("preview")}><Eye size={13}/> المعاينة</button><button className={activeWorkTab==="terminal"?"selected":"tab-button"} onClick={()=>setActiveWorkTab("terminal")}><TerminalSquare size={13}/> Terminal</button><button className="icon-button tiny" onClick={()=>setWorkOpen(false)}><PanelRightClose size={14}/></button></div></div>
        {activeWorkTab==="editor"&&<><div className="editor-tab">{selectedFile?.path||"لم يتم اختيار ملف"} <span>READ ONLY</span></div>
        <div className="work-editor"><Editor height="100%" theme="vs-dark" language={languageFor(selectedFile?.path||"")} value={selectedFile?.content||"// ستظهر ملفات المشروع هنا بعد ربط مستودع GitHub.\n// اكتب طلبك في المحادثة لبدء تخطيط العمل."} options={{readOnly:true,minimap:{enabled:false},fontSize:13,automaticLayout:true,wordWrap:"on",scrollBeyondLastLine:false}}/></div></>}
        {activeWorkTab==="preview"&&<div className="work-preview"><iframe title="معاينة آمنة للمشروع" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={previewDocument}/></div>}
        {activeWorkTab==="terminal"&&<div className="work-terminal"><div className="terminal-caption">SUMAF TERMINAL · غير متصل</div><pre>~/workspace $ {selectedFile?"عرض "+selectedFile.path:"لا يوجد مشروع محدد"}{"\n"}تشغيل الأوامر معطل حتى توصيل Sandbox معزول والتحقق من سياسة التنفيذ.</pre></div>}
        <div className="work-output"><div className="output-head"><TerminalSquare size={14}/> النتائج</div>{plan?<><b>{plan.plan.summary}</b><p>{plan.plan.steps.length} خطوات مقترحة · {plan.plan.changes.length} تغييرات مقترحة</p>{plan.plan.changes.map(c=><div className="output-change" key={c.path}><FileCode2 size={13}/>{c.path}</div>)}</>:<p>ستظهر هنا خطة العمل ونتائج التنفيذ والمعاينة عند تفعيلها.</p>}</div>
        <div className="work-status"><span><i/> مساحة عمل متصلة</span><span>{intelligence.contextFiles.length} ملفات محملة</span></div>
      </section>}
    </div>
  </main>;
}
