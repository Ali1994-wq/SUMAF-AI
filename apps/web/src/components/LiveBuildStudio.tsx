import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, ArrowDownToLine, CheckCircle2, Clock3, Code2, FileArchive, Loader2, MonitorSmartphone, Play, RefreshCw, TerminalSquare, XCircle, Radio } from "lucide-react";
import { gateway } from "../lib/api";

type BuildTask = { id:string; title:string; status:string; result:any; escalation_reason?:string|null; created_at:string; updated_at:string };
type BuildEvent = { id:number; sequence:number; channel:string; message:string; created_at:string };
type Props = { client:any; token:string; workspaceId:string; projectId:string; previewDocument:string };
const COMMANDS:Record<string,string[]>={"pnpm install":["pnpm","install"],"npm install":["npm","install"],"pnpm run build":["pnpm","run","build"],"npm run build":["npm","run","build"],"pnpm test":["pnpm","test"],"npm test":["npm","test"]};
const STAGES=["استلام أمر البناء","تشغيل الأمر على Termux","فحص وتجميع الملفات","إنتاج حزمة التنزيل"];

export default function LiveBuildStudio({client,token,workspaceId,projectId,previewDocument}:Props){
 const [command,setCommand]=useState("pnpm run build");
 const [previewCommand,setPreviewCommand]=useState("npm run dev -- --host 127.0.0.1 --port 4173 --strictPort");
 const [previewPort,setPreviewPort]=useState("4173");
 const [task,setTask]=useState<BuildTask|null>(null);
 const [events,setEvents]=useState<BuildEvent[]>([]);
 const [busy,setBusy]=useState(false);
 const [previewBusy,setPreviewBusy]=useState(false);
 const [previewUrl,setPreviewUrl]=useState("");
 const [notice,setNotice]=useState("");
 const [downloadBusy,setDownloadBusy]=useState(false);
 const [view,setView]=useState<"device"|"logs">("device");
 const [artifact,setArtifact]=useState<{filename:string;size_bytes:number}|null>(null);
 const [approvalId,setApprovalId]=useState<string|null>(null);
 const [approvalBusy,setApprovalBusy]=useState(false);
 const [startedAt,setStartedAt]=useState<number|null>(null);
 const terminalText=useMemo(()=>events.map(e=>`[${e.channel.toUpperCase()}] ${e.message}`).join("\n"),[events]);
 const readPreviewUrl=(value:any):string=>{
  let current=value;
  for(let i=0;i<3;i++){
   if(!current||typeof current!=="object")break;
   if(typeof current.preview_url==="string"&&/^http:\/\/127\.0\.0\.1:\d{2,5}\//.test(current.preview_url))return current.preview_url;
   if(typeof current.stdout==="string"){try{current=JSON.parse(current.stdout);continue;}catch{break;}}
   if(current.result){current=current.result;continue;}
   break;
  }
  return "";
 };
 useEffect(()=>{
  let cancelled=false;
  if(!projectId||!client)return;
  void (async()=>{
   const {data,error}=await client.schema("sumaf_ai").from("tasks").select("id,title,status,result,escalation_reason,created_at,updated_at")
    .eq("project_id",projectId).eq("task_type","project_command").order("created_at",{ascending:false}).limit(1).maybeSingle();
   if(!cancelled&&!error&&data){setTask(data as BuildTask);setPreviewUrl(readPreviewUrl(data.result));setStartedAt(new Date(data.created_at).getTime());if(["queued","awaiting_approval"].includes(data.status)){const approval=await client.schema("sumaf_ai").from("approvals").select("id").eq("task_id",data.id).eq("decision","pending").maybeSingle();if(!cancelled&&approval.data?.id)setApprovalId(approval.data.id);}}
  })();
  return()=>{cancelled=true;};
 },[client,projectId]);
 const refresh=useCallback(async()=>{
  if(!task?.id)return;
  const [taskResult,eventResult,artifactResult]=await Promise.all([
   client.schema("sumaf_ai").from("tasks").select("id,title,status,result,escalation_reason,created_at,updated_at").eq("id",task.id).maybeSingle(),
   client.schema("sumaf_ai").from("build_events").select("id,sequence,channel,message,created_at").eq("task_id",task.id).order("sequence",{ascending:true}).limit(500),
   client.schema("sumaf_ai").from("build_artifacts").select("filename,size_bytes").eq("task_id",task.id).maybeSingle()
  ]);
  if(taskResult.error)throw taskResult.error;
  if(taskResult.data){setTask(taskResult.data as BuildTask);const url=readPreviewUrl(taskResult.data.result);if(url)setPreviewUrl(url);}
  if(!eventResult.error)setEvents((eventResult.data||[]) as BuildEvent[]);
  if(!artifactResult.error&&artifactResult.data)setArtifact(artifactResult.data);
 },[client,task?.id]);
 useEffect(()=>{if(!task?.id)return;let stopped=false;const tick=async()=>{if(stopped)return;try{await refresh();}catch(e:any){setNotice(e.message||"تعذر تحديث سجل البناء.");}};void tick();const polling=["queued","awaiting_approval","running"].includes(task.status);const id=polling?window.setInterval(()=>void tick(),1200):null;return()=>{stopped=true;if(id!==null)window.clearInterval(id);};},[task?.id,task?.status,refresh]);
 async function startBuild(){
  if(!token||!workspaceId||!projectId){setNotice("اختر مشروعاً وسجّل الدخول أولاً.");return;}
  setBusy(true);setNotice("");setEvents([]);setArtifact(null);setTask(null);setApprovalId(null);setStartedAt(Date.now());
  try{
   const created=await gateway<any>("/tasks",token,{method:"POST",body:JSON.stringify({title:"بناء المشروع عبر Termux: "+command,task_type:"project_command",project_id:projectId,input_context:{argv:COMMANDS[command],cwd:".",timeout_seconds:540}})});
   const next=(created.task||created) as BuildTask;
   if(!next?.id)throw new Error("لم يرجع الخادم رقم مهمة البناء.");
   let pendingApprovalId=typeof created.approval?.id==="string"?created.approval.id:null;
   if(!pendingApprovalId){const pending=await client.schema("sumaf_ai").from("approvals").select("id").eq("task_id",next.id).eq("decision","pending").maybeSingle();pendingApprovalId=pending.data?.id||null;}
   setTask(next);setApprovalId(pendingApprovalId);setNotice(pendingApprovalId?"تم إنشاء المهمة. يلزم اعتماد أمر البناء قبل أن يبدأ Termux التنفيذ.":"تم إنشاء مهمة البناء وإرسالها إلى طابور Termux.");
   window.setTimeout(()=>void refresh(),250);
  }catch(e:any){setNotice(e.message||"تعذر إرسال أمر البناء إلى Termux.");}
  finally{setBusy(false);}
 }

 async function startPreview(){
  if(!token||!workspaceId||!projectId){setNotice("اختر مشروعاً وسجّل الدخول أولاً.");return;}
  const port=Number(previewPort);
  if(!previewCommand.trim()||!Number.isInteger(port)||port<1024||port>65535){setNotice("أدخل أمر تشغيل صالحاً ومنفذاً بين 1024 و65535.");return;}
  setPreviewBusy(true);setNotice("جارٍ تشغيل خادم التطوير داخل Termux…");setPreviewUrl("");setEvents([]);setArtifact(null);setApprovalId(null);setStartedAt(Date.now());
  try{
   const created=await gateway<any>("/tasks",token,{method:"POST",body:JSON.stringify({title:"تشغيل Live Preview عبر Termux",task_type:"project_command",project_id:projectId,input_context:{argv:["bash","-lc",previewCommand.trim()],cwd:".",timeout_seconds:45,preview:true,port}})});
   const next=(created.task||created) as BuildTask;
   if(!next?.id)throw new Error("لم يرجع Gateway رقم مهمة المعاينة.");
   setTask(next);setNotice("تم إرسال تشغيل خادم التطوير. يجري فحص المنفذ 4173 على الهاتف.");
   window.setTimeout(()=>void refresh(),350);
  }catch(e:any){setNotice(e.message||"تعذر تشغيل خادم المعاينة على Termux.");}
  finally{setPreviewBusy(false);}
 }

 async function stopPreview(){
  if(!token||!workspaceId||!projectId)return;
  setPreviewBusy(true);setNotice("جارٍ إيقاف خادم المعاينة على Termux…");
  try{
   const created=await gateway<any>("/tasks",token,{method:"POST",body:JSON.stringify({title:"إيقاف Live Preview عبر Termux",task_type:"project_command",project_id:projectId,input_context:{argv:["bash","-lc","true"],cwd:".",timeout_seconds:10,preview_action:"stop"}})});
   const next=(created.task||created) as BuildTask;
   if(!next?.id)throw new Error("لم يرجع Gateway رقم مهمة الإيقاف.");
   setTask(next);setPreviewUrl("");setNotice("تم إرسال طلب إيقاف المعاينة.");
   window.setTimeout(()=>void refresh(),300);
  }catch(e:any){setNotice(e.message||"تعذر إيقاف خادم المعاينة.");}
  finally{setPreviewBusy(false);}
 }
 async function approveBuild(){
  if(!approvalId||!token)return;setApprovalBusy(true);setNotice("");
  try{await gateway(`/approvals/${encodeURIComponent(approvalId)}/decision`,token,{method:"POST",body:JSON.stringify({decision:"approved"})});setApprovalId(null);setNotice("تم اعتماد أمر البناء. ينتظر الآن استلام Termux للمهمة.");await refresh();}
  catch(e:any){setNotice(e.message||"تعذر اعتماد أمر البناء.");}
  finally{setApprovalBusy(false);}
 }
 async function downloadArtifact(){
  if(!task?.id)return;setDownloadBusy(true);setNotice("");
  try{
   const result=await gateway<{downloadUrl:string;filename:string}>(`/builds/${encodeURIComponent(task.id)}/download`,token);
   const response=await fetch(result.downloadUrl);if(!response.ok)throw new Error("تعذر تنزيل ملف البناء.");
   const blob=await response.blob(),url=URL.createObjectURL(blob),anchor=document.createElement("a");
   anchor.href=url;anchor.download=result.filename||"sumaf-build.zip";document.body.appendChild(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e:any){setNotice(e.message||"تعذر تنزيل الحزمة.");}
  finally{setDownloadBusy(false);}
 }
 const running=task?.status==="running",awaitingApproval=["queued","awaiting_approval"].includes(task?.status||"")&&!!approvalId,done=task?.status==="completed",failed=["failed","escalated","cancelled"].includes(task?.status||"");
 return <div className="live-build-studio" dir="rtl">
  <div className="live-build-head"><div><small>SUMAF AI · TERMUX EXECUTION</small><h3><Activity size={17}/> مراقبة البناء المباشر</h3><p>تنفيذ حقيقي على الهاتف مع سجل الأحداث وملف قابل للتنزيل.</p></div><span className={running?"live-status running":done?"live-status success":failed?"live-status failed":"live-status idle"}>{previewUrl?"المعاينة تعمل":running?"قيد التنفيذ":done?"اكتمل التنفيذ":failed?"فشل التنفيذ":awaitingApproval?"بانتظار الموافقة":task?.status==="awaiting_approval"?"مطلوب اعتماد":"جاهز"}</span></div>
  <div className="live-build-controls"><label>أمر خادم المعاينة<input value={previewCommand} onChange={e=>setPreviewCommand(e.target.value)} disabled={busy||previewBusy||running}/></label><label className="live-preview-port">المنفذ<input type="number" min="1024" max="65535" value={previewPort} onChange={e=>setPreviewPort(e.target.value)} disabled={busy||previewBusy||running}/></label><label>أمر البناء<select value={command} onChange={e=>setCommand(e.target.value)} disabled={busy||running}>{Object.keys(COMMANDS).map(value=><option key={value}>{value}</option>)}</select></label><button className="live-build-start" onClick={()=>void startBuild()} disabled={busy||previewBusy||running||!projectId}><Play size={14}/>{busy?"جارٍ الإرسال…":"بدء البناء على Termux"}</button><button className="live-build-start" onClick={()=>void startPreview()} disabled={busy||previewBusy||running||!projectId}><Radio size={14}/>{previewBusy?"جارٍ تشغيل المعاينة…":"تشغيل Live Preview"}</button>{previewUrl&&<button className="live-build-refresh" onClick={()=>void stopPreview()} disabled={previewBusy||running}><XCircle size={14}/> إيقاف المعاينة</button>}<button className="live-build-refresh" onClick={()=>void refresh()} disabled={!task||busy}><RefreshCw size={14}/></button></div>
  <div className="live-build-grid">
   <section className="live-device-card"><div className="live-card-title"><MonitorSmartphone size={15}/> شاشة الجهاز اللوحي <span>Responsive Preview</span></div><div className="live-tablet-frame"><div className="live-tablet-camera"/><div className="live-tablet-screen"><div className="live-tablet-top"><span>SUMAF BUILD DEVICE</span><span>{running?"LIVE":done?"READY":"PREVIEW"}</span></div><iframe title="معاينة شاشة الجهاز اللوحي" src={previewUrl||undefined} srcDoc={previewUrl?undefined:previewDocument} sandbox="allow-scripts allow-same-origin allow-forms allow-popups"/><div className="live-tablet-bottom"><i/><span>معاينة المشروع</span><i/></div></div></div><div className="live-device-caption">{previewUrl?<>خادم التطوير يعمل على الهاتف: <a href={previewUrl} target="_blank" rel="noreferrer">{previewUrl}</a></>:"المعاينة الثابتة ظاهرة الآن. اضغط تشغيل Live Preview لبدء خادم التطوير الفعلي داخل Termux."}</div></section>
   <section className="live-progress-card"><div className="live-card-title"><Activity size={15}/> مراحل التنفيذ</div>{STAGES.map((stage,index)=>{const complete=index===0?!!task:index===1?!!(running||done):index===2?done&&Number.isFinite(Number(task?.result?.synced_file_changes)):!!artifact;const active=index===1&&running||index===3&&done&&!artifact;const label=complete?"اكتملت":active?"تعمل الآن":index===3&&done?"لم تتوفر حزمة": "بانتظار المرحلة";return <div className="live-stage" key={stage}><span className={complete?"stage-icon complete":active?"stage-icon active":"stage-icon"}>{complete?<CheckCircle2 size={15}/>:active?<Loader2 size={15} className="spin"/>:<Clock3 size={15}/>}</span><div><b>{stage}</b><small>{label}</small></div></div>;})}<div className="live-metrics"><div><small>الأحداث</small><b>{events.length}</b></div><div><small>التحذيرات</small><b>{events.filter(e=>e.channel==="stderr").length}</b></div><div><small>الملفات المتزامنة</small><b>{Number(task?.result?.synced_file_changes||0)}</b></div></div>{startedAt&&<small className="live-duration">بدأت: {new Date(startedAt).toLocaleTimeString("ar")}</small>}</section>
  </div>
  <div className="live-build-tabs"><button className={view==="device"?"selected":""} onClick={()=>setView("device")}><MonitorSmartphone size={14}/> الجهاز</button><button className={view==="logs"?"selected":""} onClick={()=>setView("logs")}><TerminalSquare size={14}/> السجل المباشر ({events.length})</button>{artifact&&<button className="live-download" onClick={()=>void downloadArtifact()} disabled={downloadBusy}><ArrowDownToLine size={15}/>{downloadBusy?"جارٍ التنزيل…":"تنزيل"}</button>}</div>
  {view==="logs"?<pre className="live-build-logs">{terminalText||"بانتظار أول حدث من Termux…"}</pre>:<div className="live-build-summary"><div><Code2 size={16}/><span>{task?.title||"لم تبدأ عملية بناء بعد"}</span></div><small>{task?"حالة المهمة: "+task.status:"اختر أمراً لبدء البناء الفعلي."}</small>{artifact&&<div className="live-artifact"><FileArchive size={17}/><span>{artifact.filename} · {(artifact.size_bytes/1024/1024).toFixed(2)} MB</span><button onClick={()=>void downloadArtifact()} disabled={downloadBusy}><ArrowDownToLine size={15}/> تنزيل</button></div>}{failed&&<p className="live-error"><XCircle size={15}/>{task?.escalation_reason||task?.result?.stderr||"فشل أمر البناء. راجع سجل التنفيذ."}</p>}{done&&!artifact&&<p className="live-warning"><AlertTriangle size={15}/> اكتمل الأمر، لكن لم تُسجل حزمة تنزيل لهذا التنفيذ.</p>}</div>}
  {approvalId&&["queued","awaiting_approval"].includes(task?.status||"")&&<button className="live-approve-build" onClick={()=>void approveBuild()} disabled={approvalBusy}><CheckCircle2 size={15}/>{approvalBusy?"جارٍ الاعتماد…":"موافقة وبدء البناء"}</button>}
  {notice&&<p className="live-build-notice" role="status">{notice}</p>}
 </div>;
}
