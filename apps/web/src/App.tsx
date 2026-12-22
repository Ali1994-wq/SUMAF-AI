import { useEffect, useMemo, useState, type FormEvent } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import { applyPatch } from "diff";
import { Activity, ArrowRight, Check, CheckCircle2, ClipboardCheck, Code2, FileCode2, FolderGit2, GitBranch, Loader2, LogOut, RefreshCw, ShieldCheck, Sparkles, XCircle } from "lucide-react";
import { configurationReady, decideApproval, gateway, loadApprovals, loadProjects, loadWorkspaces, prepareApprovedPatch, supabase, type AgentPlan, type Approval, type PreparedPatch, type Project, type ProjectIntelligence, type Workspace } from "./lib/api";

type Notice = { kind: "error" | "success" | "info"; text: string };
const EMPTY_INTELLIGENCE: ProjectIntelligence = {
  repository: { fullName: "", branch: "", defaultBranch: "" },
  summary: { fileCount: 0, extensionCounts: {}, entryPoints: [], manifests: [], hasReadme: false },
  dependencies: {}, contextFiles: [], limits: { filesIncluded: 0, bytesIncluded: 0, maxFiles: 20, maxBytes: 100000 }
};

function languageFor(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  const map: Record<string, string> = { ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", json: "json", py: "python", md: "markdown", css: "css", html: "html", sql: "sql", yml: "yaml", yaml: "yaml", sh: "shell", rs: "rust", go: "go" };
  return map[ext || ""] || "plaintext";
}

function App() {
  const [session, setSession] = useState<any>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [owner, setOwner] = useState("");
  const [repository, setRepository] = useState("");
  const [branch, setBranch] = useState("");
  const [goal, setGoal] = useState("");
  const [intelligence, setIntelligence] = useState<ProjectIntelligence>(EMPTY_INTELLIGENCE);
  const [selectedPath, setSelectedPath] = useState("");
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [activeTab, setActiveTab] = useState<"files" | "changes" | "approvals">("files");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [preparedPatches, setPreparedPatches] = useState<Record<string, PreparedPatch>>({});

  const token = session?.access_token as string | undefined;
  const selectedFile = useMemo(() => intelligence.contextFiles.find(file => file.path === selectedPath) || intelligence.contextFiles[0], [intelligence.contextFiles, selectedPath]);
  const firstChange = plan?.plan.changes[0];
  const original = firstChange ? intelligence.contextFiles.find(file => file.path === firstChange.path)?.content || "" : "";

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!token || !supabase) return;
    setBusy(true);
    loadWorkspaces(token).then(items => {
      setWorkspaces(items);
      if (!workspaceId && items[0]) setWorkspaceId(items[0].id);
    }).catch(error => setNotice({ kind: "error", text: error.message })).finally(() => setBusy(false));
  }, [token]);

  useEffect(() => {
    if (!workspaceId || !supabase) return;
    loadProjects(supabase, workspaceId).then(items => {
      setProjects(items);
      setProjectId(current => items.some(item => item.id === current) ? current : (items[0]?.id || ""));
    }).catch(error => setNotice({ kind: "error", text: error.message }));
  }, [workspaceId]);


  useEffect(() => {
    if (!token || !workspaceId) { setApprovals([]); return; }
    loadApprovals(token, workspaceId).then(setApprovals)
      .catch(error => setNotice({ kind: "error", text: error.message }));
  }, [token, workspaceId]);

  async function refreshApprovals() {
    if (!token || !workspaceId) return;
    setBusy(true);
    try { setApprovals(await loadApprovals(token, workspaceId)); }
    catch (error: any) { setNotice({ kind: "error", text: error.message }); }
    finally { setBusy(false); }
  }

  async function retryPatchPreparation(approval: Approval) {
    if (!token) return;
    setBusy(true); setNotice(null);
    try {
      const prepared = await prepareApprovedPatch(token, approval.id);
      setPreparedPatches(current => ({ ...current, [approval.id]: prepared }));
      setNotice({ kind: "success", text: "Approved patch revalidated against the latest repository snapshot. No files were written." });
    } catch (error: any) { setNotice({ kind: "error", text: error.message }); }
    finally { setBusy(false); }
  }

  async function handleApproval(approval: Approval, decision: "approved" | "rejected") {
    if (!token) return;
    setBusy(true); setNotice(null);
    try {
      await decideApproval(token, approval.id, decision, approval.proposal_digest);
      if (decision === "approved") {
        const prepared = await prepareApprovedPatch(token, approval.id);
        setPreparedPatches(current => ({ ...current, [approval.id]: prepared }));
        setNotice({ kind: "success", text: "Approved. Patch validated against the latest GitHub snapshot; no repository files were written." });
      } else {
        setNotice({ kind: "info", text: "Proposal rejected. No code was changed." });
      }
      setApprovals(await loadApprovals(token, workspaceId));
    } catch (error: any) {
      setNotice({ kind: "error", text: error.message });
      try { setApprovals(await loadApprovals(token, workspaceId)); } catch {}
    } finally { setBusy(false); }
  }

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true); setNotice(null);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) setNotice({ kind: "error", text: error.message });
    else setSession(data.session);
  }

  async function signOut() {
    await supabase?.auth.signOut();
    setSession(null); setWorkspaces([]); setProjects([]); setIntelligence(EMPTY_INTELLIGENCE); setPlan(null);
  }

  async function connectRepository(event: React.FormEvent) {
    event.preventDefault();
    if (!token || !projectId) return;
    setBusy(true); setNotice(null);
    try {
      await gateway("/api/v1/projects/" + projectId + "/git-source", token, {
        method: "PUT", body: JSON.stringify({ workspaceId, owner, repository, branch: branch || undefined })
      });
      const result = await gateway<{ intelligence: ProjectIntelligence }>("/api/v1/projects/" + projectId + "/intelligence?workspaceId=" + encodeURIComponent(workspaceId), token);
      setIntelligence(result.intelligence);
      setSelectedPath(result.intelligence.contextFiles[0]?.path || "");
      setPlan(null);
      setNotice({ kind: "success", text: "Repository connected. Read-only project snapshot loaded." });
    } catch (error: any) { setNotice({ kind: "error", text: error.message }); }
    finally { setBusy(false); }
  }

  async function refreshIntelligence() {
    if (!token || !projectId) return;
    setBusy(true);
    try {
      const result = await gateway<{ intelligence: ProjectIntelligence }>("/api/v1/projects/" + projectId + "/intelligence?workspaceId=" + encodeURIComponent(workspaceId), token);
      setIntelligence(result.intelligence);
      setSelectedPath(result.intelligence.contextFiles[0]?.path || "");
      setNotice({ kind: "success", text: "Project snapshot refreshed." });
    } catch (error: any) { setNotice({ kind: "error", text: error.message }); }
    finally { setBusy(false); }
  }

  async function createPlan(event: React.FormEvent) {
    event.preventDefault();
    if (!token || !projectId || goal.trim().length < 3) return;
    setBusy(true); setNotice(null);
    try {
      const result = await gateway<AgentPlan>("/api/v1/agents/plan", token, {
        method: "POST",
        body: JSON.stringify({ workspaceId, projectId, goal, idempotencyKey: crypto.randomUUID() })
      });
      setPlan(result);
      setActiveTab(result.plan.changes.length ? "changes" : "files");
      setNotice({ kind: "success", text: result.requiresApproval ? "Proposal saved and awaiting approval. No code was executed." : "Analysis task queued. No code was executed." });
    } catch (error: any) { setNotice({ kind: "error", text: error.message }); }
    finally { setBusy(false); }
  }

  if (!configurationReady || !supabase) {
    return <main className="setup"><div className="setup-card"><div className="brand-mark">S</div><h1>SUMAF AI</h1><p>Code Workspace configuration required</p><p className="muted">Set VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY and VITE_GATEWAY_URL in the web environment. Never put a service-role key or provider secret in browser variables.</p><code>.env.example</code></div></main>;
  }

  if (!session) {
    return <main className="login-shell"><form className="login-card" onSubmit={signIn}><div className="brand-mark">S</div><div className="eyebrow">SUMAF AI ENGINEERING</div><h1>Sign in to Code Workspace</h1><p className="muted">Use your SUMAF AI Supabase account.</p><label>Email<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required /></label><label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required /></label><button className="primary full" disabled={busy}>{busy ? <Loader2 className="spin" size={16}/> : "Sign in"}</button>{notice && <p className="notice error">{notice.text}</p>}</form></main>;
  }

  return <main className="workspace">
    <header className="topbar"><div className="brand"><div className="brand-mark small">S</div><div><strong>SUMAF AI</strong><span>CODE WORKSPACE</span></div></div><div className="top-actions"><button className="secondary nav-approvals" onClick={()=>setActiveTab("approvals")}><ClipboardCheck size={14}/> Approvals {approvals.filter(item=>item.status==="pending").length ? <b>{approvals.filter(item=>item.status==="pending").length}</b> : null}</button><span className="connection"><i/> Gateway session</span><span className="user-email">{session.user?.email}</span><button className="icon-button" onClick={signOut} title="Sign out"><LogOut size={17}/></button></div></header>
    <section className="projectbar">
      <div className="select-wrap"><label>WORKSPACE</label><select value={workspaceId} onChange={e=>setWorkspaceId(e.target.value)}>{workspaces.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
      <div className="select-wrap"><label>PROJECT</label><select value={projectId} onChange={e=>setProjectId(e.target.value)}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <div className="project-meta"><ShieldCheck size={15}/> Workspace-scoped access</div>
    </section>
    <div className="layout">
      <aside className="sidebar">
        <div className="side-heading"><FolderGit2 size={16}/> Repository</div>
        <form className="connect-form" onSubmit={connectRepository}>
          <div className="input-row"><input placeholder="GitHub owner" value={owner} onChange={e=>setOwner(e.target.value)} required/><span>/</span><input placeholder="repository" value={repository} onChange={e=>setRepository(e.target.value)} required/></div>
          <input placeholder="Branch (default branch if empty)" value={branch} onChange={e=>setBranch(e.target.value)}/>
          <button className="secondary full" disabled={busy || !projectId}><GitBranch size={15}/> Connect public repository</button>
        </form>
        <div className="side-heading files-heading"><FileCode2 size={16}/> Explorer <button className="icon-button tiny" onClick={refreshIntelligence} disabled={busy || !intelligence.repository.fullName} title="Refresh"><RefreshCw size={14}/></button></div>
        <div className="file-list">{intelligence.contextFiles.map(file=><button key={file.path} className={"file-item "+(selectedFile?.path===file.path?"selected":"")} onClick={()=>{setSelectedPath(file.path);setActiveTab("files");}}><FileCode2 size={14}/><span>{file.path}</span></button>)}</div>
        <div className="repo-foot"><span>{intelligence.repository.fullName || "No repository connected"}</span>{intelligence.repository.branch && <span><GitBranch size={12}/>{intelligence.repository.branch}</span>}</div>
      </aside>
      <section className="main-panel">
        <div className="summary-row">
          <div><div className="eyebrow">PROJECT INTELLIGENCE</div><h2>{intelligence.repository.fullName || "Connect a repository to begin"}</h2><p>{intelligence.summary.fileCount ? intelligence.summary.fileCount+" files discovered · "+intelligence.limits.filesIncluded+" files loaded into bounded context" : "Repository tree, manifests, entry points and dependencies will appear here."}</p></div>
          <div className="summary-stats"><div><strong>{intelligence.summary.fileCount}</strong><span>Files</span></div><div><strong>{Object.keys(intelligence.dependencies).length}</strong><span>Stacks</span></div><div><strong>{intelligence.summary.entryPoints.length}</strong><span>Entry points</span></div></div>
        </div>
        {notice && <div className={"notice "+notice.kind}>{notice.text}</div>}
        <div className="tabs"><button className={activeTab==="files"?"active":""} onClick={()=>setActiveTab("files")}><Code2 size={15}/> Source</button><button className={activeTab==="changes"?"active":""} onClick={()=>setActiveTab("changes")}><Activity size={15}/> Proposed changes {plan?.plan.changes.length ? <b>{plan.plan.changes.length}</b> : null}</button><button className={activeTab==="approvals"?"active":""} onClick={()=>setActiveTab("approvals")}><ClipboardCheck size={15}/> Approval queue {approvals.filter(item=>item.status==="pending").length ? <b>{approvals.filter(item=>item.status==="pending").length}</b> : null}</button></div>
        {activeTab==="approvals" ? <div className="approval-panel"><div className="approval-toolbar"><div><strong>Approval queue</strong><span>Owner/admin decision required · digest-bound approval</span></div><button className="icon-button" onClick={refreshApprovals} disabled={busy}><RefreshCw size={14}/></button></div>{approvals.length ? approvals.map(approval=><article className="approval-card" key={approval.id}><div className="approval-head"><div><strong>{approval.task?.input?.plan?.summary || approval.action}</strong><span>{approval.task?.kind || "task"} · {approval.task?.id || approval.task_id}</span></div><span className={"approval-state "+approval.status}>{approval.status}</span></div><p>{approval.task?.input?.goal || "No task goal supplied."}</p>{approval.task?.input?.plan?.changes?.map(change=><div className="approval-change" key={change.path}><strong>{change.path}</strong><span>{change.rationale}</span></div>)}<div className="digest">Approval digest <code>{approval.proposal_digest}</code></div>{approval.status==="pending" ? <div className="approval-actions"><button className="secondary reject" disabled={busy} onClick={()=>handleApproval(approval,"rejected")}><XCircle size={14}/> Reject</button><button className="primary" disabled={busy} onClick={()=>handleApproval(approval,"approved")}><CheckCircle2 size={14}/> Approve & validate patch</button></div> : null}{approval.status==="approved" && !preparedPatches[approval.id] ? <div className="approval-actions"><button className="secondary" disabled={busy} onClick={()=>retryPatchPreparation(approval)}><RefreshCw size={14}/> Validate approved patch</button></div> : null}{preparedPatches[approval.id] ? <div className="prepared-result"><div><CheckCircle2 size={15}/> Patch validated · no files written</div><code>{preparedPatches[approval.id]?.preparedPatch.patchDigest}</code>{preparedPatches[approval.id]?.preparedPatch.files.map(file=><div className="prepared-file" key={file.path}><strong>{file.path}</strong><Editor height="180px" theme="vs-dark" language={languageFor(file.path)} value={file.content} options={{readOnly:true,minimap:{enabled:false},fontSize:12,automaticLayout:true,wordWrap:"on"}} /></div>)}</div> : null}</article>) : <div className="empty-state">No approval records for this workspace.</div>}</div> : activeTab==="files" ? <div className="editor-wrap"><div className="editor-title"><span>{selectedFile?.path || "No file selected"}</span><span>READ ONLY</span></div><Editor height="100%" theme="vs-dark" language={languageFor(selectedFile?.path || "")} value={selectedFile?.content || "// Connect a public GitHub repository to inspect its source."} options={{readOnly:true,minimap:{enabled:false},fontSize:13,scrollBeyondLastLine:false,wordWrap:"on",automaticLayout:true,renderLineHighlight:"none"}} /></div> :
          <div className="changes-panel">{plan ? <><div className="plan-summary"><Sparkles size={16}/><div><strong>{plan.plan.summary}</strong><span>{plan.requiresApproval ? "Awaiting approval · no execution" : "Analysis queued · no execution"}</span></div></div>{plan.plan.changes.length ? plan.plan.changes.map(change=><div className="diff-card" key={change.path}><div className="diff-heading"><FileCode2 size={14}/><strong>{change.path}</strong><span>{change.rationale}</span></div><DiffEditor height="300px" theme="vs-dark" language={languageFor(change.path)} original={original} modified={(() => { const patched = applyPatch(original, change.unifiedDiff); return typeof patched === "string" ? patched : "// Patch does not apply cleanly to the current snapshot. Review the unified diff in the proposal details."; })()} options={{readOnly:true,renderSideBySide:true,minimap:{enabled:false},fontSize:12,automaticLayout:true}} /></div>) : <div className="empty-state">No file changes were proposed. Review the plan and risks below.</div>}<div className="plan-lists"><div><strong>Execution steps</strong>{plan.plan.steps.map((item,i)=><p key={i}>{i+1}. {item}</p>)}</div><div><strong>Risks</strong>{plan.plan.risks.map((item,i)=><p key={i}>{item}</p>)}</div><div><strong>Suggested tests</strong>{plan.plan.tests.map((item,i)=><p key={i}>{item}</p>)}</div></div><div className="digest">Proposal digest <code>{plan.proposalDigest}</code></div></> : <div className="empty-state">No proposal yet. Describe the change you want the agent to plan.</div>}</div>}
        <form className="agent-composer" onSubmit={createPlan}><div className="composer-title"><Sparkles size={16}/> Agent Planner <span>PLAN ONLY · APPROVAL REQUIRED FOR CHANGES</span></div><textarea value={goal} onChange={e=>setGoal(e.target.value)} placeholder="Describe the engineering task. The agent will inspect the connected project and propose a reviewable diff..." rows={3}/><div className="composer-footer"><span>{intelligence.repository.fullName ? "Repository context attached automatically" : "Connect a repository to attach project context"}</span><button className="primary" disabled={busy || !projectId || goal.trim().length<3}>{busy ? <Loader2 className="spin" size={16}/> : <><Sparkles size={15}/> Generate plan <ArrowRight size={15}/></>}</button></div></form>
      </section>
    </div>
    <footer className="statusbar"><span><i/> Secure session</span><span><Check size={13}/> Read-only repository access</span><span>SUMAF AI · Engineering Workspace</span></footer>
  </main>;
}

export default App;
