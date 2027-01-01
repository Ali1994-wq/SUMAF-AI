#!/usr/bin/env python
import csv, io, json, os, re, sys, time, urllib.request, urllib.error, hashlib, subprocess, zipfile
from pathlib import Path
from datetime import datetime, timezone

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
_EXECUTOR_CANDIDATES = [
    Path(BASE_DIR) / "repo-build" / "services" / "runtime-agent",
    Path(BASE_DIR) / "services" / "runtime-agent",
    Path(__file__).resolve().parents[2] / "services" / "runtime-agent",
]
for _candidate in _EXECUTOR_CANDIDATES:
    if (_candidate / "termux_executor.py").is_file():
        sys.path.insert(0, str(_candidate))
        break
try:
    from termux_executor import workspace_operation, run_project_command, start_project_preview, stop_project_preview, ExecutorError
except ImportError:
    workspace_operation = run_project_command = start_project_preview = stop_project_preview = None
    class ExecutorError(ValueError):
        pass

WORKSPACE_BASE = Path(BASE_DIR) / "workspaces"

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

PROJECT_TASK_KEYS = {"workspace_operation", "project_command"}
MAX_SYNC_FILES = 200
MAX_SYNC_BYTES = 5 * 1024 * 1024
IGNORED_SYNC_DIRS = {".git", ".ssh", ".aws", ".config", ".secrets", "secrets",
                     "credentials", "node_modules", ".cache", ".next", ".turbo",
                     ".vite", "coverage", "dist", "build", "__pycache__", ".tmp", ".sumaf-preview"}
IGNORED_SYNC_NAMES = {".env", ".env.local", ".env.production", ".npmrc", ".pypirc", ".netrc"}
SECRET_SUFFIXES = {".pem", ".key", ".p12", ".pfx", ".jks", ".keystore"}
PROJECT_ID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)


def project_workspace(project_id):
    if not isinstance(project_id, str) or not PROJECT_ID_RE.fullmatch(project_id):
        raise ExecutorError("PROJECT_ID_REQUIRED")
    WORKSPACE_BASE.mkdir(parents=True, exist_ok=True)
    base = WORKSPACE_BASE.resolve(strict=True)
    root = base / project_id
    if root.is_symlink():
        raise ExecutorError("PROJECT_WORKSPACE_SYMLINK_DENIED")
    root.mkdir(parents=True, exist_ok=True)
    resolved = root.resolve(strict=True)
    if resolved == base or base not in resolved.parents:
        raise ExecutorError("PROJECT_WORKSPACE_OUTSIDE_ROOT")
    return resolved


def _safe_sync_path(path):
    if not isinstance(path, str) or not path or path.startswith("/") or "\\" in path or "\x00" in path:
        raise ExecutorError("INVALID_PROJECT_PATH")
    parts = path.split("/")
    if any(part in ("", ".", "..") or part.lower() in IGNORED_SYNC_DIRS or part.lower() in IGNORED_SYNC_NAMES for part in parts):
        raise ExecutorError("PROTECTED_PROJECT_PATH")
    if Path(path).suffix.lower() in SECRET_SUFFIXES:
        raise ExecutorError("PROTECTED_PROJECT_PATH")
    return path


def materialize_project_snapshot(root, files):
    if not isinstance(files, list) or len(files) > MAX_SYNC_FILES:
        raise ExecutorError("PROJECT_SNAPSHOT_LIMIT_EXCEEDED")
    validated = []
    total = 0
    for item in files:
        if not isinstance(item, dict):
            raise ExecutorError("INVALID_PROJECT_SNAPSHOT")
        path = _safe_sync_path(item.get("path"))
        content = item.get("content")
        if not isinstance(content, str):
            raise ExecutorError("INVALID_PROJECT_SNAPSHOT")
        size = len(content.encode("utf-8"))
        total += size
        if size > 1_000_000 or total > MAX_SYNC_BYTES:
            raise ExecutorError("PROJECT_SNAPSHOT_LIMIT_EXCEEDED")
        validated.append((path, content))
    snapshot = {}
    for path, content in validated:
        workspace_operation(str(root), "write", path, content=content)
        snapshot[path] = hashlib.sha256(content.encode("utf-8")).hexdigest()
    return snapshot


def collect_project_changes(root, snapshot):
    changes = []
    total = 0
    current_paths = set()
    for current, dirs, filenames in os.walk(root, followlinks=False):
        dirs[:] = [d for d in dirs if d.lower() not in IGNORED_SYNC_DIRS
                   and not os.path.islink(os.path.join(current, d))]
        for filename in filenames:
            full = os.path.join(current, filename)
            if os.path.islink(full) or filename.lower() in IGNORED_SYNC_NAMES or filename in {".sumaf-preview.json", ".sumaf-preview.log"}:
                continue
            path = os.path.relpath(full, root).replace(os.sep, "/")
            try:
                _safe_sync_path(path)
                if os.path.getsize(full) > 1_000_000:
                    continue
                with open(full, "rb") as stream:
                    raw = stream.read(1_000_001)
                if len(raw) > 1_000_000:
                    continue
                content = raw.decode("utf-8")
            except (OSError, UnicodeDecodeError, ExecutorError):
                continue
            current_paths.add(path)
            digest = hashlib.sha256(raw).hexdigest()
            if snapshot.get(path) == digest:
                continue
            total += len(raw)
            if len(changes) >= MAX_SYNC_FILES or total > MAX_SYNC_BYTES:
                raise ExecutorError("PROJECT_CHANGESET_LIMIT_EXCEEDED")
            suffix = Path(path).suffix.lower().lstrip(".")
            changes.append({"path": path, "content": content, "language": suffix or "plaintext"})
    for deleted in sorted(set(snapshot) - current_paths):
        if len(changes) >= MAX_SYNC_FILES:
            raise ExecutorError("PROJECT_CHANGESET_LIMIT_EXCEEDED")
        changes.append({"path": deleted, "deleted": True})
    return changes


def execute_project_task(claim, key, on_output=None):
    if workspace_operation is None or run_project_command is None:
        raise ExecutorError("TERMUX_EXECUTOR_MODULE_UNAVAILABLE")
    task = claim.get("task") or {}
    root = project_workspace(task.get("project_id"))
    snapshot = materialize_project_snapshot(root, claim.get("files", []))
    context = task.get("input_context") or {}
    approved = claim.get("execution_authorized") is True
    if key == "workspace_operation":
        operation = context.get("operation")
        result = workspace_operation(
            str(root), operation, context.get("path", ""),
            content=context.get("content"), destination=context.get("destination"),
            approval_granted=approved
        )
    elif key == "project_command":
        if context.get("preview_action") == "stop":
            result = stop_project_preview(str(root))
            if on_output:
                on_output("system" if result.get("ok") else "stderr", "Live Preview stopped" if result.get("ok") else str(result.get("stderr") or "preview stop failed"))
        elif context.get("build_and_preview") is True:
            build_argv = context.get("build_argv")
            preview_argv = context.get("preview_argv")
            if not isinstance(build_argv, list) or not build_argv or not isinstance(preview_argv, list) or not preview_argv:
                raise ExecutorError("INVALID_BUILD_AND_PREVIEW_REQUEST")
            if on_output:
                on_output("system", "بدأت مرحلة تثبيت الحزم وفحص البناء على Termux.")
            build_result = run_project_command(
                str(root), build_argv, cwd=context.get("cwd", "."),
                timeout_seconds=int(context.get("timeout_seconds", 540)),
                approval_granted=approved, on_output=on_output
            )
            if not build_result.get("ok"):
                if on_output:
                    on_output("stderr", "فشل البناء؛ لم يتم تشغيل خادم المعاينة.")
                result = {
                    "ok": False, "exit_code": int(build_result.get("exit_code", 1)),
                    "build": build_result, "preview": None,
                    "build_status": "failed", "preview_status": "skipped"
                }
            else:
                if on_output:
                    on_output("system", "اكتمل البناء بنجاح. جارٍ تشغيل خادم المعاينة الحية.")
                preview_result = start_project_preview(
                    str(root), preview_argv, cwd=context.get("cwd", "."),
                    port=int(context.get("port", 4173)),
                    timeout_seconds=int(context.get("preview_timeout_seconds", 45)),
                    enable_tunnel=context.get("tunnel", False) is True
                )
                preview_ok = bool(preview_result.get("ok"))
                if on_output:
                    on_output("system" if preview_ok else "stderr",
                              "Live Preview: " + str(preview_result.get("preview_url") or preview_result.get("stderr") or "server did not start"))
                result = {
                    "ok": preview_ok, "exit_code": 0 if preview_ok else int(preview_result.get("exit_code", 1)),
                    "build": build_result, "preview": preview_result,
                    "build_status": "completed", "preview_status": "ready" if preview_ok else "failed",
                    "preview_url": preview_result.get("preview_url"),
                    "public_preview_url": preview_result.get("public_preview_url"),
                    "local_preview_url": preview_result.get("local_preview_url"),
                    "port": preview_result.get("port", context.get("port", 4173))
                }
        elif context.get("preview") is True:
            result = start_project_preview(
                str(root), context.get("argv"), cwd=context.get("cwd", "."),
                port=int(context.get("port", 4173)), timeout_seconds=int(context.get("timeout_seconds", 45)),
                enable_tunnel=context.get("tunnel", False) is True
            )
            if on_output:
                on_output("system" if result.get("ok") else "stderr", "Live Preview: " + str(result.get("preview_url") or result.get("stderr") or "server did not start"))
        else:
            result = run_project_command(
                str(root), context.get("argv"),
                cwd=context.get("cwd", "."),
                timeout_seconds=context.get("timeout_seconds", 120),
                approval_granted=approved, on_output=on_output
            )
    else:
        raise ExecutorError("EXECUTOR_KEY_NOT_ALLOWED")
    changes = collect_project_changes(root, snapshot)
    return result, changes

def build_event_sender(task, lease):
    sequence = 0
    batch = []
    last_send = time.monotonic()
    def flush():
        nonlocal batch, last_send
        if not batch:
            return
        try:
            request("/worker/events", {"task_id": task["id"], "lease_token": lease, "events": batch})
        except Exception as exc:
            log("build_event_delivery_failed task="+task.get("id","?")+" err="+str(exc)[:160])
        batch = []
        last_send = time.monotonic()
    def emit(channel, message):
        nonlocal sequence, batch
        sequence += 1
        batch.append({"sequence": sequence, "channel": channel, "message": (str(message)[:2000] or " ")})
        if len(batch) >= 12 or time.monotonic() - last_send >= 0.6:
            flush()
    emit("system", "بدأ تنفيذ أمر البناء على Termux")
    flush()
    return emit, flush


def create_build_archive(root):
    excluded = {".git", ".ssh", ".aws", ".config", ".secrets", "secrets", "credentials", "node_modules", ".cache", ".tmp", "__pycache__", ".venv", "venv", ".next", ".turbo", "coverage", ".sumaf-preview"}
    excluded_files = {".env", ".env.local", ".env.production", ".npmrc", ".pypirc", ".netrc", "worker.token", "agent.json", "credentials.json", "service-account.json", "id_rsa", "id_ed25519", ".sumaf-preview.json", ".sumaf-preview.log"}
    buffer = io.BytesIO()
    count = 0
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for current, dirs, filenames in os.walk(root, topdown=True, followlinks=False):
            dirs[:] = [d for d in dirs if d not in excluded and not os.path.islink(os.path.join(current, d))]
            for filename in filenames:
                full = os.path.join(current, filename)
                if filename.lower() in excluded_files or filename.lower().startswith(".env") or Path(filename).suffix.lower() in {".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".secret", ".token"} or os.path.islink(full):
                    continue
                relative = os.path.relpath(full, root).replace(os.sep, "/")
                try:
                    if relative.startswith("/") or ".." in Path(relative).parts or any(part.lower() in {"secrets", "credentials"} for part in Path(relative).parts):
                        continue
                    if os.path.getsize(full) > 20_000_000:
                        continue
                    archive.write(full, relative)
                    count += 1
                    if count > 1500 or buffer.tell() > 45 * 1024 * 1024:
                        raise ExecutorError("BUILD_ARTIFACT_TOO_LARGE")
                except ExecutorError:
                    raise
                except OSError:
                    continue
    payload = buffer.getvalue()
    if not payload or len(payload) > 45 * 1024 * 1024:
        raise ExecutorError("BUILD_ARTIFACT_TOO_LARGE")
    return payload, count


def process_task(claim):
    task=claim["task"]; key=claim.get("command_key","")
    lease=claim.get("lease_token","")
    emit,flush_events=build_event_sender(task, lease)
    metadata={"executor":"sumaf-termux-worker","executor_version":"0.6.0","command_key":key}
    try:
        file_changes=[]
        if key in PROJECT_TASK_KEYS:
            result,file_changes=execute_project_task(claim,key,emit if key=="project_command" else None)
            status="completed" if result.get("ok",True) else "failed"
            exit_code=int(result.get("exit_code",0 if status=="completed" else 1))
            tests={"project_snapshot":"loaded","file_sync":"pending","files_changed":len(file_changes)}
            metadata.update({"executor":"sumaf-termux-project-executor","project_id":task.get("project_id")})
            if key == "project_command" and status == "completed" and not bool((task.get("input_context") or {}).get("preview")) and not bool((task.get("input_context") or {}).get("preview_task")):
                try:
                    root=project_workspace(task.get("project_id"))
                    artifact,artifact_files=create_build_archive(root)
                    filename="sumaf-build-"+task["id"][:8]+".zip"
                    signed=request("/worker/artifact",{"task_id":task["id"],"lease_token":lease,"action":"prepare","filename":filename,"size_bytes":len(artifact)})
                    signed_url=signed["signedUrl"]
                    if signed_url.startswith("/"):
                        signed_url=BASE.split("/functions/",1)[0]+"/storage/v1"+signed_url
                    upload_request=urllib.request.Request(signed_url,data=artifact,method="PUT",headers={"Content-Type":"application/zip"})
                    with urllib.request.urlopen(upload_request,timeout=180) as upload_response:
                        if upload_response.status not in (200,201):
                            raise ExecutorError("BUILD_ARTIFACT_UPLOAD_HTTP_"+str(upload_response.status))
                    stored=request("/worker/artifact",{"task_id":task["id"],"lease_token":lease,"action":"complete","filename":filename,"size_bytes":len(artifact),"storage_path":signed.get("storage_path")})
                    metadata["artifact"]={"available":True,"filename":stored.get("filename"),"size_bytes":len(artifact),"files":artifact_files}
                    emit("system","تم تجهيز حزمة ZIP للتنزيل")
                except Exception as artifact_error:
                    metadata["artifact"]={"available":False,"error":str(artifact_error)[:160]}
                    emit("stderr","تعذر تجهيز حزمة التنزيل: "+str(artifact_error)[:160])
        else:
            if key not in HANDLERS: raise ValueError("EXECUTOR_KEY_NOT_ALLOWED")
            result=HANDLERS[key](task.get("input_context") or {})
            if key == "static_code_review" and result.get("checks", {}).get("input_present") is False:
                raise ValueError("STATIC_REVIEW_SOURCE_MISSING")
            status="completed"; exit_code=0
            tests={"static_checks":"passed","code_executed":False}
            metadata["executor"]="sumaf-termux-static-worker"
        flush_events()
        emit("system","انتهى أمر البناء: "+status)
        flush_events()
        stdout=json.dumps(result,ensure_ascii=False)
        response=request("/worker/complete",{
            "task_id":task["id"],"lease_token":lease,"status":status,"exit_code":exit_code,
            "stdout":stdout,"stderr":str(result.get("stderr",""))[:12000],
            "tests":tests,"file_changes":file_changes,
            "metadata":metadata
        })
        log("completed task="+task["id"]+" executor="+key+" status="+status+
            " synced="+str(response.get("synced_file_changes",0)))
    except Exception as exc:
        try:
            flush_events()
            request("/worker/complete",{"task_id":task["id"],"lease_token":lease,"status":"failed","exit_code":1,
                    "stdout":"","stderr":str(exc)[:1000],"tests":{"execution":"failed"},"file_changes":[],
                    "metadata":metadata})
        except Exception as completion_error:
            log("completion_failed task="+task.get("id","?")+" err="+str(completion_error))
        log("task_failed task="+task.get("id","?")+" err="+str(exc))

def main():
    if not os.path.isfile(TOKEN_PATH): raise SystemExit("worker.token is missing")
    last_heartbeat=0
    last_idle_log=0
    phase="startup"
    log("worker_start id="+WORKER_ID+" mode=project_scoped_termux_execution")
    while True:
        try:
            now=time.time()
            if now-last_heartbeat>25:
                phase="heartbeat"
                hb=request("/worker/heartbeat",{})
                last_heartbeat=now
                log("heartbeat_ok worker="+str(hb.get("worker_id")))
            phase="claim"
            claim=request("/worker/claim",{})
            if claim.get("claimed"):
                task=claim.get("task") or {}
                log("task_claimed task="+str(task.get("id","unknown"))+" type="+str(task.get("task_type","unknown")))
                phase="execute"
                process_task(claim)
                phase="claim"
            else:
                if now-last_idle_log>=30:
                    log("claim_idle worker="+WORKER_ID)
                    last_idle_log=now
                time.sleep(POLL_SECONDS)
        except urllib.error.HTTPError as e:
            log("http_error phase="+phase+" status="+str(e.code)+" body="+e.read(500).decode(errors="replace"))
            time.sleep(10)
        except Exception as e:
            log("loop_error phase="+phase+" "+repr(e))
            time.sleep(10)

if __name__=="__main__": main()

[executed on device: localhost (9f0651a8-bf22-4edd-afe1-b1367e17a4e1)]