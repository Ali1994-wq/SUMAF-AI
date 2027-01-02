#!/usr/bin/env python3
"""Loopback-only SUMAF local image generation bridge for stable-diffusion.cpp."""
import base64, json, os, secrets, subprocess, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
BASE_DIR=Path(__file__).resolve().parent
ENGINE_DIR=BASE_DIR/"local-image-engine"; SOURCE_DIR=ENGINE_DIR/"stable-diffusion.cpp"
MODEL_PATH=ENGINE_DIR/"models"/"sd_turbo_q4_0.gguf"; MODEL_MARKER=ENGINE_DIR/"models"/"sd_turbo_q4_0.sha256"; TOKEN_PATH=ENGINE_DIR/"local-image-token"
OUTPUT_DIR=ENGINE_DIR/"output"
BIN_CANDIDATES=[ENGINE_DIR/"bin"/"sd-cli",SOURCE_DIR/"build"/"bin"/"sd-cli",SOURCE_DIR/"build"/"bin"/"Release"/"sd-cli",Path(os.environ.get("PREFIX","/data/data/com.termux/files/usr"))/"bin"/"sd-cli"]
HOST,PORT="127.0.0.1",8369
MAX_BODY,MAX_OUTPUT=12*1024,18*1024*1024
MODEL_SHA256="d069ef2b2d3d5c2465662d706c242a1016db56163c109bd7e3008a94cdd00359"
MODEL_SIZE=1847909248
ALLOWED_ORIGINS={"https://sumaf-ai.vercel.app","https://sumaf-ai-am6616097-6030.vercel.app","http://localhost:5173","http://127.0.0.1:5173"}
GENERATION_LOCK=threading.Lock()
STYLES={
"balanced":"highly detailed, coherent composition, balanced colors, clean professional finish",
"photo":"professional photography, realistic materials, natural skin texture, controlled studio lighting, sharp focus, premium camera detail",
"cinematic":"cinematic composition, dramatic but natural lighting, atmospheric depth, rich color grading, professional film still",
"illustration":"high quality digital illustration, refined linework, beautiful color harmony, carefully designed shapes, polished artwork",
"product":"premium commercial product photography, clean studio background, softbox lighting, precise reflections, crisp edges, luxury advertising quality",
"concept":"professional concept art, detailed environment design, strong visual hierarchy, polished textures, art-director quality"}
NEGATIVE_PROMPT="blurry, low resolution, low quality, distorted anatomy, extra fingers, malformed hands, duplicate objects, text artifacts, watermark, logo, oversaturated, noisy, jpeg artifacts"
def read_token():
 try:
  value=TOKEN_PATH.read_text(encoding="utf-8").strip()
  return value if len(value)>=40 else ""
 except OSError:return ""
def memory_value(prefix):
 try:
  for line in Path("/proc/meminfo").read_text().splitlines():
   if line.startswith(prefix):return int(line.split()[1])//1024
 except (OSError,ValueError,IndexError):pass
 return 0
def memory_available_mb():return memory_value("MemAvailable:")
def total_memory_mb():return memory_value("MemTotal:")
def engine_binary():return next((p for p in BIN_CANDIDATES if p.is_file() and os.access(p,os.X_OK)),None)
def health_payload():
 binary=engine_binary()
 try:model_verified=MODEL_MARKER.read_text(encoding="utf-8").strip()==MODEL_SHA256
 except OSError:model_verified=False
 model_ok=MODEL_PATH.is_file() and MODEL_PATH.stat().st_size==MODEL_SIZE and model_verified
 return {"status":"ok","service":"sumaf-local-image-engine","engine":"stable-diffusion.cpp","engine_ready":bool(binary),"model":"SD-Turbo Q4_0","model_ready":model_ok,"model_bytes":MODEL_PATH.stat().st_size if MODEL_PATH.exists() else 0,"total_memory_mb":total_memory_mb(),"available_memory_mb":memory_available_mb(),"device":os.environ.get("SUMAF_DEVICE_MODEL","Android / Termux"),"mode":"offline-after-model-download","port":PORT}
def cors_headers(origin):
 if origin and origin in ALLOWED_ORIGINS:return {"Access-Control-Allow-Origin":origin,"Vary":"Origin","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, X-SUMAF-Local-Key","Access-Control-Allow-Private-Network":"true","Access-Control-Max-Age":"600"}
 return {}
class Handler(BaseHTTPRequestHandler):
 server_version="SUMAFLocalImage/1.0"
 def log_message(self,fmt,*args):print("[local-image] "+(fmt%args)[:180],flush=True)
 def send_json(self,status,payload):
  raw=json.dumps(payload,ensure_ascii=False).encode("utf-8");origin=self.headers.get("Origin","")
  self.send_response(status);self.send_header("Content-Type","application/json; charset=utf-8");self.send_header("Cache-Control","no-store");self.send_header("Content-Length",str(len(raw)))
  for k,v in cors_headers(origin).items():self.send_header(k,v)
  self.end_headers();self.wfile.write(raw)
 def host_allowed(self):
  port=self.server.server_address[1]
  return self.headers.get("Host","") in {f"127.0.0.1:{port}",f"localhost:{port}"}
 def origin_allowed(self):
  origin=self.headers.get("Origin","");return self.host_allowed() and (not origin or origin in ALLOWED_ORIGINS)
 def do_OPTIONS(self):
  origin=self.headers.get("Origin","")
  if origin not in ALLOWED_ORIGINS:self.send_json(403,{"error":"ORIGIN_NOT_ALLOWED"});return
  self.send_response(204)
  for k,v in cors_headers(origin).items():self.send_header(k,v)
  self.send_header("Content-Length","0");self.end_headers()
 def do_GET(self):
  if not self.origin_allowed():self.send_json(403,{"error":"ORIGIN_NOT_ALLOWED"});return
  if urlparse(self.path).path!="/health":self.send_json(404,{"error":"NOT_FOUND"});return
  self.send_json(200,health_payload())
 def do_POST(self):
  if not self.origin_allowed():self.send_json(403,{"error":"ORIGIN_NOT_ALLOWED"});return
  if urlparse(self.path).path!="/generate":self.send_json(404,{"error":"NOT_FOUND"});return
  expected_key=read_token();supplied_key=self.headers.get("X-SUMAF-Local-Key","")
  if not expected_key or not supplied_key or not secrets.compare_digest(supplied_key,expected_key):
   self.send_json(401,{"error":"LOCAL_PAIRING_REQUIRED","message":"أدخل رمز الربط المحلي الظاهر في Termux."});return
  try:length=int(self.headers.get("Content-Length","0"))
  except ValueError:length=0
  if length<2 or length>MAX_BODY:self.send_json(413,{"error":"REQUEST_TOO_LARGE"});return
  try:body=json.loads(self.rfile.read(length))
  except (ValueError,UnicodeDecodeError):self.send_json(400,{"error":"INVALID_JSON"});return
  prompt=body.get("prompt") if isinstance(body,dict) else None
  if not isinstance(prompt,str) or not 8<=len(prompt.strip())<=2000:self.send_json(400,{"error":"INVALID_PROMPT","message":"الوصف يجب أن يكون بين 8 و2000 حرف."});return
  prompt=prompt.strip()+", "+STYLES.get(str(body.get("style") or "balanced"),STYLES["balanced"])
  try:width,height=int(body.get("width",384)),int(body.get("height",384));steps,seed=int(body.get("steps",4)),int(body.get("seed",-1))
  except (TypeError,ValueError):self.send_json(400,{"error":"INVALID_PARAMETERS"});return
  if width not in (256,384,512) or height not in (256,384,512):self.send_json(400,{"error":"INVALID_RESOLUTION"});return
  if not 1<=steps<=4 or seed < -1 or seed>2**32-1:self.send_json(400,{"error":"INVALID_PARAMETERS"});return
  available=memory_available_mb();min_memory={256:850,384:1150,512:1600}[max(width,height)]
  if available and available<min_memory:
   self.send_json(503,{"error":"LOW_MEMORY","message":f"الذاكرة المتاحة حالياً {available}MB. أغلق التطبيقات الأخرى أو اختر دقة أقل.","available_memory_mb":available,"recommended_resolution":256 if available<1150 else 384});return
  binary=engine_binary()
  if not binary:self.send_json(503,{"error":"ENGINE_NOT_INSTALLED","message":"محرك stable-diffusion.cpp غير مثبت بعد."});return
  if not MODEL_PATH.is_file():self.send_json(503,{"error":"MODEL_NOT_INSTALLED","message":"نموذج SD-Turbo المحلي غير موجود."});return
  if not GENERATION_LOCK.acquire(blocking=False):self.send_json(409,{"error":"GENERATION_BUSY","message":"هناك صورة أخرى قيد التوليد محلياً."});return
  try:
   OUTPUT_DIR.mkdir(parents=True,exist_ok=True);filename=time.strftime("%Y%m%d-%H%M%S")+"-"+uuid.uuid4().hex[:8]+".png";output=OUTPUT_DIR/filename
   argv=[str(binary),"-m",str(MODEL_PATH),"-p",prompt,"--threads","4","--steps",str(steps),"--cfg-scale","1.0","--sampling-method","euler_a","-W",str(width),"-H",str(height),"--seed",str(seed),"-o",str(output)]
   env=os.environ.copy();env["OMP_NUM_THREADS"]="4";started=time.monotonic()
   try:result=subprocess.run(argv,cwd=str(SOURCE_DIR),env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=900,check=False)
   except subprocess.TimeoutExpired:self.send_json(504,{"error":"GENERATION_TIMEOUT","message":"تجاوز التوليد الحد الزمني المحلي البالغ 15 دقيقة."});return
   if result.returncode!=0 or not output.is_file():
    tail=(result.stdout or "")[-1800:];print("[local-image] engine_failed exit="+str(result.returncode)+" output="+tail.replace("\n"," ")[:900],flush=True)
    self.send_json(502,{"error":"LOCAL_GENERATION_FAILED","message":"فشل محرك التوليد المحلي. راجع سجل Termux."});return
   size=output.stat().st_size
   if size<128 or size>MAX_OUTPUT:self.send_json(502,{"error":"INVALID_IMAGE_OUTPUT"});return
   encoded=base64.b64encode(output.read_bytes()).decode("ascii")
   self.send_json(201,{"image":"data:image/png;base64,"+encoded,"filename":filename,"width":width,"height":height,"steps":steps,"seed":seed,"model":"SD-Turbo Q4_0","engine":"stable-diffusion.cpp","local":True,"elapsed_seconds":round(time.monotonic()-started,2),"bytes":size})
  finally:GENERATION_LOCK.release()
def main():
 if not read_token():
  ENGINE_DIR.mkdir(parents=True,exist_ok=True);TOKEN_PATH.write_text(secrets.token_urlsafe(36)+"\n",encoding="utf-8");TOKEN_PATH.chmod(0o600)
 OUTPUT_DIR.mkdir(parents=True,exist_ok=True);server=ThreadingHTTPServer((HOST,PORT),Handler);server.daemon_threads=True
 print("SUMAF local image engine listening on http://127.0.0.1:"+str(PORT),flush=True);print("Pairing key: "+read_token(),flush=True);print(json.dumps(health_payload(),ensure_ascii=False),flush=True);server.serve_forever()
if __name__=="__main__":main()