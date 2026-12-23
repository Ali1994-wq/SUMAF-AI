const MAX_FILES = 30;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
const PROJECT_TYPES = new Set(["web_app", "large_web_app", "game_2d", "game_3d", "godot_2d", "flutter_app"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BLOCKED_SEGMENTS = new Set([".git", ".ssh", ".aws", ".config", ".secrets", ".credentials", "secrets", "credentials", "node_modules"]);
const SECRET_EXTENSIONS = /\.(?:pem|key|p12|pfx|jks|keystore|mobileprovision)$/i;

const LANGUAGE_BY_EXTENSION = Object.freeze({
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  ts: "typescript", tsx: "typescript", html: "html", htm: "html",
  css: "css", scss: "scss", sass: "sass", less: "less",
  json: "json", md: "markdown", mdx: "markdown", txt: "plaintext",
  py: "python", sql: "sql", sh: "shell", bash: "shell",
  yml: "yaml", yaml: "yaml", xml: "xml", svg: "xml",
  java: "java", kt: "kotlin", dart: "dart", go: "go", rs: "rust",
  c: "c", h: "c", cpp: "cpp", hpp: "cpp", cs: "csharp",
  php: "php", rb: "ruby", swift: "swift", gradle: "groovy",
  toml: "toml", ini: "ini", env: "dotenv"
});

const encoder = new TextEncoder();

export function isProjectType(value) {
  return typeof value === "string" && PROJECT_TYPES.has(value);
}

export function validateProjectName(value) {
  if (typeof value !== "string") throw new Error("PROJECT_NAME_REQUIRED");
  const name = value.trim();
  if (name.length < 2 || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error("PROJECT_NAME_INVALID");
  }
  return name;
}

export function inferProjectFileLanguage(path, requestedLanguage) {
  if (typeof requestedLanguage === "string" && requestedLanguage.trim()) {
    const language = requestedLanguage.trim().slice(0, 40);
    if (!/^[a-z0-9_+-]+$/i.test(language)) throw new Error("PROJECT_FILE_LANGUAGE_INVALID");
    return language;
  }
  const leaf = path.split("/").pop() || "";
  const extension = leaf.includes(".") ? leaf.split(".").pop().toLowerCase() : "";
  return LANGUAGE_BY_EXTENSION[extension] || "plaintext";
}

function validateProjectFilePath(path) {
  if (typeof path !== "string" || path.length < 1 || path.length > 240 ||
      path !== path.trim() || path.startsWith("/") || path.includes("\\") ||
      /[\u0000-\u001f\u007f]/.test(path) || SECRET_EXTENSIONS.test(path) ||
      [".npmrc", ".pypirc", ".netrc"].includes(path.split("/").pop().toLowerCase())) {
    throw new Error("PROJECT_FILE_PATH_REJECTED");
  }
  const segments = path.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === ".." ||
      BLOCKED_SEGMENTS.has(segment.toLowerCase()) ||
      segment.toLowerCase() === ".env" || segment.toLowerCase().startsWith(".env."))) {
    throw new Error("PROJECT_FILE_PATH_REJECTED");
  }
  if (/^(?:id_rsa|id_ed25519|credentials(?:\.|$)|secrets?(?:\.|$))/i.test(segments.at(-1))) {
    throw new Error("PROJECT_FILE_PATH_REJECTED");
  }
  return path;
}

export function validateProjectFileBatch(projectId, files) {
  if (typeof projectId !== "string" || !UUID_RE.test(projectId)) throw new Error("INVALID_PROJECT_ID");
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES) {
    throw new Error("PROJECT_FILE_BATCH_INVALID");
  }
  const seen = new Set();
  let totalBytes = 0;
  return files.map((file) => {
    if (!file || typeof file !== "object" || Array.isArray(file) ||
        Object.keys(file).some((key) => !["path", "content", "language"].includes(key))) {
      throw new Error("PROJECT_FILE_ENTRY_INVALID");
    }
    const path = validateProjectFilePath(file.path);
    if (seen.has(path)) throw new Error("PROJECT_FILE_PATH_DUPLICATE");
    seen.add(path);
    if (typeof file.content !== "string") throw new Error("PROJECT_FILE_CONTENT_INVALID");
    const bytes = encoder.encode(file.content).length;
    if (bytes > MAX_FILE_BYTES) throw new Error("PROJECT_FILE_TOO_LARGE");
    totalBytes += bytes;
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error("PROJECT_FILE_BATCH_TOO_LARGE");
    return Object.freeze({
      path,
      content: file.content,
      language: inferProjectFileLanguage(path, file.language),
      contentBytes: bytes
    });
  });
}

export const PROJECT_FILE_LIMITS = Object.freeze({
  maxFiles: MAX_FILES,
  maxFileBytes: MAX_FILE_BYTES,
  maxTotalBytes: MAX_TOTAL_BYTES
});
