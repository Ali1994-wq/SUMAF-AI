#!/usr/bin/env python
import csv, io, json, os, re, sys, time, urllib.request, urllib.error, hashlib, subprocess
from datetime import datetime, timezone

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

BASE = "https://bafggqlzhykdjejvbcko.supabase.co/functions/v1/sumaf-ai-gateway"
TOKEN_PATH = os.path.join(os.path.dirname(__file__), "worker.token")
LOG_PATH = os.path.join(os.path.dirname(__file__), "worker.log")
WORKER_ID = "3f258ff0-2205-4212-a997-eeec70c91ae5"
POLL_SECONDS = 5

def log(msg):
    line = datetime.now(timezone.utc).isoformat() + " " + str(msg)[:500]
    with open(LOG_PATH, "a", encoding="utf-8") as f: f.write(line + "\n")

def gateway_headers(worker_token, publishable_key):
    if not isinstance(worker_token, str) or len(worker_token.strip()) < 64:
        raise ValueError("WORKER_TOKEN_MISSING")
    if not isinstance(publishable_key, str) or len(publishable_key.strip()) < 8:
        raise ValueError("GATEWAY_PUBLISHABLE_KEY_MISSING")
    return {
        "Content-Type": "application/json",
        "apikey": publishable_key.strip(),
        "x-worker-token": worker_token.strip(),
    }

def request(path, payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    with open(TOKEN_PATH, encoding="utf-8") as f:
        worker_token = f.read().strip()
    config_path = os.path.join(BASE_DIR, "agent.json")
    publishable_key = os.environ.get("SUMAF_GATEWAY_API_KEY", "").strip()
    if not publishable_key and os.path.isfile(config_path):
        with open(config_path, encoding="utf-8") as f:
            publishable_key = str(json.load(f).get("publishable_key") or "").strip()
    req = urllib.request.Request(BASE + path, data=data, method="POST",
        headers=gateway_headers(worker_token, publishable_key))
    with urllib.request.urlopen(req, timeout=35) as res:
        return json.loads(res.read().decode())

def static_code_review(ctx):
    code = next((ctx.get(key) for key in ("code", "source_code", "new_code", "content", "file_content") if isinstance(ctx.get(key), str) and ctx.get(key).strip()), "")
    lang = str(ctx.get("language") or "text").lower()
    if not code.strip():
        return {"summary":"لا يوجد كود داخل input_context.code لمراجعته.","findings":[],"checks":{"input_present":False}}
    rules = [
      ("possible-secret", r"(?i)(api[_-]?key|secret|password|token)\s*[:=]\s*['\"][^'\"]{8,}['\"]", "احتمال وجود سر أو مفتاح ثابت داخل المصدر."),
      ("dynamic-eval", r"\beval\s*\(", "استخدام eval قد يسمح بتنفيذ تعبيرات غير موثوقة."),
      ("python-exec", r"\bexec\s*\(", "استخدام exec يحتاج مراجعة مصدر المدخلات."),
      ("shell-true", r"shell\s*=\s*True", "تشغيل subprocess عبر shell=True يزيد مخاطر حقن الأوامر."),
      ("sql-concat", r"(?i)(SELECT|UPDATE|DELETE|INSERT)[^\n]{0,100}(\+\s*\w+|\%s|\{\w+\})", "احتمال بناء SQL بدمج نصوص؛ استخدم parameterized queries."),
      ("debug-output", r"(?i)\b(print\s*\(|console\.log\s*\()", "مخرجات تصحيح قد تكشف بيانات أو تفاصيل تشغيل.")
    ]
    findings=[]
    for key,pattern,desc in rules:
        for m in re.finditer(pattern, code):
            line=code.count("\n",0,m.start())+1
            findings.append({"rule":key,"severity":"high" if key in ("possible-secret","dynamic-eval","python-exec","shell-true") else "medium","line":line,"message":desc})
    lines=code.splitlines()
    return {"summary":f"تم فحص {len(lines)} سطراً من كود {lang} بقواعد ثابتة؛ لم يتم تشغيل الكود.","findings":findings[:100],
            "checks":{"input_present":True,"source_length":len(code),"line_count":len(lines),"static_rules":len(rules),"code_executed":False},
            "recommendations":["راجع النتائج قبل اعتماد التغييرات.","شغّل الاختبارات داخل Sandbox مستقل قبل النشر."]}

def static_data_profile(ctx):
    raw=ctx.get("csv") or ctx.get("data") or ctx.get("content") or ""
    if isinstance(raw,list):
        rows=raw
        if not rows: return {"rows":0,"columns":[],"missing":{}}
        headers=list(rows[0].keys()) if isinstance(rows[0],dict) else []
        data=rows
    elif isinstance(raw,str) and raw.strip():
        try:
            parsed=json.loads(raw)
            if isinstance(parsed,list):
                data=parsed; headers=list(parsed[0].keys()) if parsed and isinstance(parsed[0],dict) else []
            else: data=[]
        except Exception:
            parsed=list(csv.DictReader(io.StringIO(raw)))
            data=parsed; headers=list(parsed[0].keys()) if parsed else []
    else:
        return {"summary":"أرسل csv أو data أو content حتى أستطيع تحليل البيانات.","rows":0,"columns":[]}
    missing={}
    for col in headers:
        missing[col]=sum(1 for row in data if isinstance(row,dict) and (row.get(col) is None or str(row.get(col)).strip()==""))
    return {"summary":"ملف تعريف وصفي أولي للبيانات؛ لا يتضمن استنتاجاً سببياً أو تدريب نموذج.",
            "rows":len(data),"columns":headers,"missing_values":missing,
            "checks":{"duplicate_rows":len(data)-len({json.dumps(x,sort_keys=True,ensure_ascii=False) for x in data}),
                      "profiled_at":datetime.now(timezone.utc).isoformat()}}

def static_analysis(ctx):
    text=str(ctx.get("text") or ctx.get("prompt") or ctx.get("request") or ctx.get("content") or "")
    words=re.findall(r"\w+",text,flags=re.UNICODE)
    return {"summary":"تحليل بنيوي أولي للنص المرسل إلى العامل المحلي.",
            "characters":len(text),"words":len(words),"lines":len(text.splitlines()),
            "sha256":hashlib.sha256(text.encode()).hexdigest(),
            "note":"لم يتم استدعاء نموذج لغوي في هذا العامل؛ استخدم SUMAF Core للمراجعة الدلالية."}

def fixed_version(ctx, executable, args):
    path = os.path.join(os.path.dirname(sys.executable), executable)
    if not os.path.isfile(path) or not os.access(path, os.X_OK):
        return {"available": False, "command": executable, "error": "COMMAND_NOT_INSTALLED"}
    result = subprocess.run([path] + args, cwd=BASE_DIR, stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=8,
        check=False, env={"PATH": os.environ.get("PATH", ""), "HOME": os.path.expanduser("~"), "LANG": "C.UTF-8"})
    return {"available": True, "command": executable + " " + " ".join(args),
        "exit_code": result.returncode, "stdout": result.stdout[:2000].strip(),
        "stderr": result.stderr[:1000].strip(), "working_directory": BASE_DIR}

def local_pwd(ctx):
    return {"working_directory": BASE_DIR, "platform": sys.platform, "architecture": os.uname().machine}

def node_version(ctx): return fixed_version(ctx, "node", ["--version"])
def python_version(ctx): return fixed_version(ctx, "python", ["--version"])
def git_version(ctx): return fixed_version(ctx, "git", ["--version"])

HANDLERS={"static_code_review":static_code_review,"static_data_profile":static_data_profile,
          "static_analysis":static_analysis,"pwd":local_pwd,"node_version":node_version,
          "python_version":python_version,"git_version":git_version}

def process_task(claim):
    task=claim["task"]; key=claim.get("command_key","")
    lease=claim.get("lease_token","")
    try:
        if key not in HANDLERS: raise ValueError("EXECUTOR_KEY_NOT_ALLOWED")
        result=HANDLERS[key](task.get("input_context") or {})
        if key == "static_code_review" and result.get("checks", {}).get("input_present") is False:
            raise ValueError("STATIC_REVIEW_SOURCE_MISSING")
        stdout=json.dumps(result,ensure_ascii=False)
        request("/worker/complete",{"task_id":task["id"],"lease_token":lease,"status":"completed","exit_code":0,
                "stdout":stdout,"stderr":"","tests":{"static_checks":"passed","code_executed":False},
                "metadata":{"executor":"sumaf-termux-static-worker","executor_version":"0.3.1","command_key":key}})
        log("completed task="+task["id"]+" executor="+key)
    except Exception as exc:
        try:
            request("/worker/complete",{"task_id":task["id"],"lease_token":lease,"status":"failed","exit_code":1,
                    "stdout":"","stderr":str(exc)[:1000],"tests":{"static_checks":"failed"},
                    "metadata":{"executor":"sumaf-termux-static-worker","command_key":key}})
        except Exception as completion_error:
            log("completion_failed task="+task.get("id","?")+" err="+str(completion_error))
        log("task_failed task="+task.get("id","?")+" err="+str(exc))

def main():
    if not os.path.isfile(TOKEN_PATH): raise SystemExit("worker.token is missing")
    last_heartbeat=0
    log("worker_start id="+WORKER_ID+" mode=static_safe_execution")
    while True:
        try:
            now=time.time()
            if now-last_heartbeat>25:
                hb=request("/worker/heartbeat",{})
                last_heartbeat=now
                log("heartbeat_ok worker="+str(hb.get("worker_id")))
            claim=request("/worker/claim",{})
            if claim.get("claimed"):
                process_task(claim)
            else:
                time.sleep(POLL_SECONDS)
        except urllib.error.HTTPError as e:
            log("http_error status="+str(e.code)+" body="+e.read(500).decode(errors="replace"))
            time.sleep(10)
        except Exception as e:
            log("loop_error "+repr(e))
            time.sleep(10)

if __name__=="__main__": main()
