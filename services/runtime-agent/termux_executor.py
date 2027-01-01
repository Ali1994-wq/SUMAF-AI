"""Project-scoped Termux executor. This is a local runtime adapter, not a hostile-code sandbox."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import threading
import queue
from pathlib import Path
from typing import Any

MAX_FILE_BYTES = 1_000_000
MAX_OUTPUT_CHARS = 24_000
MAX_TIMEOUT_SECONDS = 600
BLOCKED_PARTS = {".git", ".ssh", ".aws", ".config", ".secrets", "secrets", "credentials", "node_modules"}
BLOCKED_NAMES = {".env", ".env.local", ".env.production", ".npmrc", ".pypirc", ".netrc"}
SECRET_SUFFIXES = {".pem", ".key", ".p12", ".pfx", ".jks", ".keystore"}
EXECUTABLES = {"bash", "sh", "node", "npm", "npx", "pnpm", "yarn", "python", "python3", "pip", "pip3", "git", "pytest", "ruff", "tsc", "vite", "turbo"}
GIT_READ = {"status", "diff", "log", "show", "branch", "rev-parse", "remote", "tag"}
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


def run_project_command(project_root: str, argv: list[str], *, cwd: str = ".",
                        timeout_seconds: int = 120, approval_granted: bool = False,
                        on_output=None) -> dict[str, Any]:
    root = Path(project_root).resolve(strict=True)
    if not root.is_dir() or not isinstance(argv, list) or not argv or len(argv) > 80:
        raise ExecutorError("INVALID_COMMAND_REQUEST")
    if any(not isinstance(arg, str) or "\x00" in arg or len(arg) > 4000 for arg in argv):
        raise ExecutorError("INVALID_COMMAND_ARGUMENT")
    executable = Path(argv[0]).name
    if argv[0] != executable or executable not in EXECUTABLES:
        raise ExecutorError("EXECUTABLE_NOT_ALLOWLISTED")
    # Approved shell commands intentionally run with the Termux app user's full permissions.
    # This is not a sandbox and can access files outside the project workspace.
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
    if executable == "git":
        if len(argv) < 2:
            raise ExecutorError("GIT_SUBCOMMAND_REQUIRED")
        subcommand = argv[1]
        if subcommand not in GIT_READ | GIT_WRITE | GIT_NETWORK:
            raise ExecutorError("GIT_SUBCOMMAND_NOT_ALLOWED")
        if subcommand in GIT_WRITE | GIT_NETWORK and not approval_granted:
            raise ExecutorError("APPROVAL_REQUIRED")
    elif executable in {"npm", "npx", "pnpm", "yarn", "pip", "pip3"}:
        # Package-manager actions can run lifecycle scripts and access the network.
        if not approval_granted:
            raise ExecutorError("APPROVAL_REQUIRED")
    elif executable in {"node", "python", "python3", "pytest", "ruff", "tsc", "vite", "turbo", "bash", "sh"}:
        if not approval_granted:
            raise ExecutorError("APPROVAL_REQUIRED")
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
    safe_env.update({"HOME": os.path.expanduser("~"), "TMPDIR": str(project_tmp),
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