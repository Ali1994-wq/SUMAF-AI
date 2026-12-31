import { useEffect, useState } from "react";
import { Download, RefreshCw, Film, Cpu, AlertTriangle } from "lucide-react";

type Props={open:boolean;onClose:()=>void};
type LocalJob={id:string;status:string;scenario?:{title:string;characters:any[];scenes:any[]};scenes?:Array<{id:string;idx:number;status:string;video?:string;error?:string}>;error?:string};
const DEFAULT_URL="http://127.0.0.1:8789";
export default function LocalVideoStudio({open,onClose}:Props){
 const [baseUrl,setBaseUrl]=useState(DEFAULT_URL),[key,setKey]=useState(""),[prompt,setPrompt]=useState("");
 const [width,setWidth]=useState(1280),[height,setHeight]=useState(720),[quality,setQuality]=useState("high"),[style,setStyle]=useState("cinematic"),[durationMinutes,setDurationMinutes]=useState(1);
 const [health,setHealth]=useState<any>(null),[busy,setBusy]=useState(false),[job,setJob]=useState<LocalJob|null>(null),[error,setError]=useState("");
 const url=baseUrl.trim().replace(/\/$/,"");
 async function request(path:string,body?:unknown){
  const response=await fetch(url+path,{method:body?"POST":"GET",headers:{"Content-Type":"application/json",...(key?{"x-sumaf-key":key}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.detail||data.error||"LOCAL_ENGINE_REQUEST_FAILED");
  return data;
 }
 async function check(){setError("");try{setHealth(await request("/health"));}catch(e:any){setHealth(null);setError(e.message||"تعذر الاتصال بمحرك الفيديو المحلي.");}}
 async function generate(){setBusy(true);setError("");setJob(null);try{const result=await request("/api/generate",{prompt,width,height,quality,style,duration_minutes:durationMinutes});setJob({id:result.job_id,status:"queued",scenario:result.scenario});}catch(e:any){setError(e.message||"تعذر بدء التوليد المحلي.");}finally{setBusy(false);}}
 async function refresh(id:string){try{const result=await request("/api/jobs/"+id);setJob(result.job);}catch(e:any){setError(e.message||"تعذر تحديث حالة المشروع.");}}
 async function download(id:string){try{const response=await fetch(url+"/api/jobs/"+id+"/output",{headers:key?{"x-sumaf-key":key}:{}});if(!response.ok)throw new Error("تعذر تنزيل ملف الفيديو.");const blob=await response.blob();const objectUrl=URL.createObjectURL(blob);const a=document.createElement("a");a.href=objectUrl;a.download="sumaf-local-video.mp4";a.click();URL.revokeObjectURL(objectUrl);}catch(e:any){setError(e.message||"تعذر تنزيل الفيديو.");}}
 async function regenerate(sceneId:string){setBusy(true);setError("");try{await request("/api/scenes/"+sceneId+"/regenerate",{});if(job)await refresh(job.id);}catch(e:any){setError(e.message||"تعذرت إعادة توليد المشهد.");}finally{setBusy(false);}}
 useEffect(()=>{if(!open||!job?.id||["succeeded","failed"].includes(job.status))return;const timer=window.setInterval(()=>void refresh(job.id),3000);return()=>window.clearInterval(timer);},[open,job?.id,job?.status]);
 if(!open)return null;
 const output=job?.status==="succeeded"?url+"/api/jobs/"+job.id:"";
 return <div className="sumaf-modal-backdrop" role="presentation" onClick={()=>!busy&&onClose()}>
  <section className="sumaf-modal" role="dialog" aria-modal="true" aria-label="استوديو الفيديو المحلي" onClick={e=>e.stopPropagation()}>
   <div className="modal-heading"><div><small>SUMAF LOCAL MEDIA STUDIO</small><h2>استوديو توليد الفيديو المحلي</h2></div><button className="icon-button" onClick={onClose} disabled={busy}>×</button></div>
   <div className="notice info"><Cpu size={15}/> تتم المعالجة على جهازك عبر Ollama وComfyUI وFFmpeg. لا يوجد اتصال بمزود فيديو سحابي أو خصم رصيد.</div>
   <div className="modal-grid"><label>عنوان محركك المحلي<input value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} placeholder="http://127.0.0.1:8789"/></label><label>مفتاح الاتصال المحلي<input type="password" value={key} onChange={e=>setKey(e.target.value)} placeholder="مطلوب عند فتح الاتصال عبر الشبكة"/></label></div>
   <div className="modal-actions"><button className="secondary" onClick={()=>void check()}><RefreshCw size={14}/> فحص المحرك</button>{health&&<span className={health.ready?"integration-state connected":"integration-state"}>{health.ready?"المحرك جاهز":"المحرك غير مكتمل"}</span>}</div>
   {health&&!health.ready&&<div className="notice error">{Object.entries(health.checks||{}).filter(([,v])=>!v).map(([k])=>k).join(" · ")||"تحقق من مكونات المحرك"}</div>}
   <label>وصف الفيلم أو الفكرة<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} rows={5} maxLength={12000} placeholder="اكتب الفكرة فقط. سيحوّلها النموذج المحلي إلى سيناريو وشخصيات ومشاهد وحوار..."/></label>
   <div className="modal-grid"><label>المدة الإجمالية<select value={durationMinutes} onChange={e=>setDurationMinutes(Number(e.target.value))}><option value={1}>دقيقة واحدة</option><option value={3}>3 دقائق</option><option value={5}>5 دقائق</option><option value={10}>10 دقائق</option><option value={15}>15 دقيقة</option></select></label><label>العرض<select value={width+"x"+height} onChange={e=>{const [w=1280,h=720]=e.target.value.split("x").map(Number);setWidth(w);setHeight(h);}}><option value="1280x720">16:9 · 1280×720</option><option value="1920x1080">16:9 · 1920×1080</option><option value="720x1280">9:16 · 720×1280</option><option value="1080x1920">9:16 · 1080×1920</option><option value="1024x1024">1:1 · 1024×1024</option></select></label><label>الجودة<select value={quality} onChange={e=>setQuality(e.target.value)}><option value="standard">قياسية</option><option value="high">عالية</option><option value="ultra">فائقة حسب موارد الجهاز</option></select></label><label>النمط<select value={style} onChange={e=>setStyle(e.target.value)}><option value="cinematic">سينمائي</option><option value="photorealistic">واقعي</option><option value="anime">أنمي</option><option value="documentary">وثائقي</option><option value="animation">رسوم متحركة</option><option value="custom">مخصص من الوصف</option></select></label></div>
   {error&&<div className="notice error">{error}</div>}
   {job&&<section className="apk-build-status"><b>{job.status==="queued"?"في قائمة الانتظار":job.status==="running"?"جارٍ توليد المشاهد ودمجها":job.status==="succeeded"?"اكتمل الفيديو المحلي":"فشل التنفيذ"}</b>{job.error&&<small>{job.error}</small>}{job.status==="succeeded"&&<button className="apk-download-link" onClick={()=>void download(job.id)}><Download size={13}/> تنزيل الفيديو النهائي</button>}{job.scenario&&<><h3>{job.scenario.title}</h3>{job.scenario.characters?.map((c:any)=><small key={c.name}>{c.name}: {c.visual_identity}</small>)}{job.scenes?.map(scene=><div className="integration-mcp-tool" key={scene.id}><span>المشهد {scene.idx+1} · {scene.status}</span><button className="integration-disconnect" disabled={busy||job.status==="running"} onClick={()=>void regenerate(scene.id)}>إعادة توليد هذا المشهد</button></div>)}</>}</section>}
   <div className="modal-actions"><button className="secondary" onClick={onClose} disabled={busy}>إغلاق</button><button className="primary" onClick={()=>void generate()} disabled={busy||!prompt.trim()||!health?.ready}>{busy?"جارٍ الإعداد…":<><Film size={14}/> إنشاء الفيلم محلياً</>}</button></div>
   <small className="integration-note"><AlertTriangle size={13}/> يتطلب النموذج المرئي وأوزانه محلياً، وذاكرة GPU مناسبة. لا يتوفر توليد موسيقى حتى إعداد مسار MusicGen محلي؛ لا يتم استدعاء أي خدمة سحابية كبديل.</small>
  </section>
 </div>;
}
