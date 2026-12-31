#!/usr/bin/env python3
"""Local-only SUMAF video orchestrator. No hosted video provider or API billing."""
from __future__ import annotations
import json, os, re, sqlite3, subprocess, threading, time, uuid, urllib.request, urllib.error, shutil, shlex
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT=Path(__file__).resolve().parent
DATA=Path(os.environ.get("SUMAF_VIDEO_DATA", str(ROOT/"data"))).resolve()
DATA.mkdir(parents=True, exist_ok=True)
DB=DATA/"jobs.sqlite3"
COMFY=os.environ.get("COMFYUI_URL","http://127.0.0.1:8188").rstrip("/")
OLLAMA=os.environ.get("OLLAMA_URL","http://127.0.0.1:11434").rstrip("/")
OLLAMA_MODEL=os.environ.get("OLLAMA_MODEL","qwen2.5:7b")
WORKFLOW=Path(os.environ.get("COMFYUI_WORKFLOW",str(ROOT/"workflow.template.json"))).resolve()
FFMPEG=os.environ.get("FFMPEG_PATH","ffmpeg")
PIPER=os.environ.get("PIPER_PATH","piper")
PIPER_MODEL=os.environ.get("PIPER_MODEL","")
MUSICGEN_COMMAND=os.environ.get("MUSICGEN_COMMAND","")
API_KEY=os.environ.get("SUMAF_LOCAL_VIDEO_KEY","")
HOST=os.environ.get("SUMAF_VIDEO_HOST","127.0.0.1")
PORT=int(os.environ.get("SUMAF_VIDEO_PORT","8789"))
ALLOWED_ORIGIN=os.environ.get("SUMAF_VIDEO_ORIGIN","http://localhost:5173")
LOCK=threading.Lock()

def db():
    c=sqlite3.connect(DB); c.row_factory=sqlite3.Row
    c.execute("""CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,prompt TEXT NOT NULL,settings TEXT NOT NULL,status TEXT NOT NULL,scenario TEXT,created REAL,updated REAL,error TEXT)""")
    c.execute("""CREATE TABLE IF NOT EXISTS scenes(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,idx INTEGER NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,video TEXT,reference_image TEXT,error TEXT,UNIQUE(job_id,idx))""")
    c.commit(); return c

def call_json(url, payload=None, timeout=180):
    data=None if payload is None else json.dumps(payload).encode()
    req=urllib.request.Request(url,data=data,headers={"Content-Type":"application/json"} if data else {})
    with urllib.request.urlopen(req,timeout=timeout) as r: return json.loads(r.read())

def ollama_scenario(prompt, settings):
    schema={"type":"object","properties":{"title":{"type":"string"},"characters":{"type":"array","items":{"type":"object","properties":{"name":{"type":"string"},"visual_identity":{"type":"string"},"voice":{"type":"string"}},"required":["name","visual_identity"]}},"scenes":{"type":"array","minItems":1,"items":{"type":"object","properties":{"title":{"type":"string"},"duration":{"type":"number"},"visual_prompt":{"type":"string"},"dialogue":{"type":"string"},"sound_design":{"type":"string"},"music_mood":{"type":"string"}},"required":["title","duration","visual_prompt","dialogue","sound_design"]}}},"required":["title","characters","scenes"]}
    system=("حوّل الوصف إلى سيناريو فيديو متصل ومشاهد مستقلة. أنشئ عدداً كافياً من المشاهد لتغطية المدة المطلوبة، بمدة 2 إلى 20 ثانية لكل مشهد. أخرج JSON فقط. حافظ حرفياً على هوية الشخصيات البصرية في كل مشهد، "
            "واجعل المشاهد متتابعة زمنياً. وزع المدة الإجمالية بالتساوي تقريباً. لا تضع تعليمات غير مسموحة.")
    result=call_json(OLLAMA+"/api/chat",{"model":OLLAMA_MODEL,"stream":False,"format":schema,"messages":[{"role":"system","content":system},{"role":"user","content":json.dumps({"description":prompt,"settings":settings},ensure_ascii=False)}]},timeout=300)
    content=result.get("message",{}).get("content","")
    data=json.loads(content)
    if not data.get("scenes"): raise RuntimeError("LOCAL_SCENARIO_EMPTY")
    return data

def upload_comfy_image(path):
    boundary="----sumaf"+uuid.uuid4().hex
    file=Path(path); body=(f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{file.name}\"\r\nContent-Type: image/png\r\n\r\n").encode()+file.read_bytes()+f"\r\n--{boundary}--\r\n".encode()
    req=urllib.request.Request(COMFY+"/upload/image",data=body,headers={"Content-Type":"multipart/form-data; boundary="+boundary})
    with urllib.request.urlopen(req,timeout=120) as r: return json.loads(r.read()).get("name")

def replace_tokens(value, mapping):
    if isinstance(value,dict): return {k:replace_tokens(v,mapping) for k,v in value.items()}
    if isinstance(value,list): return [replace_tokens(v,mapping) for v in value]
    if isinstance(value,str):
        for k,v in mapping.items(): value=value.replace("{{"+k+"}}",str(v))
    return value

def comfy_generate(scene, settings, idx, reference):
    if not WORKFLOW.exists(): raise RuntimeError("COMFYUI_WORKFLOW_MISSING: configure a ComfyUI API workflow template.")
    workflow=json.loads(WORKFLOW.read_text())
    reference_name=upload_comfy_image(reference) if reference and Path(reference).exists() else ""
    width,height=settings["width"],settings["height"]
    mapping={"PROMPT":scene["visual_prompt"],"NEGATIVE_PROMPT":settings.get("negative_prompt",""),"SEED":str(settings.get("seed",0)+idx),"REFERENCE_IMAGE":reference_name,"WIDTH":width,"HEIGHT":height,"DURATION":scene["duration"],"OUTPUT_PREFIX":f"sumaf/{settings['job_id']}/scene_{idx+1}"}
    mapping["PROMPT"] += "\nVisual style: "+settings.get("style","cinematic")+"; quality: "+settings.get("quality","high")+"; character identity lock: "+json.dumps(settings.get("characters",[]),ensure_ascii=False)
    mapping["PROMPT"] += "\nStyle: "+settings.get("style","cinematic")+"; quality: "+settings.get("quality","high")+"; character identity: "+json.dumps(settings.get("characters",[]),ensure_ascii=False)
    workflow=replace_tokens(workflow,mapping)
    queued=call_json(COMFY+"/prompt",{"prompt":workflow},timeout=60)
    pid=queued.get("prompt_id")
    if not pid: raise RuntimeError("COMFY_QUEUE_REJECTED")
    deadline=time.time()+int(settings.get("scene_timeout",1800))
    while time.time()<deadline:
        time.sleep(2)
        history=call_json(COMFY+"/history/"+pid,timeout=30)
        item=history.get(pid,{})
        if item.get("status",{}).get("status_str")=="error": raise RuntimeError("COMFY_GENERATION_FAILED")
        outputs=item.get("outputs",{})
        files=[]
        for node in outputs.values():
            for kind in ("videos","gifs","images"):
                for f in node.get(kind,[]): files.append(f)
        if files:
            f=files[-1]; sub=f.get("subfolder",""); name=f["filename"]; typ=f.get("type","output")
            if typ=="temp": base="/view"
            else: base="/view"
            url=COMFY+base+"?"+__import__("urllib.parse").parse.urlencode({"filename":name,"subfolder":sub,"type":typ})
            dest=DATA/settings["job_id"]/f"scene_{idx+1}.mp4"
            dest.parent.mkdir(parents=True,exist_ok=True)
            with urllib.request.urlopen(url,timeout=300) as r: dest.write_bytes(r.read())
            return str(dest)
    raise RuntimeError("COMFY_GENERATION_TIMEOUT")

def generate_music(prompt, duration, target):
    if not MUSICGEN_COMMAND: return None
    command=shlex.split(MUSICGEN_COMMAND)+['--prompt',prompt,'--duration',str(int(duration)),'--output',str(target)]
    subprocess.run(command,check=True,capture_output=True,timeout=1800)
    if not Path(target).is_file(): raise RuntimeError('LOCAL_MUSIC_OUTPUT_MISSING')
    return str(target)
def extract_reference(video, target):
    subprocess.run([FFMPEG,"-y","-sseof","-0.2","-i",video,"-frames:v","1",str(target)],check=True,capture_output=True,timeout=120)
    return str(target)

def synthesize_dialogue(text, target):
    if not text.strip() or not PIPER_MODEL: return None
    proc=subprocess.run([PIPER,"--model",PIPER_MODEL,"--output_file",str(target)],input=text.encode(),capture_output=True,timeout=300)
    if proc.returncode: raise RuntimeError("PIPER_TTS_FAILED")
    return str(target)

def render_job(job_id):
    c=db()
    try:
        job=c.execute("SELECT * FROM jobs WHERE id=?",(job_id,)).fetchone()
        settings=json.loads(job["settings"]); scenario=json.loads(job["scenario"]); scenes=scenario["scenes"]; settings["characters"]=scenario.get("characters",[])
        c.execute("UPDATE jobs SET status='running',updated=? WHERE id=?",(time.time(),job_id)); c.commit()
        clips=[]
        reference=None
        for idx,scene in enumerate(scenes):
            row=c.execute("SELECT * FROM scenes WHERE job_id=? AND idx=?",(job_id,idx)).fetchone()
            if row and row["status"]=="succeeded" and row["video"] and Path(row["video"]).exists():
                clip=row["video"]
            else:
                c.execute("UPDATE scenes SET status='running',error=NULL WHERE job_id=? AND idx=?",(job_id,idx));c.commit()
                clip=comfy_generate(scene,{**settings,"job_id":job_id},idx,reference)
                c.execute("UPDATE scenes SET status='succeeded',video=? WHERE job_id=? AND idx=?",(clip,job_id,idx));c.commit()
            clips.append(clip)
            ref=DATA/job_id/f"reference_{idx+1}.png"
            reference=extract_reference(clip,ref) if idx<len(scenes)-1 else None
        concat=DATA/job_id/"concat.txt"
        concat.write_text("\n".join("file '"+p.replace("'","'\\''")+"'" for p in clips))
        silent=DATA/job_id/"silent.mp4"
        subprocess.run([FFMPEG,"-y","-f","concat","-safe","0","-i",str(concat),"-c","copy",str(silent)],check=True,capture_output=True,timeout=1800)
        final=DATA/job_id/"final.mp4"
        # Local Piper voice is generated per scene; if unavailable, keep video silent rather than silently calling a cloud service.
        audios=[]
        for idx,scene in enumerate(scenes):
            audio=synthesize_dialogue(scene.get("dialogue",""),DATA/job_id/f"voice_{idx+1}.wav")
            if audio: audios.append(audio)
        voice=None
        if audios:
            audio_list=DATA/job_id/'audio.txt'; audio_list.write_text('\n'.join("file '"+p.replace("'","'\\''")+"'" for p in audios))
            voice=DATA/job_id/'voice.wav'
            subprocess.run([FFMPEG,'-y','-f','concat','-safe','0','-i',str(audio_list),'-c','copy',str(voice)],check=True,capture_output=True,timeout=600)
        music_prompt='; '.join(str(x.get('music_mood','')) for x in scenes if x.get('music_mood')) or 'cinematic instrumental soundtrack'
        music=generate_music(music_prompt,sum(float(x.get('duration',8)) for x in scenes),DATA/job_id/'music.wav')
        tracks=[x for x in (voice,music) if x]
        if tracks:
            args=[FFMPEG,'-y','-i',str(silent)]
            for track in tracks: args += ['-i',str(track)]
            labels=''.join(f'[{i}:a]' for i in range(1,len(tracks)+1))
            filt=labels+f'amix=inputs={len(tracks)}:duration=first:dropout_transition=2[aout]'
            subprocess.run(args+['-filter_complex',filt,'-map','0:v:0','-map','[aout]','-c:v','copy','-shortest',str(final)],check=True,capture_output=True,timeout=1200)
        else: shutil.copy2(silent,final)
        c.execute("UPDATE jobs SET status='succeeded',updated=?,error=NULL WHERE id=?",(time.time(),job_id));c.commit()
    except Exception as e:
        c.execute("UPDATE jobs SET status='failed',updated=?,error=? WHERE id=?",(time.time(),str(e)[:1000],job_id));c.commit()
    finally: c.close()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def _send(self,status,obj):
        raw=json.dumps(obj,ensure_ascii=False).encode()
        self.send_response(status);self.send_header("Content-Type","application/json; charset=utf-8");self.send_header("Content-Length",str(len(raw)));self.send_header("Access-Control-Allow-Origin",ALLOWED_ORIGIN);self.send_header("Access-Control-Allow-Headers","content-type, authorization, x-sumaf-key");self.send_header("Access-Control-Allow-Methods","GET, POST, OPTIONS");self.end_headers();self.wfile.write(raw)
    def _body(self):
        n=int(self.headers.get("Content-Length","0"))
        if n>2_000_000: raise ValueError("REQUEST_TOO_LARGE")
        return json.loads(self.rfile.read(n) or b"{}")
    def _auth(self):
        if HOST in ("127.0.0.1","localhost","::1") and not API_KEY: return True
        return bool(API_KEY and self.headers.get("x-sumaf-key")==API_KEY)
    def do_OPTIONS(self): self._send(204,{})
    def do_GET(self):
        if not self._auth(): return self._send(401,{"error":"LOCAL_AUTH_REQUIRED"})
        path=urlparse(self.path).path
        if path=="/health":
            checks={"ffmpeg":shutil.which(FFMPEG) is not None,"comfyui":False,"ollama":False,"workflow":WORKFLOW.exists(),"piper":shutil.which(PIPER) is not None and bool(PIPER_MODEL),"musicgen":bool(MUSICGEN_COMMAND)}
            for key,url in (("comfyui",COMFY+"/system_stats"),("ollama",OLLAMA+"/api/tags")):
                try: call_json(url,timeout=3);checks[key]=True
                except Exception: pass
            return self._send(200,{"ok":True,"mode":"local-only","checks":checks,"ready":all(checks.values())})
        output_match=re.fullmatch(r"/api/jobs/([a-f0-9-]+)/output",path)
        if output_match:
            target=DATA/output_match.group(1)/"final.mp4"
            if not target.is_file(): return self._send(404,{"error":"OUTPUT_NOT_READY"})
            self.send_response(200);self.send_header("Content-Type","video/mp4");self.send_header("Content-Length",str(target.stat().st_size));self.send_header("Content-Disposition",'attachment; filename="sumaf-local-video.mp4"');self.send_header("Access-Control-Allow-Origin",ALLOWED_ORIGIN);self.end_headers()
            with target.open("rb") as stream: shutil.copyfileobj(stream,self.wfile)
            return
        m=re.fullmatch(r"/api/jobs/([a-f0-9-]+)",path)
        if m:
            c=db(); row=c.execute("SELECT * FROM jobs WHERE id=?",(m.group(1),)).fetchone()
            if not row: return self._send(404,{"error":"JOB_NOT_FOUND"})
            scenes=[dict(x) for x in c.execute("SELECT id,idx,payload,status,video,error FROM scenes WHERE job_id=? ORDER BY idx",(m.group(1),))]
            result=dict(row);result["settings"]=json.loads(result["settings"]);result["scenario"]=json.loads(result["scenario"]) if result["scenario"] else None;result["scenes"]=scenes
            return self._send(200,{"job":result,"output":str(DATA/m.group(1)/"final.mp4") if result["status"]=="succeeded" else None})
        return self._send(404,{"error":"NOT_FOUND"})
    def do_POST(self):
        if not self._auth(): return self._send(401,{"error":"LOCAL_AUTH_REQUIRED"})
        path=urlparse(self.path).path
        try: body=self._body()
        except Exception as e: return self._send(400,{"error":str(e)})
        if path=="/api/generate":
            prompt=str(body.get("prompt","")).strip()
            if not prompt or len(prompt)>12000: return self._send(400,{"error":"PROMPT_INVALID"})
            settings={"width":int(body.get("width",1280)),"height":int(body.get("height",720)),"quality":str(body.get("quality","high")),"style":str(body.get("style","cinematic")),"duration_minutes":int(body.get("duration_minutes",1)),"seed":int(body.get("seed",1)),"negative_prompt":str(body.get("negative_prompt","")),"scene_timeout":int(body.get("scene_timeout",1800))}
            if settings["duration_minutes"] not in (1,3,5,10,15): return self._send(400,{"error":"DURATION_UNSUPPORTED"})
            if settings["width"] not in (640,720,768,960,1024,1280,1440,1920) or settings["height"] not in (640,720,768,960,1024,1280,1440,1920): return self._send(400,{"error":"DIMENSIONS_UNSUPPORTED"})
            try: scenario=ollama_scenario(prompt,settings)
            except Exception as e: return self._send(503,{"error":"LOCAL_SCENARIO_FAILED","detail":str(e)[:300]})
            target_seconds=settings["duration_minutes"]*60
            for scene in scenario["scenes"]: scene["duration"]=max(2,min(20,float(scene.get("duration",8))))
            if sum(float(x["duration"]) for x in scenario["scenes"]) < target_seconds: return self._send(422,{"error":"SCENARIO_TOO_SHORT","detail":"Local planner returned too few scenes for the requested duration."})
            for scene in scenario["scenes"]: scene["duration"]=max(2,min(20,float(scene.get("duration",8))))
            job_id=str(uuid.uuid4()); now=time.time()
            c=db(); c.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?)",(job_id,prompt,json.dumps(settings), "queued",json.dumps(scenario,ensure_ascii=False),now,now,None))
            for idx,scene in enumerate(scenario["scenes"]):
                c.execute("INSERT INTO scenes(id,job_id,idx,payload,status) VALUES(?,?,?,?,?)",(str(uuid.uuid4()),job_id,idx,json.dumps(scene,ensure_ascii=False),"queued"))
            c.commit(); c.close()
            threading.Thread(target=render_job,args=(job_id,),daemon=True).start()
            return self._send(202,{"job_id":job_id,"scenario":scenario,"mode":"local-only"})
        m=re.fullmatch(r"/api/scenes/([a-f0-9-]+)/regenerate",path)
        if m:
            c=db(); row=c.execute("SELECT * FROM scenes WHERE id=?",(m.group(1),)).fetchone()
            if not row: return self._send(404,{"error":"SCENE_NOT_FOUND"})
            job=c.execute("SELECT * FROM jobs WHERE id=?",(row["job_id"],)).fetchone()
            if job["status"]=="running": return self._send(409,{"error":"JOB_BUSY"})
            payload=json.loads(row["payload"]); payload["visual_prompt"]=str(body.get("prompt",payload["visual_prompt"]))[:8000]
            c.execute("UPDATE scenes SET payload=?,status='queued',error=NULL WHERE id=?",(json.dumps(payload,ensure_ascii=False),row["id"]))
            c.execute("UPDATE jobs SET status='queued',updated=?,error=NULL WHERE id=?",(time.time(),job["id"]));c.commit();c.close()
            threading.Thread(target=render_job,args=(job["id"],),daemon=True).start()
            return self._send(202,{"job_id":job["id"],"scene_id":row["id"],"mode":"local-only"})
        return self._send(404,{"error":"NOT_FOUND"})

if __name__=="__main__":
    print(f"SUMAF local video engine listening on {HOST}:{PORT}")
    ThreadingHTTPServer((HOST,PORT),Handler).serve_forever()
