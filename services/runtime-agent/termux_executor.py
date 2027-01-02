"""Project-scoped Termux executor. This is a local runtime adapter, not a hostile-code sandbox."""
from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess
import threading
import queue
from pathlib import Path
from typing import Any

MAX_FILE_BYTES = 1_000_000
MAX_OUTPUT_CHARS = 24_000
MAX_TIMEOUT_SECONDS = 600
_PREVIEW_PROCESSES: dict[int, subprocess.Popen] = {}
_PREVIEW_TUNNELS: dict[int, subprocess.Popen] = {}
BLOCKED_PARTS = {".git", ".ssh", ".aws", ".config", ".secrets", "secrets", "credentials", "node_modules"}
BLOCKED_NAMES = {".env", ".env.local", ".env.production", ".npmrc", ".pypirc", ".netrc"}
SECRET_SUFFIXES = {".pem", ".key", ".p12", ".pfx", ".jks", ".keystore"}
EXECUTABLES = {"bash", "sh", "pwd", "whoami", "ls", "cat", "node", "npm", "npx", "pnpm", "yarn", "python", "python3", "pip", "pip3", "git", "pytest", "ruff", "tsc", "vite", "turbo"}
GIT_READ = {"--version", "status", "diff", "log", "show", "branch", "rev-parse", "remote", "tag"}
GIT_WRITE = {"add", "commit", "switch", "checkout", "restore", "reset", "merge", "rebase", "cherry-pick", "tag"}
GIT_NETWORK = {"fetch", "pull", "push", "clone", "ls-remote"}


class ExecutorError(ValueError):
    pass


def _safe_relative_path(root: Path, raw: str, *, allow_root: bool = False) -> Path:
    if not isinstance(raw, str) or not raw or "\x00" in raw or "\\" in raw:
        raise ExecutorError("INVALID_PROJECT_PATH")
    rel = Path(raw)
    if rel.is_absolute() or any(part in {"", ".", ".."} for part in raw.split("/")):
        raise ExecutorError("PROJECT_PATH_OUTSIDE_ROOT")
    parts = [p.lower() for p in rel.parts]
    if any(p in BLOCKED_PARTS or p in BLOCKED_NAMES for p in parts):
        raise ExecutorError("PROTECTED_PROJECT_PATH")
    if rel.suffix.lower() in SECRET_SUFFIXES:
        raise ExecutorError("PROTECTED_PROJECT_PATH")
    root_real = root.resolve(strict=True)
    target = root_real.joinpath(rel)
    # Resolve the nearest existing parent to prevent symlink escapes.
    probe = target
    while not probe.exists() and not probe.is_symlink() and probe != root_real:
        probe = probe.parent
    resolved_probe = probe.resolve(strict=True)
    if resolved_probe != root_real and root_real not in resolved_probe.parents:
        raise ExecutorError("PROJECT_PATH_SYMLINK_ESCAPE")
    if target.exists() or target.is_symlink():
        resolved = target.resolve(strict=True)
        if resolved != root_real and root_real not in resolved.parents:
            raise ExecutorError("PROJECT_PATH_SYMLINK_ESCAPE")
        resolved_rel = resolved.relative_to(root_real)
        if any(part.lower() in BLOCKED_PARTS or part.lower() in BLOCKED_NAMES for part in resolved_rel.parts) or resolved.suffix.lower() in SECRET_SUFFIXES:
            raise ExecutorError("PROTECTED_PROJECT_PATH")
    if not allow_root and target == root_real:
        raise ExecutorError("PROJECT_ROOT_OPERATION_DENIED")
    return target


def workspace_operation(project_root: str, operation: str, path: str, *, content: str | None = None,
                        destination: str | None = None, approval_granted: bool = False) -> dict[str, Any]:
    if operation in {"delete", "move"} and not approval_granted:
        raise ExecutorError("APPROVAL_REQUIRED")
    root = Path(project_root).resolve(strict=True)
    if not root.is_dir():
        raise ExecutorError("PROJECT_ROOT_NOT_DIRECTORY")
    target = _safe_relative_path(root, path)
    if operation == "list":
        if not target.exists() or not target.is_dir():
            raise ExecutorError("DIRECTORY_NOT_FOUND")
        entries = []
        for item in sorted(target.iterdir(), key=lambda p: p.name.lower())[:500]:
            if item.name.lower() in BLOCKED_PARTS or item.name.lower() in BLOCKED_NAMES:
                continue
            entries.append({"name": item.name, "type": "directory" if item.is_dir() else "file"})
        return {"ok": True, "entries": entries}
    if operation == "read":
        if not target.is_file():
            raise ExecutorError("FILE_NOT_FOUND")
        if target.stat().st_size > MAX_FILE_BYTES:
            raise ExecutorError("FILE_TOO_LARGE")
        return {"ok": True, "content": target.read_text(encoding="utf-8")}
    if operation == "write":
        if not isinstance(content, str) or len(content.encode("utf-8")) > MAX_FILE_BYTES:
            raise ExecutorError("INVALID_FILE_CONTENT")
        target.parent.mkdir(parents=True, exist_ok=True)
        _safe_relative_path(root, path)
        target.write_text(content, encoding="utf-8")
        return {"ok": True, "bytes_written": len(content.encode("utf-8"))}
    if operation == "mkdir":
        target.mkdir(parents=True, exist_ok=True)
        return {"ok": True, "created": path}
    if operation == "delete":
        if target.is_dir():
            shutil.rmtree(target)
        elif target.exists():
            target.unlink()
        else:
            raise ExecutorError("PATH_NOT_FOUND")
        return {"ok": True, "deleted": path}
    if operation in {"copy", "move"}:
        if not isinstance(destination, str):
            raise ExecutorError("DESTINATION_REQUIRED")
        dest = _safe_relative_path(root, destination)
        dest.parent.mkdir(parents=True, exist_ok=True)
        if operation == "copy":
            shutil.copytree(target, dest) if target.is_dir() else shutil.copy2(target, dest)
        else:
            shutil.move(str(target), str(dest))
        return {"ok": True, operation: path, "destination": destination}
    raise ExecutorError("WORKSPACE_OPERATION_NOT_ALLOWED")


def start_project_preview(project_root: str, argv: list[str], *, cwd: str = ".", port: int = 4173, timeout_seconds: int = 45, enable_tunnel: bool = False) -> dict[str, Any]:
    """Start a detached project dev server and verify it is listening on the requested loopback port."""
    import json, socket, time
    root = Path(project_root).resolve(strict=True)
    if not root.is_dir() or not isinstance(argv, list) or not argv or len(argv) > 80:
        raise ExecutorError("INVALID_PREVIEW_REQUEST")
    if any(not isinstance(arg, str) or "\x00" in arg or len(arg) > 4000 for arg in argv):
        raise ExecutorError("INVALID_COMMAND_ARGUMENT")
    if not isinstance(port, int) or port < 1024 or port > 65535:
        raise ExecutorError("INVALID_PREVIEW_PORT")
    working = root if cwd == "." else _safe_relative_path(root, cwd)
    if not working.is_dir():
        raise ExecutorError("WORKING_DIRECTORY_NOT_FOUND")
    state_file = root / ".sumaf-preview.json"
    log_file = root / ".sumaf-preview.log"
    tunnel_dir = root / ".sumaf-preview"
    tunnel_dir.mkdir(exist_ok=True)
    tunnel_log = tunnel_dir / "tunnel.log"
    known_hosts = tunnel_dir / "known_hosts"
    local_url = f"http://127.0.0.1:{port}/"

    def listening():
        with socket.socket() as sock:
            sock.settimeout(0.35)
            return sock.connect_ex(("127.0.0.1", port)) == 0

    def http_status():
        import urllib.request, urllib.error
        try:
            with urllib.request.urlopen(local_url, timeout=1.5) as response:
                return int(response.status)
        except urllib.error.HTTPError as error:
            status = int(error.code)
            error.close()
            return status
        except (urllib.error.URLError, TimeoutError, OSError, ValueError):
            return None

    def stop_existing_tunnel(tunnel_pid):
        try:
            tunnel_pid = int(tunnel_pid or 0)
            if tunnel_pid <= 1:
                return
            command_line = (Path("/proc") / str(tunnel_pid) / "cmdline").read_bytes()
            if b"localhost.run" in command_line and b"-R" in command_line:
                os.kill(tunnel_pid, signal.SIGTERM)
                _PREVIEW_TUNNELS.pop(tunnel_pid, None)
        except (OSError, ValueError, TypeError):
            pass

    def public_tunnel():
        if not enable_tunnel:
            return None, None
        ssh = shutil.which("ssh")
        if not ssh:
            return None, None
        command = [ssh, "-T", "-o", "StrictHostKeyChecking=accept-new",
                   "-o", f"UserKnownHostsFile={known_hosts}",
                   "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=30",
                   "-o", "ServerAliveCountMax=3", "-R", f"80:127.0.0.1:{port}",
                   "nokey@localhost.run"]
        with tunnel_log.open("w", encoding="utf-8") as output:
            tunnel = subprocess.Popen(command, cwd=str(root), stdin=subprocess.DEVNULL,
                                      stdout=output, stderr=subprocess.STDOUT,
                                      env={"PATH": os.environ.get("PATH", ""), "HOME": str(root), "LANG": "C.UTF-8"},
                                      start_new_session=True, close_fds=True)
        _PREVIEW_TUNNELS[tunnel.pid] = tunnel
        deadline = time.monotonic() + 14
        pattern = re.compile(r"https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.app\.lhr\.life", re.I)
        while time.monotonic() < deadline:
            if tunnel.poll() is not None:
                break
            try:
                match = pattern.search(tunnel_log.read_text(encoding="utf-8", errors="replace"))
            except OSError:
                match = None
            if match:
                return match.group(0), tunnel.pid
            time.sleep(0.35)
        try:
            os.killpg(tunnel.pid, __import__("signal").SIGTERM)
        except ProcessLookupError:
            pass
        tunnel.wait(timeout=3)
        _PREVIEW_TUNNELS.pop(tunnel.pid, None)
        return None, None

    if listening():
        try:
            existing = json.loads(state_file.read_text(encoding="utf-8"))
            existing_pid = int(existing.get("pid", 0))
            if int(existing.get("port", 0)) == port and existing_pid > 1:
                os.kill(existing_pid, 0)
                status_code = http_status()
                if status_code != 200:
                    return {"ok": False, "port": port, "pid": existing_pid,
                            "http_status": status_code, "stderr": "PREVIEW_HTTP_CHECK_FAILED"}
                public_url = existing.get("public_preview_url") if enable_tunnel else None
                tunnel_pid = existing.get("tunnel_pid") if enable_tunnel else None
                if not enable_tunnel:
                    stop_existing_tunnel(existing.get("tunnel_pid"))
                elif not public_url:
                    public_url, tunnel_pid = public_tunnel()
                preview_url = public_url or local_url
                existing.update({"url": preview_url, "preview_url": preview_url,
                                 "local_preview_url": local_url, "public_preview_url": public_url,
                                 "tunnel_pid": tunnel_pid})
                state_file.write_text(json.dumps(existing), encoding="utf-8")
                return {"ok": True, "preview_url": preview_url, "local_preview_url": local_url,
                        "public_preview_url": public_url, "port": port, "pid": existing_pid,
                        "http_status": 200, "tunnel_pid": tunnel_pid, "reused": True}
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            pass
        return {"ok": False, "port": port, "stderr": "PREVIEW_PORT_ALREADY_IN_USE"}
    project_tmp = root / ".tmp"
    project_tmp.mkdir(exist_ok=True)
    project_cache = root / ".cache"
    project_cache.mkdir(exist_ok=True)
    env = {key: value for key, value in os.environ.items() if key in {"PATH", "PREFIX", "LANG", "LC_ALL", "TERM", "CI", "ANDROID_ROOT", "ANDROID_DATA", "JAVA_HOME"}}
    env["COREPACK_HOME"] = os.environ.get("COREPACK_HOME", str(Path.home() / ".cache" / "node" / "corepack"))
    env.update({"HOME": str(root), "TMPDIR": str(project_tmp), "npm_config_cache": str(project_cache / "npm")})
    if enable_tunnel:
        # Vite 6 blocks unknown Host headers by default. Allow only the temporary tunnel suffix.
        env["__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS"] = ".app.lhr.life"
    with log_file.open("w", encoding="utf-8") as output:
        process = subprocess.Popen(argv, cwd=str(working), stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                                   env=env, start_new_session=True, close_fds=True)
    _PREVIEW_PROCESSES[process.pid] = process
    deadline = time.monotonic() + min(max(timeout_seconds, 5), 90)
    last_http_status = None
    while time.monotonic() < deadline:
        if listening():
            last_http_status = http_status()
            if last_http_status == 200:
                public_url, tunnel_pid = public_tunnel()
                preview_url = public_url or local_url
                state_file.write_text(json.dumps({"pid": process.pid, "port": port, "url": preview_url,
                    "preview_url": preview_url, "local_preview_url": local_url,
                    "public_preview_url": public_url, "tunnel_pid": tunnel_pid, "argv": argv}), encoding="utf-8")
                return {"ok": True, "preview_url": preview_url, "local_preview_url": local_url,
                        "public_preview_url": public_url, "port": port, "pid": process.pid,
                        "http_status": 200, "tunnel_pid": tunnel_pid, "reused": False}
        if process.poll() is not None:
            break
        time.sleep(0.5)
    try:
        tail = log_file.read_text(encoding="utf-8", errors="replace")[-4000:]
    except OSError:
        tail = ""
    if process.poll() is None:
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=2)
    _PREVIEW_PROCESSES.pop(process.pid, None)
    reason = "PREVIEW_HTTP_CHECK_FAILED" if last_http_status is not None else "PREVIEW_SERVER_NOT_READY"
    return {"ok": False, "exit_code": process.poll(), "http_status": last_http_status,
            "stderr": reason + "\n" + tail, "pid": process.pid, "port": port}


def stop_project_preview(project_root: str) -> dict[str, Any]:
    """Stop only the preview process recorded for this project workspace."""
    import json, signal, socket, time
    root = Path(project_root).resolve(strict=True)
    state_file = root / ".sumaf-preview.json"
    if not state_file.is_file():
        return {"ok": True, "stopped": False, "reason": "PREVIEW_NOT_REGISTERED"}
    try:
        state = json.loads(state_file.read_text(encoding="utf-8"))
        pid = int(state.get("pid", 0))
        port = int(state.get("port", 0))
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        raise ExecutorError("PREVIEW_STATE_INVALID")
    if pid <= 1 or port < 1024 or port > 65535:
        raise ExecutorError("PREVIEW_STATE_INVALID")
    tunnel_pid = int(state.get("tunnel_pid") or 0)
    for process_id in (tunnel_pid, pid):
        if process_id <= 1:
            continue
        try:
            if os.getpgid(process_id) != process_id:
                raise ExecutorError("PREVIEW_PROCESS_GROUP_MISMATCH")
            os.killpg(process_id, signal.SIGTERM)
        except ProcessLookupError:
            pass
        managed = _PREVIEW_TUNNELS.pop(process_id, None) or _PREVIEW_PROCESSES.pop(process_id, None)
        if managed is not None:
            try:
                managed.wait(timeout=3)
            except subprocess.TimeoutExpired:
                managed.kill()
                managed.wait(timeout=2)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        with socket.socket() as sock:
            sock.settimeout(0.2)
            if sock.connect_ex(("127.0.0.1", port)) != 0:
                state["stopped"] = True
                state["stopped_at"] = time.time()
                state_file.write_text(json.dumps(state), encoding="utf-8")
                process = _PREVIEW_PROCESSES.pop(pid, None)
                if process is not None:
                    process.poll()
                return {"ok": True, "stopped": True, "port": port, "tunnel_stopped": tunnel_pid > 1}
        time.sleep(0.2)
    return {"ok": False, "stopped": False, "port": port, "stderr": "PREVIEW_STOP_TIMEOUT"}


def run_project_command(project_root: str, argv: list[str], *, cwd: str = ".",
                        timeout_seconds: int = 120, approval_granted: bool = False,
                        on_output=None) -> dict[str, Any]:
    root = Path(project_root).resolve(strict=True)
    if not root.is_dir() or not isinstance(argv, list) or not argv or len(argv) > 80:
        raise ExecutorError("INVALID_COMMAND_REQUEST")
    if any(not isinstance(arg, str) or "\x00" in arg or len(arg) > 4000 for arg in argv):
        raise ExecutorError("INVALID_COMMAND_ARGUMENT")
    executable = Path(argv[0]).name
    if not executable or executable in {".", ".."}:
        raise ExecutorError("INVALID_EXECUTABLE")
    shell_command = executable in {"bash", "sh"}
    if shell_command:
        if len(argv) < 3 or argv[1] not in {"-lc", "-c"}:
            raise ExecutorError("SHELL_COMMAND_FORMAT_INVALID")
    else:
        for arg in argv[1:]:
            if arg.startswith("/") or re.match(r"^[A-Za-z]:[\\/]", arg) or ".." in Path(arg).parts:
                raise ExecutorError("COMMAND_ARGUMENT_OUTSIDE_PROJECT")
    working = root if cwd == "." else _safe_relative_path(root, cwd)
    if not working.exists() or not working.is_dir():
        raise ExecutorError("WORKING_DIRECTORY_NOT_FOUND")
    if not isinstance(timeout_seconds, int) or timeout_seconds < 1:
        raise ExecutorError("INVALID_TIMEOUT")
    timeout = min(timeout_seconds, MAX_TIMEOUT_SECONDS)
    # User-directed Termux commands execute immediately. The OS account and
    # Android/Termux permissions remain the authority boundary, not UI approval.
    project_tmp = root / ".tmp"
    project_tmp.mkdir(exist_ok=True)
    project_cache = root / ".cache"
    project_cache.mkdir(exist_ok=True)
    safe_env = {key: value for key, value in os.environ.items()
                if key in {"PATH", "PREFIX", "LANG", "LC_ALL", "TERM",
                           "CI", "ANDROID_ROOT", "ANDROID_DATA", "JAVA_HOME"}}
    # Keep Corepack's shared Termux cache while isolating the command HOME to
    # the project. Otherwise every project build redownloads its pinned pnpm.
    safe_env["COREPACK_HOME"] = os.environ.get(
        "COREPACK_HOME", str(Path.home() / ".cache" / "node" / "corepack")
    )
    safe_env.update({"HOME": str(root), "TMPDIR": str(project_tmp),
                     "npm_config_cache": str(project_cache / "npm")})
    try:
        if on_output is None:
            completed = subprocess.run(argv, cwd=str(working), stdin=subprocess.DEVNULL,
                                       stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                       text=True, encoding="utf-8", errors="replace",
                                       timeout=timeout, check=False, env=safe_env)
            return {"ok": completed.returncode == 0, "exit_code": completed.returncode,
                    "stdout": completed.stdout[-MAX_OUTPUT_CHARS:],
                    "stderr": completed.stderr[-MAX_OUTPUT_CHARS:],
                    "cwd": str(working.relative_to(root)), "timed_out": False}

        process = subprocess.Popen(argv, cwd=str(working), stdin=subprocess.DEVNULL,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   text=True, encoding="utf-8", errors="replace",
                                   bufsize=1, env=safe_env)
        output_queue = queue.Queue()
        def read_pipe(pipe, channel):
            try:
                for line in iter(pipe.readline, ""):
                    output_queue.put((channel, line.rstrip("\r\n")))
            finally:
                pipe.close()
                output_queue.put((channel, None))
        readers = [threading.Thread(target=read_pipe, args=(process.stdout, "stdout"), daemon=True),
                   threading.Thread(target=read_pipe, args=(process.stderr, "stderr"), daemon=True)]
        for reader in readers:
            reader.start()
        collected = {"stdout": [], "stderr": []}
        closed = set()
        import time
        deadline = time.monotonic() + timeout
        timed_out = False
        while len(closed) < 2 or process.poll() is None:
            if process.poll() is None and time.monotonic() >= deadline:
                timed_out = True
                process.kill()
            try:
                channel, line = output_queue.get(timeout=0.15)
                if line is None:
                    closed.add(channel)
                else:
                    collected[channel].append(line)
                    if sum(map(len, collected.values())) > MAX_OUTPUT_CHARS * 2:
                        collected[channel] = collected[channel][-MAX_OUTPUT_CHARS // 2:]
                    on_output(channel, line)
            except queue.Empty:
                if process.poll() is not None and len(closed) == 2:
                    break
        exit_code = process.wait()
        for reader in readers:
            reader.join(timeout=1)
        stdout = "\n".join(collected["stdout"])[-MAX_OUTPUT_CHARS:]
        stderr = "\n".join(collected["stderr"])[-MAX_OUTPUT_CHARS:]
        if timed_out:
            stderr = (stderr + "\nCOMMAND_TIMEOUT")[-MAX_OUTPUT_CHARS:]
        return {"ok": exit_code == 0 and not timed_out, "exit_code": 124 if timed_out else exit_code,
                "stdout": stdout, "stderr": stderr,
                "cwd": str(working.relative_to(root)), "timed_out": timed_out}
    except subprocess.TimeoutExpired as exc:
        stdout = exc.stdout.decode(errors="replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        stderr = exc.stderr.decode(errors="replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        return {"ok": False, "exit_code": 124, "stdout": stdout[-MAX_OUTPUT_CHARS:],
                "stderr": (stderr + "\nCOMMAND_TIMEOUT")[-MAX_OUTPUT_CHARS:],
                "cwd": str(working.relative_to(root)), "timed_out": True}
