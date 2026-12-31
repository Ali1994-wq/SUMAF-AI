import { useEffect, useState } from "react";

type Speaker={id:string;display_name:string;speaker_type:"owner"|"person";created_at:string};
type Segment={start:number;end:number;name:string;speaker_id:string|null;confidence:number;speaker_type:string};
const KEY="sumaf-local-voice-endpoint";
const DEFAULT_ENDPOINT="http://127.0.0.1:8788";

export default function SpeakerManager({userId}:{userId:string}){
 const [endpoint,setEndpoint]=useState(()=>sessionStorage.getItem(KEY)||DEFAULT_ENDPOINT);
 const [token,setToken]=useState("");
 const [connected,setConnected]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [speakers,setSpeakers]=useState<Speaker[]>([]);
 const [name,setName]=useState("");
 const [kind,setKind]=useState<"owner"|"person">("owner");
 const [consent,setConsent]=useState(false);
 const [samples,setSamples]=useState<File[]>([]);
 const [audio,setAudio]=useState<File|null>(null);
 const [segments,setSegments]=useState<Segment[]>([]);
 const base=endpoint.trim().replace(/\/+$/,"");

 async function request(path:string,init:RequestInit={}){
  if(!base)throw new Error("أدخل عنوان محرك الصوت المحلي.");
  if(!token.trim())throw new Error("أدخل رمز اتصال المحرك المحلي.");
  const controller=new AbortController();
  const timeout=window.setTimeout(()=>controller.abort(),30000);
  try{
   const response=await fetch(base+path,{...init,signal:controller.signal,headers:{...(init.headers||{}),Authorization:"Bearer "+token.trim(),"X-SUMAF-User-ID":userId}});
   const body=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(typeof body.detail==="string"?body.detail:"فشل الطلب (HTTP "+response.status+").");
   return body;
  }catch(error){
   if(error instanceof Error&&error.name==="AbortError")throw new Error("انتهت مهلة الاتصال بمحرك الصوت المحلي.");
   if(error instanceof TypeError)throw new Error("تعذر الوصول إلى محرك Android المحلي. تأكد من تشغيل خدمة الصوت في Termux، واستخدم http://127.0.0.1:8788، واسمح للمتصفح بالوصول إلى الشبكة المحلية عند ظهور طلب الإذن. تأكد أيضاً من تحديث المحرك إلى إصدار يدعم Private Network Access.");
   throw error;
  }finally{window.clearTimeout(timeout);}
 }

 async function load(){
  setBusy(true);setNotice("");setConnected(false);
  try{
   const health=await fetch(base+"/health",{method:"GET"});
   if(!health.ok)throw new Error("محرك الصوت غير جاهز (HTTP "+health.status+").");\n   const healthData=await health.json().catch(()=>({}));
   const data=await request("/v1/speakers");
   setSpeakers(Array.isArray(data.speakers)?data.speakers:[]);
   setConnected(true);sessionStorage.setItem(KEY,base);
   setNotice("متصل بالمحرك المحلي على Android ("+(healthData.engine||"voice engine")+"). تم تحميل "+(data.speakers?.length||0)+" بصمة محفوظة.");
  }catch(e){setNotice(e instanceof Error?e.message:"تعذر الاتصال بمحرك الصوت.");}
  finally{setBusy(false);}
 }
 useEffect(()=>{setConnected(false);setSpeakers([]);setNotice("");},[userId]);

 async function enroll(){
  if(busy)return;
  if(!connected){setNotice("اتصل بمحرك الصوت أولاً.");return;}
  if(!name.trim()){setNotice("أدخل اسم صاحب البصمة.");return;}
  if(samples.length<1){setNotice("اختر ملفاً صوتياً واحداً على الأقل.");return;}
  if(!consent){setNotice("يجب تأكيد موافقة صاحب الصوت قبل التسجيل.");return;}
  setBusy(true);setNotice("");
  try{
   const form=new FormData();form.append("name",name.trim());form.append("speaker_type",kind);form.append("consent","true");samples.forEach(file=>form.append("samples",file));
   const saved=await request("/v1/speakers",{method:"POST",body:form});
   if(!saved.id||saved.stored!=="encrypted_embedding_only")throw new Error("لم يؤكد المحرك حفظ البصمة. لم يتم اعتماد العملية.");
   const data=await request("/v1/speakers");
   setSpeakers(Array.isArray(data.speakers)?data.speakers:[]);
   if(!data.speakers?.some((speaker:Speaker)=>speaker.id===saved.id))throw new Error("أعاد المحرك تأكيد التسجيل لكن البصمة لم تظهر في قائمة المحفوظات.");
   setName("");setSamples([]);setConsent(false);
   setNotice("تم حفظ البصمة المشفرة محلياً وظهرت في قائمة البصمات المسجلة.");
  }catch(e){setNotice(e instanceof Error?e.message:"فشل تسجيل البصمة.");}
  finally{setBusy(false);}
 }
 async function analyze(mode:"identify"|"diarize"){
  if(!audio){setNotice("اختر ملفاً صوتياً للتحليل.");return;}
  setBusy(true);setNotice("");setSegments([]);
  try{const form=new FormData();form.append("audio",audio);const data=await request("/v1/"+mode,{method:"POST",body:form});if(mode==="identify")setSegments([{start:0,end:0,...data}]);else setSegments(data.segments||[]);}
  catch(e){setNotice(e instanceof Error?e.message:"فشل تحليل الصوت.");}finally{setBusy(false);}
 }
 async function remove(id:string){
  if(!window.confirm("سيتم حذف البصمة الصوتية نهائياً من مخزن المحرك المحلي. هل تريد المتابعة؟"))return;
  setBusy(true);setNotice("");
  try{await request("/v1/speakers/"+encodeURIComponent(id),{method:"DELETE"});const data=await request("/v1/speakers");setSpeakers(data.speakers||[]);setNotice("تم حذف البصمة وتحديث القائمة.");}
  catch(e){setNotice(e instanceof Error?e.message:"فشل حذف البصمة.");}finally{setBusy(false);}
 }
 return <section className="settings-group" aria-label="إدارة بصمات المتحدثين">
  <b>التعرف المحلي على الأصوات</b>
  <p>قناة اتصال موحدة للتسجيل والحفظ والاسترجاع والتعرف. يعالج المحرك الصوت محلياً ويحفظ البصمات مشفرة.</p>
  <label>عنوان محرك الصوت المحلي<input value={endpoint} onChange={e=>{setEndpoint(e.target.value);setConnected(false);}} placeholder={DEFAULT_ENDPOINT}/></label>
  <label>رمز اتصال المحرك المحلي<input type="password" autoComplete="off" value={token} onChange={e=>{setToken(e.target.value);setConnected(false);}} placeholder="VOICE_SERVICE_TOKEN"/></label>
  <button className="secondary full" disabled={busy} onClick={()=>void load()}>{busy?"جارٍ الاتصال…":"اتصال وعرض البصمات"}</button>
  <div className="integration-state">{connected?"المحرك متصل والقناة جاهزة":"المحرك غير متصل"}</div>
  <label>اسم المتحدث<input value={name} maxLength={80} onChange={e=>setName(e.target.value)} placeholder="اسم المالك أو الشخص"/></label>
  <label>نوع التسجيل<select value={kind} onChange={e=>setKind(e.target.value as "owner"|"person")}><option value="owner">صوت المالك</option><option value="person">شخص آخر بموافقته</option></select></label>
  <label>العينات الصوتية (من 1 إلى 8 ملفات)<input type="file" accept="audio/*,.wav,.flac" multiple onChange={e=>setSamples(Array.from(e.target.files||[]).slice(0,8))}/></label>
  <small>{samples.length} عينة محددة. يجب أن تتضمن العينة ثانية واحدة على الأقل، وبصيغة يستطيع المحرك قراءتها.</small>
  <label className="settings-toggle"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> أؤكد أن صاحب الصوت وافق صراحةً على تسجيل بصمته والتعرف عليه.</label>
  <button className="primary full" disabled={busy} onClick={()=>void enroll()}>{busy?"جارٍ حفظ البصمة…":"حفظ بصمة الصوت"}</button>
  <b>البصمات المسجلة</b>
  {speakers.length?speakers.map(s=><div className="provider-wallet-row" key={s.id}><span><b>{s.display_name}</b> · {s.speaker_type==="owner"?"المالك":"متحدث مسجل"}</span><button className="integration-disconnect" disabled={busy} onClick={()=>void remove(s.id)}>حذف البصمة</button></div>):<small>لا توجد بصمات محملة. اتصل بالمحرك لعرضها.</small>}
  <b>اختبار التعرف وفصل المتحدثين</b>
  <label>ملف صوتي للتحليل<input type="file" accept="audio/*" onChange={e=>setAudio(e.target.files?.[0]||null)}/></label>
  <div className="modal-actions"><button className="secondary" disabled={busy||!connected||!audio} onClick={()=>void analyze("identify")}>تحديد المتحدث</button><button className="secondary" disabled={busy||!connected||!audio} onClick={()=>void analyze("diarize")}>فصل المتحدثين</button></div>
  {segments.map((s,i)=><div className="provider-wallet-row" key={i}><b>{s.name}</b><small>{s.start.toFixed(1)}s – {s.end.toFixed(1)}s · ثقة التشابه {(s.confidence*100).toFixed(0)}%</small></div>)}
  {notice&&<p className="history-notice" role="status" aria-live="polite">{notice}</p>}
 </section>;
}
