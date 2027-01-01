import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, ArrowDownToLine, CheckCircle2, Clock3, Code2, Download, FileArchive, Loader2, MonitorSmartphone, Play, RefreshCw, TerminalSquare, XCircle } from "lucide-react";
import { gateway } from "../lib/api";

type BuildTask = { id:string; title:string; status:string; result:any; escalation_reason?:string|null; created_at:string; updated_at:string };
type BuildEvent = { id:number; sequence:number; channel:string; message:string; created_at:string };
type BuildActivityItem = { id:string; label:string; status:"running"|"completed"|"failed"|"info"; detail?:string };
type Props = { client:any; token:string; workspaceId:string; projectId:string; taskId?:string|null; activity?:BuildActivityItem[]; planText?:string };
const DEFAULT_COMMAND="pnpm run build";
const STAGES=["استلام الطلب وتحليل المشروع","تثبيت الحزم وتنفيذ البناء على Termux","تشغيل خادم التطوير والتحقق من المعاينة","عرض المعاينة الحية وتجهيز الحزمة"];

export default function LiveBuildStudio({client,token,workspaceId,projectId,taskId=null,activity=[],planText=""}:Props){
 const [command,setCommand]=useState(DEFAULT_COMMAND);
 const [previewCommand,setPreviewCommand]=useState("pnpm run dev -- --host 127.0.0.1 --port 4173 --strictPort");
 const [previewBusy,setPreviewBusy]=useState(false);
 const [previewPort,setPreviewPort]=useState(4173);
 const [task,setTask]=useState<BuildTask|null>(null);
 const [events,setEvents]=useState<BuildEvent[]>([]);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [downloadBusy,setDownloadBusy]=useState(false);
 const [view,setView]=useState<"device"|"logs">("device");
 const [artifact,setArtifact]=useState<{filename:string;size_bytes:number}|null>(null);
 const [approvalId,setApprovalId]=useState<string|null>(null);
 const [approvalBusy,setApprovalBusy]=useState(false);
 const [startedAt,setStartedAt]=useState<number|null>(null);
 const terminalText=useMemo(()=>events.map(e=>`[${e.channel.toUpperCase()}] ${e.message}`).join("\n"),[events]);
 function readPreviewUrl(value:any):string{
  const pending=[value];
  while(pending.length){
   const current=pending.shift();
   if(typeof current==="string"){
    const match=current.match(/http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}\/?/i);
    if(match?.[0])return match[0];
    try{const parsed=JSON.parse(current);if(parsed&&typeof parsed==="object")pending.push(parsed);}catch{}
   }else if(current&&typeof current==="object"){
    for(const key of ["preview_url","local_preview_url","stdout","preview","build","result"])if(current[key])pending.push(current[key]);
   }
  }
  return "";
 }
 const previewUrl=useMemo(()=>readPreviewUrl(task?.result)||readPreviewUrl(events.map(event=>event.message).join("\n")),[task?.result,events]);
 useEffect(()=>{
  let cancelled=false;
  if(!projectId||!client)return;
  setTask(null);setEvents([]);setArtifact(null);setApprovalId(null);setStartedAt(null);
  void (async()=>{
   let query=client.schema("sumaf_ai").from("tasks").select("id,title,status,result,escalation_reason,created_at,updated_at").eq("task_type","project_command");
   query=taskId?query.eq("id",taskId):query.eq("project_id",projectId).order("created_at",{ascending:false}).limit(1);
   const {data,error}=await query.maybeSingle();
   if(!cancelled&&!error&&data){setTask(data as BuildTask);setStartedAt(new Date(data.created_at).getTime());if(["queued","awaiting_approval"].includes(data.status)){const approval=await client.schema("sumaf_ai").from("approvals").select("id").eq("task_id",data.id).eq("decision","pending").maybeSingle();if(!cancelled&&approval.data?.id)setApprovalId(approval.data.id);}}
  })();
  return()=>{cancelled=true;};
 },[client,projectId,taskId]);
 const refresh=useCallback(async()=>{
  if(!task?.id)return;
  const [taskResult,eventResult,artifactResult]=await Promise.all([
   client.schema("sumaf_ai").from("tasks").select("id,title,status,result,escalation_reason,created_at,updated_at").eq("id",task.id).maybeSingle(),
   client.schema("sumaf_ai").from("build_events").select("id,sequence,channel,message,created_at").eq("task_id",task.id).order("sequence",{ascending:true}).limit(500),
   client.schema("sumaf_ai").from("build_artifacts").select("filename,size_bytes").eq("task_id",task.id).maybeSingle()
  ]);
  if(taskResult.error)throw taskResult.error;
  if(taskResult.data)setTask(taskResult.data as BuildTask);
  if(!eventResult.error)setEvents((eventResult.data||[]) as BuildEvent[]);
  if(!artifactResult.error&&artifactResult.data)setArtifact(artifactResult.data);
 },[client,task?.id]);
 useEffect(()=>{if(!task?.id)return;let stopped=false;const tick=async()=>{if(stopped)return;try{await refresh();}catch(e:any){setNotice(e.message||"تعذر تحديث سجل البناء.");}};void tick();const polling=["queued","awaiting_approval","running"].includes(task.status);const id=polling?window.setInterval(()=>void tick(),1200):null;return()=>{stopped=true;if(id!==null)window.clearInterval(id);};},[task?.id,task?.status,refresh]);
 async function startBuild(){
  if(!token||!workspaceId||!projectId){setNotice("اختر مشروعاً وسجّل الدخول أولاً.");return;}
  setBusy(true);setNotice("");setEvents([]);setArtifact(null);setTask(null);setApprovalId(null);setStartedAt(Date.now());
  try{
   const created=await gateway<any>("/tasks",token,{method:"POST",body:JSON.stringify({title:"بناء المشروع عبر Termux: "+command,task_type:"project_command",project_id:projectId,input_context:{argv:["bash","-lc",command.trim()],cwd:".",timeout_seconds:540}})});
   const next=(created.task||created) as BuildTask;
   if(!next?.id)throw new Error("لم يرجع الخادم رقم مهمة البناء.");
   let pendingApprovalId=typeof created.approval?.id==="string"?created.approval.id:null;
   if(!pendingApprovalId){const pending=await client.schema("sumaf_ai").from("approvals").select("id").eq("task_id",next.id).eq("decision","pending").maybeSingle();pendingApprovalId=pending.data?.id||null;}
   setTask(next);setApprovalId(pendingApprovalId);setNotice(pendingApprovalId?"تم إنشاء المهمة. يلزم اعتماد أمر البناء قبل أن يبدأ Termux التنفيذ.":"تم إنشاء مهمة البناء وإرسالها إلى طابور Termux.");
   window.setTimeout(()=>void refresh(),250);
  }catch(e:any){setNotice(e.message||"تعذر إرسال أمر البناء إلى Termux.");}
  finally{setBusy(false);}
 }
 async function approveBuild(){
  if(!approvalId||!token)return;setApprovalBusy(true);setNotice("");
  try{await gateway(`/approvals/${encodeURIComponent(approvalId)}/decision`,token,{method:"POST",body:JSON.stringify({decision:"approved"})});setApprovalId(null);setNotice("تم اعتماد أمر البناء. ينتظر الآن استلام Termux للمهمة.");await refresh();}
  catch(e:any){setNotice(e.message||"تعذر اعتماد أمر البناء.");}
  finally{setApprovalBusy(false);}
 }
 async function startPreview(){
  if(!token||!workspaceId||!projectId){setNotice("اختر مشروعاً وسجّل الدخول أولاً.");return;}
  if(!Number.isInteger(previewPort)||previewPort<1024||previewPort>65535){setNotice("منفذ المعاينة يجب أن يكون بين 1024 و65535.");return;}
  setPreviewBusy(true);setNotice("");setEvents([]);setArtifact(null);setTask(null);setApprovalId(null);setStartedAt(Date.now());
  try{
   const created=await gateway<any>("/tasks",token,{method:"POST",body:JSON.stringify({title:"تشغيل المعاينة الحية عبر Termux",task_type:"project_command",project_id:projectId,input_context:{argv:["bash","-lc",previewCommand.trim()],cwd:".",timeout_seconds:60,preview:true,port:previewPort,tunnel:false}})});
   const next=(created.task||created) as BuildTask;
   if(!next?.id)throw new Error("لم يرجع الخادم رقم مهمة المعاينة.");
   let pendingApprovalId=typeof created.approval?.id==="string"?created.approval.id:null;
   if(!pendingApprovalId){const pending=await client.schema("sumaf_ai").from("approvals").select("id").eq("task_id",next.id).eq("decision","pending").maybeSingle();pendingApprovalId=pending.data?.id||null;}
   setTask(next);setApprovalId(pendingApprovalId);setNotice(pendingApprovalId?"توجد موافقة مسجلة لهذه المهمة. راجع إعدادات صلاحيات الخادم.":"تم إرسال خادم التطوير إلى Termux. ستظهر المعاينة المحلية داخل SUMAF Studio، دون إنشاء رابط عام أو نفق خارجي.");
  }catch(e:any){setNotice(e.message||"تعذر إرسال مهمة المعاينة إلى Termux.");}
  finally{setPreviewBusy(false);}
 }
 async function stopPreview(){
  if(!token||!workspaceId||!projectId){setNotice("اختر مشروعاً وسجّل الدخول أولاً.");return;}
  setPreviewBusy(true);setNotice("");setEvents([]);setTask(null);setApprovalId(null);setStartedAt(Date.now());
  try{
   const created=await gateway<any>("/tasks",token,{method:"POST",body:JSON.stringify({title:"إيقاف المعاينة الحية عبر Termux",task_type:"project_command",project_id:projectId,input_context:{argv:["bash","-lc","true"],cwd:".",timeout_seconds:15,preview_action:"stop"}})});
   const next=(created.task||created) as BuildTask;if(!next?.id)throw new Error("لم يرجع الخادم رقم مهمة الإيقاف.");setTask(next);setNotice("تم إرسال أمر إيقاف خادم المعاينة إلى Termux.");
  }catch(e:any){setNotice(e.message||"تعذر إيقاف المعاينة.");}
  finally{setPreviewBusy(false);}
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
 return <div className="live-build-studio" dir="rtl" data-automated={activity.length>0?"true":"false"}>
  <div className="live-build-head"><div><small>SUMAF AI · PRIVATE INTERNAL STUDIO</small><h3><Activity size={17}/> SUMAF Studio</h3><p>استديو مدمج داخل SUMAF: محرر الملفات، تنفيذ Termux، سجل البناء والمعاينة المحلية الخاصة بهذا الجهاز.</p></div><span className={running?"live-status running":done?"live-status success":failed?"live-status failed":"live-status idle"}>{running?"قيد التنفيذ":done?"اكتمل البناء":failed?"فشل التنفيذ":awaitingApproval?"بانتظار الموافقة":task?.status==="queued"?"في طابور Termux":task?.status==="awaiting_approval"?"مطلوب اعتماد":"جاهز"}</span></div>
  {activity.length>0&&<div className="live-build-auto-banner"><Activity size={14}/> بناء تلقائي من المحادثة · تحليل، كتابة ملفات، تنفيذ فعلي على Termux ومعاينة حية</div>}
  {planText.trim()&&<div className="build-plan-card"><small>خطة البناء المعلنة</small><p>{planText}</p></div>}
  <div className="live-build-controls"><label>أمر Termux الكامل<input value={command} onChange={e=>setCommand(e.target.value)} disabled={busy||running} placeholder="مثال: pnpm install && pnpm run build"/></label><button className="live-build-start" onClick={()=>void startBuild()} disabled={busy||running||!projectId||!command.trim()}><Play size={14}/>{busy?"جارٍ الإرسال…":"بدء البناء على Termux"}</button><button className="live-build-refresh" onClick={()=>void refresh()} disabled={!task||busy}><RefreshCw size={14}/></button></div>
  <div className="live-build-controls">
   <label>أمر تشغيل خادم التطوير<input value={previewCommand} onChange={e=>setPreviewCommand(e.target.value)} disabled={previewBusy||running} placeholder="pnpm run dev -- --host 127.0.0.1 --port 4173 --strictPort"/></label>
   <label>المنفذ<input type="number" min={1024} max={65535} value={previewPort} onChange={e=>{const next=Number(e.target.value);setPreviewPort(next);setPreviewCommand(current=>current.replace(/(--port(?:=|\s+))\d+/,"--port "+next));}} disabled={previewBusy||running}/></label>
   <button className="live-build-start" onClick={()=>void startPreview()} disabled={previewBusy||!projectId||!previewCommand.trim()}><Play size={14}/>{previewBusy?"جارٍ إرسال المهمة…":"تشغيل المعاينة الحية"}</button>
   <button className="live-build-refresh" onClick={()=>void stopPreview()} disabled={previewBusy||!projectId}><XCircle size={14}/>إيقاف المعاينة</button>
  </div>
  <div className="live-build-grid">
   <section className="live-device-card"><div className="live-card-title"><MonitorSmartphone size={15}/> شاشة الجهاز اللوحي <span>معاينة محلية خاصة</span></div><div className="live-tablet-frame"><div className="live-tablet-camera"/><div className="live-tablet-screen"><div className="live-tablet-top"><span>SUMAF BUILD DEVICE</span><span>{running?"LIVE":done?"READY":"PREVIEW"}</span></div>{previewUrl?<iframe title="معاينة حية من خادم Termux" src={previewUrl} sandbox="allow-scripts allow-same-origin allow-forms"/>:<div className="live-preview-empty">لا توجد معاينة محلية حالياً. شغّل خادم التطوير من Termux وستظهر هنا تلقائياً.</div>}<div className="live-tablet-bottom"><i/><span>معاينة المشروع</span><i/></div></div></div><div className="live-device-caption">{previewUrl?<>معاينة محلية من خادم Termux على هذا الجهاز فقط. لا يتم إنشاء رابط عام أو مشاركة المشروع خارج SUMAF. <a href={previewUrl} target="_blank" rel="noreferrer">فتح المعاينة محلياً</a></>:"المعاينة داخل SUMAF Studio خاصة بالجهاز الذي يشغّل Termux. لا تعتمد على localhost.run أو أي نفق خارجي."}</div></section>
   <section className="live-progress-card"><div className="live-card-title"><Activity size={15}/> مراحل التنفيذ</div>
   {activity.length>0&&<div className="build-activity-list" aria-live="polite">{activity.slice(-10).map(item=><div className={"build-activity-item "+item.status} key={item.id}><span>{item.status==="completed"?"✓":item.status==="failed"?"!":item.status==="running"?"●":"·"}</span><div><b>{item.label}</b>{item.detail&&<small>{item.detail}</small>}</div></div>)}</div>}
   {events.length>0&&<div className="build-activity-live"><small>آخر مخرجات Termux الفعلية</small>{events.slice(-4).map(event=><div key={event.id} className={event.channel==="stderr"?"stderr":""}><span>[{event.channel}]</span> {event.message}</div>)}</div>}{STAGES.map((stage,index)=>{const complete=index===0?!!task:index===1?!!(running||done):index===2?done&&Number.isFinite(Number(task?.result?.synced_file_changes)):!!artifact;const active=index===1&&running||index===3&&done&&!artifact;const label=complete?"اكتملت":active?"تعمل الآن":index===3&&done?"لم تتوفر حزمة": "بانتظار المرحلة";return <div className="live-stage" key={stage}><span className={complete?"stage-icon complete":active?"stage-icon active":"stage-icon"}>{complete?<CheckCircle2 size={15}/>:active?<Loader2 size={15} className="spin"/>:<Clock3 size={15}/>}</span><div><b>{stage}</b><small>{label}</small></div></div>;})}<div className="live-metrics"><div><small>الأحداث</small><b>{events.length}</b></div><div><small>التحذيرات</small><b>{events.filter(e=>e.channel==="stderr").length}</b></div><div><small>الملفات المتزامنة</small><b>{Number(task?.result?.synced_file_changes||0)}</b></div></div>{startedAt&&<small className="live-duration">بدأت: {new Date(startedAt).toLocaleTimeString("ar")}</small>}</section>
  </div>
  <div className="live-build-tabs"><button className={view==="device"?"selected":""} onClick={()=>setView("device")}><MonitorSmartphone size={14}/> الجهاز</button><button className={view==="logs"?"selected":""} onClick={()=>setView("logs")}><TerminalSquare size={14}/> السجل المباشر ({events.length})</button>{artifact&&<button className="live-download" onClick={()=>void downloadArtifact()} disabled={downloadBusy}><ArrowDownToLine size={15}/>{downloadBusy?"جارٍ التنزيل…":"تنزيل"}</button>}</div>
  {view==="logs"?<pre className="live-build-logs">{terminalText||"بانتظار أول حدث من Termux…"}</pre>:<div className="live-build-summary"><div><Code2 size={16}/><span>{task?.title||"لم تبدأ عملية بناء بعد"}</span></div><small>{task?"حالة المهمة: "+task.status:"اختر أمراً لبدء البناء الفعلي."}</small>{artifact&&<div className="live-artifact"><FileArchive size={17}/><span>{artifact.filename} · {(artifact.size_bytes/1024/1024).toFixed(2)} MB</span><button onClick={()=>void downloadArtifact()} disabled={downloadBusy}><ArrowDownToLine size={15}/> تنزيل</button></div>}{failed&&<p className="live-error"><XCircle size={15}/>{task?.escalation_reason||task?.result?.stderr||"فشل أمر البناء. راجع سجل التنفيذ."}</p>}{done&&!artifact&&<p className="live-warning"><AlertTriangle size={15}/> اكتمل الأمر، لكن لم تُسجل حزمة تنزيل لهذا التنفيذ.</p>}</div>}
  {approvalId&&["queued","awaiting_approval"].includes(task?.status||"")&&<button className="live-approve-build" onClick={()=>void approveBuild()} disabled={approvalBusy}><CheckCircle2 size={15}/>{approvalBusy?"جارٍ الاعتماد…":"موافقة وبدء البناء"}</button>}
  {notice&&<p className="live-build-notice" role="status">{notice}</p>}
 </div>;
}

[executed on device: localhost (9f0651a8-bf22-4edd-afe1-b1367e17a4e1)]