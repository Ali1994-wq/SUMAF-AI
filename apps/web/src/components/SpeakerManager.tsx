import { useEffect, useState } from "react";

type Speaker={id:string;display_name:string;speaker_type:"owner"|"person";created_at:string};
type Segment={start:number;end:number;name:string;speaker_id:string|null;confidence:number;speaker_type:string};
const KEY="sumaf-local-voice-endpoint";

export default function SpeakerManager({userId}:{userId:string}){
 const [endpoint,setEndpoint]=useState(()=>sessionStorage.getItem(KEY)||"http://127.0.0.1:8788");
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
 const base=endpoint.trim().replace(/\/$/,"");
 async function request(path:string,init:RequestInit={}){
  const response=await fetch(base+path,{...init,headers:{...(init.headers||{}),Authorization:"Bearer "+token,"X-SUMAF-User-ID":userId}});
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(body.detail||("HTTP "+response.status));
  return body;
 }
 async function load(){
  if(!token.trim())return;
  setBusy(true);setNotice("");
  try{const data=await request("/v1/speakers");setSpeakers(data.speakers||[]);setConnected(true);sessionStorage.setItem(KEY,base);}
  catch(e:any){setConnected(false);setNotice("تعذر الاتصال بمحرك الصوت المحلي: "+e.message);}
  finally{setBusy(false);}
 }
 useEffect(()=>{setConnected(false);setSpeakers([]);},[userId]);
 async function enroll(){
  if(samples.length<1||!consent||!name.trim()||!connected)return;
  setBusy(true);setNotice("");
  try{const form=new FormData();form.append("name",name.trim());form.append("speaker_type",kind);form.append("consent","true");samples.forEach(f=>form.append("samples",f));await request("/v1/speakers",{method:"POST",body:form});setName("");setSamples([]);setConsent(false);await load();setNotice("تم تسجيل البصمة الصوتية المشفرة محلياً.");}
  catch(e:any){setNotice(e.message);}finally{setBusy(false);}
 }
 async function analyze(mode:"identify"|"diarize"){
  if(!audio)return;setBusy(true);setNotice("");setSegments([]);
  try{const form=new FormData();form.append("audio",audio);const data=await request("/v1/"+mode,{method:"POST",body:form});if(mode==="identify")setSegments([{start:0,end:0,...data}]);else setSegments(data.segments||[]);}
  catch(e:any){setNotice(e.message);}finally{setBusy(false);}
 }
 async function remove(id:string){
  if(!window.confirm("سيتم حذف البصمة الصوتية نهائياً من مخزن المحرك المحلي. هل تريد المتابعة؟"))return;
  setBusy(true);try{await request("/v1/speakers/"+encodeURIComponent(id),{method:"DELETE"});await load();setNotice("تم حذف البصمة الصوتية.");}catch(e:any){setNotice(e.message);}finally{setBusy(false);}
 }
 return <section className="settings-group" aria-label="إدارة بصمات المتحدثين">
  <b>التعرف المحلي على الأصوات</b>
  <p>محرك مفتوح المصدر يعمل على جهازك. الصوت يعالج محلياً، وتخزن بصمات المتحدثين مشفرة. لا تستخدم النتائج للتحقق الأمني أو اعتماد العمليات الحساسة.</p>
  <label>عنوان محرك الصوت المحلي<input value={endpoint} onChange={e=>setEndpoint(e.target.value)} placeholder="http://127.0.0.1:8788"/></label>
  <label>رمز اتصال المحرك المحلي<input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)} placeholder="VOICE_SERVICE_TOKEN"/></label>
  <button className="secondary full" disabled={busy||!token.trim()||!endpoint.trim()} onClick={()=>void load()}>{busy?"جارٍ الاتصال…":"اتصال وعرض البصمات"}</button>
  <div className="integration-state">{connected?"المحرك متصل":"المحرك غير متصل"}</div>
  <label>اسم المتحدث<input value={name} maxLength={80} onChange={e=>setName(e.target.value)} placeholder="اسم المالك أو الشخص"/></label>
  <label>نوع التسجيل<select value={kind} onChange={e=>setKind(e.target.value as "owner"|"person")}><option value="owner">صوت المالك</option><option value="person">شخص آخر بموافقته</option></select></label>
  <label>عينة صوتية واحدة على الأقل (حتى 8 ملفات، WAV أو FLAC أو صيغة يدعمها المحرك)<input type="file" accept="audio/*" multiple onChange={e=>setSamples(Array.from(e.target.files||[]).slice(0,8))}/></label>
  <small>{samples.length} عينة محددة. يمكنك البدء بملف واحد، وتتحسن المطابقة عادةً باستخدام عدة عينات واضحة.</small>
  <label className="settings-toggle"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> أؤكد أن صاحب الصوت وافق صراحةً على تسجيل بصمته والتعرف عليه.</label>
  <button className="primary full" disabled={busy||!connected||!name.trim()||samples.length<1||!consent} onClick={()=>void enroll()}>تسجيل بصمة صوتية</button>
  <b>البصمات المسجلة</b>
  {speakers.length?speakers.map(s=><div className="provider-wallet-row" key={s.id}><span><b>{s.display_name}</b> · {s.speaker_type==="owner"?"المالك":"متحدث مسجل"}</span><button className="integration-disconnect" disabled={busy} onClick={()=>void remove(s.id)}>حذف البصمة</button></div>):<small>لا توجد بصمات محملة. اتصل بالمحرك لعرضها.</small>}
  <b>اختبار التعرف وفصل المتحدثين</b>
  <label>ملف صوتي للتحليل<input type="file" accept="audio/*" onChange={e=>setAudio(e.target.files?.[0]||null)}/></label>
  <div className="modal-actions"><button className="secondary" disabled={busy||!connected||!audio} onClick={()=>void analyze("identify")}>تحديد المتحدث</button><button className="secondary" disabled={busy||!connected||!audio} onClick={()=>void analyze("diarize")}>فصل المتحدثين</button></div>
  {segments.map((s,i)=><div className="provider-wallet-row" key={i}><b>{s.name}</b><small>{s.start.toFixed(1)}s – {s.end.toFixed(1)}s · ثقة التشابه {(s.confidence*100).toFixed(0)}%</small></div>)}
  {!connected&&<small>لتفعيل التسجيل: شغّل محرك الصوت المحلي، أدخل رمز الاتصال، ثم اضغط «اتصال وعرض البصمات».</small>}{notice&&<p className="history-notice" role="status">{notice}</p>}
 </section>;
}
