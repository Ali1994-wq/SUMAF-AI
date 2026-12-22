import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";

const REMOTE_ROOT = "/SUMAF-AI";
const COMMANDS = new Set(["mega-whoami", "mega-ls", "mega-mkdir", "mega-put", "mega-get"]);

function validateRemote(remotePath) {
  if (typeof remotePath !== "string" || (!remotePath.startsWith(REMOTE_ROOT + "/") && remotePath !== REMOTE_ROOT)) {
    throw new Error("MEGA_PATH_OUTSIDE_SUMAF_ROOT");
  }
  if (remotePath.length > 1024 || /[\u0000-\u001f\u007f]/.test(remotePath) ||
      remotePath.split("/").some(part => part === "." || part === "..")) {
    throw new Error("INVALID_MEGA_REMOTE_PATH");
  }
  return remotePath;
}

function run(execFileImpl, command, args, timeout) {
  if (!COMMANDS.has(command)) throw new Error("MEGA_COMMAND_NOT_ALLOWED");
  return new Promise((resolve, reject) => {
    execFileImpl(command, args, {
      shell: false,
      windowsHide: true,
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      encoding: "utf8"
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || error.message || "MEGA command failed").slice(0, 1000);
        reject(new Error("MEGA_COMMAND_FAILED: " + detail));
      } else {
        resolve(String(stdout || "").trim());
      }
    });
  });
}

async function safeLocalPath(workspaceRoot, candidate, mustExist = true) {
  if (typeof candidate !== "string" || candidate.length > 2048 || /[\u0000-\u001f\u007f]/.test(candidate)) {
    throw new Error("INVALID_LOCAL_PATH");
  }
  const root = await realpath(workspaceRoot);
  const resolved = path.resolve(root, candidate);
  const actual = mustExist ? await realpath(resolved) : resolved;
  const relative = path.relative(root, actual);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    if (!relative) return actual;
    throw new Error("LOCAL_PATH_OUTSIDE_WORKSPACE");
  }
  return actual;
}

export function createMegaCmdProvider({ workspaceRoot, execFileImpl = execFile } = {}) {
  if (!workspaceRoot) throw new Error("MEGA_WORKSPACE_ROOT_REQUIRED");
  return {
    async status() {
      const account = await run(execFileImpl, "mega-whoami", [], 15000);
      return { connected: Boolean(account), accountLabel: account.slice(0, 254), remoteRoot: REMOTE_ROOT };
    },
    async list(remotePath = REMOTE_ROOT) {
      validateRemote(remotePath);
      return run(execFileImpl, "mega-ls", ["-l", remotePath], 30000);
    },
    async ensureFolder(remotePath) {
      validateRemote(remotePath);
      await run(execFileImpl, "mega-mkdir", ["-p", remotePath], 60000);
      return { path: remotePath, created: true };
    },
    async upload(localPath, remoteDirectory = REMOTE_ROOT) {
      validateRemote(remoteDirectory);
      const local = await safeLocalPath(workspaceRoot, localPath, true);
      const info = await stat(local);
      if (!info.isFile()) throw new Error("MEGA_UPLOAD_REQUIRES_FILE");
      const result = await run(execFileImpl, "mega-put", [local, remoteDirectory + "/"], 15 * 60 * 1000);
      return { remotePath: remoteDirectory + "/" + path.basename(local), output: result };
    },
    async download(remotePath, localDirectory = ".") {
      validateRemote(remotePath);
      const local = await safeLocalPath(workspaceRoot, localDirectory, true);
      const info = await stat(local);
      if (!info.isDirectory()) throw new Error("MEGA_DOWNLOAD_REQUIRES_DIRECTORY");
      const result = await run(execFileImpl, "mega-get", [remotePath, local], 15 * 60 * 1000);
      return { localDirectory: local, output: result };
    }
  };
}
