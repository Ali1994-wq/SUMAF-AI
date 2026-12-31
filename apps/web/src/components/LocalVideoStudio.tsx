import { useEffect, useState } from "react";
import { searchWeb, type WebSearchResult } from "../lib/api";
import { Download, RefreshCw, Film, Cpu, AlertTriangle } from "lucide-react";

type Props={open:boolean;onClose:()=>void;token:string;workspaceId:string};
type LocalJob={id:string;status:string;scenario?:{title:string;characters:any[];scenes:any[]};scenes?:Array<{id:string;idx:number;status:string;video?:string;error?:string}>;error?:string};
const DEFAULT_URL="http://127.0.0.1:8789";
const HOSTED_MODELS=[
 {runner:"Runway Dev",model:"Kling 4.0 · 720p",price:"$0.157 / ثانية",fifteen:"$141.30",basis:"توليد فيديو، 720p",url:"https://dev.runwayml.com/pricing"},
 {runner:"Runway Dev",model:"Kling 4.0 · 1080p",price:"$0.235 / ثانية",fifteen:"$211.50",basis:"توليد فيديو، 1080p",url:"https://dev.runwayml.com/pricing"},
 {runner:"Runway Dev",model:"Google Veo 3.1 · صوت مدمج",price:"$0.40 / ثانية",fifteen:"$360.00",basis:"الصوت مفعّل؛ الصامت $0.20/ثانية",url:"https://dev.runwayml.com/pricing"},
 {runner:"fal.ai",model:"Kling Video",price:"$0.07 / ثانية",fifteen:"$63.00",basis:"سعر إخراج الفيديو المنشور",url:"https://fal.ai/pricing"},
 {runner:"Replicate",model:"Wan 2.7 Text-to-Video",price:"$0.10 / ثانية",fifteen:"$90.00",basis:"حتى 1080p، مدة المقطع حتى 15 ثانية",url:"https://replicate.com/wan-video/wan-2.7-t2v"},
];
const LOCAL_RUNNERS=[
 {runner:"ComfyUI",model:"مشغّل محلي مفتوح المصدر",license:"GPL-3.0",cost:"لا توجد رسوم API عند التشغيل على جهازك؛ تحتاج GPU وكهرباء ومساحة تخزين.",url:"https://github.com/comfy-org/ComfyUI"},
 {runner:"Wan 2.2",model:"نموذج فيديو مفتوح المصدر للتشغيل المحلي",license:"Apache-2.0 حسب مستودع المشروع",cost:"لا توجد تكلفة لكل ثانية من مزوّد API عند تشغيل الأوزان محلياً.",url:"https://github.com/Wan-Video/Wan2.2"},
 {runner:"LTX-2.5",model:"فيديو وصوت متزامنان محلياً",license:"LTX-2.x Community License، راجع شروط الاستخدام",cost:"لا توجد رسوم API محلية؛ يتطلب عتاداً قوياً وأوزاناً كبيرة.",url:"https://github.com/Lightricks/LTX-2"},
 {runner:"Hugging Face Diffusers",model:"مكتبة استدلال محلية لنماذج الانتشار",license:"Apache-2.0",cost:"مجانية محلياً؛ تعتمد الكلفة على جهاز GPU والطاقة.",url:"https://github.com/huggingface/diffusers"},
];
export default function LocalVideoStudio({open,onClose,token,workspaceId}:Props){
 const [baseUrl,setBaseUrl]=useState(DEFAULT_URL),[key,setKey]=useState(""),[prompt,setPrompt]=useState("");
 const [width,setWidth]=useState(1280),[height,setHeight]=useState(720),[quality,setQuality]=useState("high"),[style,setStyle]=useState("cinematic"),[durationMinutes,setDurationMinutes]=useState(1);
 const [health,setHealth]=useState<any>(null),[busy,setBusy]=useState(false),[job,setJob]=useState<LocalJob|null>(null),[error,setError]=useState("");
 const [searchGroups,setSearchGroups]=useState<Array<{label:string;provider:string;results:WebSearchResult[]}>>([]),[searchBusy,setSearchBusy]=useState(false),[searchError,setSearchError]=useState(""),[searchedAt,setSearchedAt]=useState("");
 const url=baseUrl.trim().replace(/\/$/,"");
 async function request(path:string,body?:unknown){
  const response=await fetch(url+path,{method:body?"POST":"GET",headers:{"Content-Type":"application/json",...(key?{"x-sumaf-key":key}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.detail||data.error||"LOCAL_ENGINE_REQUEST_FAILED");
  return data;
 }
 async function searchModelOptions(){
  if(!token||!workspaceId){setSearchError("يلزم تسجيل الدخول واختيار مساحة عمل للبحث الحي.");return;}
  setSearchBusy(true);setSearchError("");
  const queries=[
   {label:"مشغلات الفيديو التجارية والأسعار",query:"official AI video generation API pricing per second Runway Dev fal.ai Replicate Veo Kling Wan current pricing"},
   {label:"النماذج والمشغلات المحلية مفتوحة المصدر",query:"official open source local video generation models runners ComfyUI Wan 2.2 LTX-2.5 installation license GPU"}
  ];
  try{
   const responses=await Promise.allSettled(queries.map(q=>searchWeb(token,workspaceId,q.query,8)));
   const toGroup=(label:string,result:typeof responses[number]|undefined)=>result?.status==="fulfilled"?{label,provider:result.value.search.provider,results:result.value.search.results}:{label,provider:"تعذر البحث",results:[]};
   const groups=[toGroup("مشغلات الفيديو التجارية والأسعار",responses[0]),toGroup("النماذج والمشغلات المحلية مفتوحة المصدر",responses[1])];
   setSearchGroups(groups);
   if(groups.every(g=>!g.results.length))setSearchError("لم تُرجع محركات البحث نتائج هذه المرة. أعد المحاولة أو افتح صفحات التسعير المباشرة أدناه.");
   else if(responses.some(r=>r.status==="rejected"))setSearchError("تعذر إكمال أحد البحثين؛ النتائج المتاحة معروضة.");
   setSearchedAt(new Date().toLocaleString());
  }catch(e:any){setSearchError(e.message||"تعذر البحث عن مشغلات الفيديو.");}
  finally{setSearchBusy(false);}
 }
 useEffect(()=>{if(open&&token&&workspaceId&&searchGroups.length===0&&!searchBusy)void searchModelOptions();},[open,token,workspaceId]);
 async function check(){setError("");try{setHealth(await request("/health"));}catch(e:any){setHealth(null);setError(e.message||"تعذر الاتصال بمحرك الفيديو المحلي.");}}
 async function generate(){if(searchGroups.length===0&&!searchBusy)await searchModelOptions();setBusy(true);setError("");setJob(null);try{const result=await request("/api/generate",{prompt,width,height,quality,style,duration_minutes:durationMinutes});setJob({id:result.job_id,status:"queued",scenario:result.scenario});}catch(e:any){setError(e.message||"تعذر بدء التوليد المحلي.");}finally{setBusy(false);}}
 async function refresh(id:string){try{const result=await request("/api/jobs/"+id);setJob(result.job);}catch(e:any){setError(e.message||"تعذر تحديث حالة المشروع.");}}
 async function download(id:string){try{const response=await fetch(url+"/api/jobs/"+id+"/output",{headers:key?{"x-sumaf-key":key}:{}});if(!response.ok)throw new Error("تعذر تنزيل ملف الفيديو.");const blob=await response.blob();const objectUrl=URL.createObjectURL(blob);const a=document.createElement("a");a.href=objectUrl;a.download="sumaf-local-video.mp4";a.click();URL.revokeObjectURL(objectUrl);}catch(e:any){setError(e.message||"تعذر تنزيل الفيديو.");}}
 async function regenerate(sceneId:string){setBusy(true);setError("");try{await request("/api/scenes/"+sceneId+"/regenerate",{});if(job)await refresh(job.id);}catch(e:any){setError(e.message||"تعذرت إعادة توليد المشهد.");}finally{setBusy(false);}}
 useEffect(()=>{if(!open||!job?.id||["succeeded","failed"].includes(job.status))return;const timer=window.setInterval(()=>void refresh(job.id),3000);return()=>window.clearInterval(timer);},[open,job?.id,job?.status]);
 if(!open)return null;
 const output=job?.status==="succeeded"?url+"/api/jobs/"+job.id:"";
 return <div className="sumaf-modal-backdrop" role="presentation" onClick={()=>!busy&&onClose()}>
  <section className="sumaf-modal" role="dialog" aria-modal="true" aria-label="استوديو الفيديو المحلي" onClick={e=>e.stopPropagation()}>
   <div className="modal-heading"><div><small>SUMAF LOCAL MEDIA STUDIO</small><h2>استوديو توليد الفيديو المحلي</h2></div><button className="icon-button" onClick={onClose} disabled={busy}>×</button></div>
   <div className="notice info"><Cpu size={15}/> التوليد المحلي يتم عبر Ollama وComfyUI وFFmpeg. لا يبدأ أي طلب مدفوع من هذا الاستوديو.</div>
   <section className="video-model-discovery">
    <div className="video-model-heading"><div><h3>مشغلات الفيديو والأسعار</h3><small>بحث حي من الويب مع صفحات التسعير الرسمية ومشاريع التشغيل المحلي.</small></div><button className="secondary" onClick={()=>void searchModelOptions()} disabled={searchBusy}>{searchBusy?"جارٍ البحث…":"تحديث البحث والأسعار"}</button></div>
    <p className="video-price-disclaimer">أسعار مرجعية تم التحقق منها في 1 يناير 2027. التكلفة التقديرية محسوبة على 900 ثانية إخراج نهائي، ولا تشمل إعادة المحاولات أو المعالجة اللاحقة أو الضرائب. نتائج البحث الحي أدناه قد تكشف تغييرات أحدث؛ اعتمد صفحة المشغّل قبل الدفع.</p>
    <div className="video-price-grid">{HOSTED_MODELS.map((item)=><article key={item.runner+item.model}><small>{item.runner}</small><b>{item.model}</b><strong>{item.price}</strong><span>تقدير 15 دقيقة: {item.fifteen}</span><small>{item.basis}</small><a href={item.url} target="_blank" rel="noreferrer">صفحة الأسعار الرسمية</a></article>)}</div>
    <h4>المشغلات والنماذج المحلية مفتوحة المصدر أو ذات الأوزان المتاحة</h4>
    <div className="video-local-grid">{LOCAL_RUNNERS.map(item=><article key={item.runner}><b>{item.runner}</b><span>{item.model}</span><small>الترخيص: {item.license}</small><small>{item.cost}</small><a href={item.url} target="_blank" rel="noreferrer">المستودع والوثائق</a></article>)}</div>
    {searchError&&<div className="notice error">{searchError}</div>}
    {searchGroups.map(group=><div className="video-search-group" key={group.label}><b>{group.label}</b><small>المصدر: {group.provider}</small>{group.results.map((item,i)=><article key={item.url+i}><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>{item.snippet&&<p>{item.snippet}</p>}</article>)}</div>)}
    {searchedAt&&<small>آخر بحث: {searchedAt}</small>}
   </section>
   <div className="modal-grid"><label>عنوان محركك المحلي<input value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} placeholder="http://127.0.0.1:8789"/></label><label>مفتاح الاتصال المحلي<input type="password" value={key} onChange={e=>setKey(e.target.value)} placeholder="مطلوب عند فتح الاتصال عبر الشبكة"/></label></div>
   <div className="modal-actions"><button className="secondary" onClick={()=>void check()}><RefreshCw size={14}/> فحص المحرك</button>{health&&<span className={health.ready?"integration-state connected":"integration-state"}>{health.ready?"المحرك جاهز":"المحرك غير مكتمل"}</span>}</div>
   {health&&!health.ready&&<div className="notice error">{Object.entries(health.checks||{}).filter(([,v])=>!v).map(([k])=>k).join(" · ")||"تحقق من مكونات المحرك"}</div>}
   <label>وصف الفيلم أو الفكرة<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} rows={5} maxLength={12000} placeholder="اكتب الفكرة فقط. سيحوّلها النموذج المحلي إلى سيناريو وشخصيات ومشاهد وحوار..."/></label>
   <div className="modal-grid"><label>المدة الإجمالية<select value={durationMinutes} onChange={e=>setDurationMinutes(Number(e.target.value))}><option value={1}>دقيقة واحدة</option><option value={3}>3 دقائق</option><option value={5}>5 دقائق</option><option value={10}>10 دقائق</option><option value={15}>15 دقيقة</option></select></label><label>العرض<select value={width+"x"+height} onChange={e=>{const [w=1280,h=720]=e.target.value.split("x").map(Number);setWidth(w);setHeight(h);}}><option value="1280x720">16:9 · 1280×720</option><option value="1920x1080">16:9 · 1920×1080</option><option value="720x1280">9:16 · 720×1280</option><option value="1080x1920">9:16 · 1080×1920</option><option value="1024x1024">1:1 · 1024×1024</option></select></label><label>الجودة<select value={quality} onChange={e=>setQuality(e.target.value)}><option value="standard">قياسية</option><option value="high">عالية</option><option value="ultra">فائقة حسب موارد الجهاز</option></select></label><label>النمط<select value={style} onChange={e=>setStyle(e.target.value)}><option value="cinematic">سينمائي</option><option value="photorealistic">واقعي</option><option value="anime">أنمي</option><option value="documentary">وثائقي</option><option value="animation">رسوم متحركة</option><option value="custom">مخصص من الوصف</option></select></label></div>
   {error&&<div className="notice error">{error}</div>}
   {job&&<section className="apk-build-status"><b>{job.status==="queued"?"في قائمة الانتظار":job.status==="running"?"جارٍ توليد المشاهد ودمجها":job.status==="succeeded"?"اكتمل الفيديو المحلي":"فشل التنفيذ"}</b>{job.error&&<small>{job.error}</small>}{job.status==="succeeded"&&<button className="apk-download-link" onClick={()=>void download(job.id)}><Download size={13}/> تنزيل الفيديو النهائي</button>}{job.scenario&&<><h3>{job.scenario.title}</h3>{job.scenario.characters?.map((c:any)=><small key={c.name}>{c.name}: {c.visual_identity}</small>)}{job.scenes?.map(scene=><div className="integration-mcp-tool" key={scene.id}><span>المشهد {scene.idx+1} · {scene.status}</span><button className="integration-disconnect" disabled={busy||job.status==="running"} onClick={()=>void regenerate(scene.id)}>إعادة توليد هذا المشهد</button></div>)}</>}</section>}
   <div className="modal-actions"><button className="secondary" onClick={onClose} disabled={busy}>إغلاق</button><button className="primary" onClick={()=>void generate()} disabled={busy||searchBusy||!prompt.trim()||!health?.ready||!token||!workspaceId}>{busy?"جارٍ الإعداد…":<><Film size={14}/> إنشاء الفيلم محلياً</>}</button></div>
   <small className="integration-note"><AlertTriangle size={13}/> يتطلب النموذج المرئي وأوزانه محلياً وذاكرة GPU مناسبة. يلزم إعداد Piper وMusicGen محلياً للصوت والموسيقى. الأسعار أعلاه للمقارنة فقط ولا تُخصم تلقائياً.</small>
  </section>
 </div>;
}
