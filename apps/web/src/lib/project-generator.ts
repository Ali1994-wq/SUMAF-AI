export type GeneratedProjectFile = { path: string; content: string; language: string };

const ALLOWED_EXTENSIONS = new Set([
  "ts","tsx","js","jsx","json","py","md","css","html","sql","yml","yaml",
  "rs","go","toml","xml","svg","gd","tscn","godot","dart","java","kt","gradle",
  "kts","properties","txt"
]);

function languageFor(path: string) {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  return ({
    ts:"typescript",tsx:"typescript",js:"javascript",jsx:"javascript",json:"json",
    py:"python",md:"markdown",css:"css",html:"html",sql:"sql",yml:"yaml",
    yaml:"yaml",sh:"shell",rs:"rust",go:"go",toml:"toml",gd:"gdscript",
    tscn:"ini",godot:"ini",dart:"dart",java:"java",kt:"kotlin",gradle:"groovy",
    kts:"kotlin",properties:"ini",xml:"xml",svg:"xml",txt:"plaintext"
  } as Record<string,string>)[ext] || "plaintext";
}

export function parseGeneratedProjectFiles(reply: string): GeneratedProjectFile[] {
  if (typeof reply !== "string" || !reply.trim()) throw new Error("EMPTY_PROJECT_GENERATION");
  const raw = reply.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("PROJECT_GENERATION_INVALID_JSON");
  let bundle: any;
  try { bundle = JSON.parse(raw.slice(start, end + 1)); }
  catch { throw new Error("PROJECT_GENERATION_INVALID_JSON"); }
  if (!Array.isArray(bundle?.files) || bundle.files.length < 1 || bundle.files.length > 12) {
    throw new Error("PROJECT_GENERATION_FILE_LIMIT");
  }
  const seen = new Set<string>();
  let total = 0;
  return bundle.files.map((file: any) => {
    const rawPath = typeof file?.path === "string" ? file.path.trim().replace(/\\/g, "/") : "";
    // Models commonly prefix relative paths with ./; normalize that harmless prefix before validation.
    const path = rawPath.replace(/^(?:\.\/)+/, "");
    const ext = path.split(".").pop()?.toLowerCase() || "";
    const content = typeof file?.content === "string" ? file.content : "";
    if (!path || path.startsWith("/") || path.length > 180 ||
        path.split("/").some((part: string) => !part || part === "." || part === "..") ||
        !ALLOWED_EXTENSIONS.has(ext) || /^\.env/i.test(path) ||
        /secret|credential|\.pem$|\.key$|\.p12$|\.pfx$/i.test(path) || seen.has(path)) {
      throw new Error("PROJECT_GENERATION_UNSAFE_PATH");
    }
    if (content.length > 16000 || content.includes("\u0000")) throw new Error("PROJECT_GENERATION_FILE_TOO_LARGE");
    if (/(?:sk-or-v1-[A-Za-z0-9-]{20,}|sk-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/i.test(content)) throw new Error("PROJECT_GENERATION_SECRET_DETECTED");
    total += new TextEncoder().encode(content).length;
    if (total > 80000) throw new Error("PROJECT_GENERATION_BUNDLE_TOO_LARGE");
    seen.add(path);
    return { path, content, language: languageFor(path) };
  });
}


export type GeneratedProjectChanges = { files: GeneratedProjectFile[]; deletedFiles: string[]; summary: string };

export function parseGeneratedProjectChanges(reply: string): GeneratedProjectChanges {
  if (typeof reply !== "string" || !reply.trim()) throw new Error("EMPTY_PROJECT_EDIT");
  const raw = reply.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "");
  const start = raw.indexOf("{"); const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("PROJECT_EDIT_INVALID_JSON");
  let bundle: any; try { bundle = JSON.parse(raw.slice(start, end + 1)); } catch { throw new Error("PROJECT_EDIT_INVALID_JSON"); }
  if (!Array.isArray(bundle.files) || !Array.isArray(bundle.deleted_files) || bundle.files.length > 12 || bundle.deleted_files.length > 12) throw new Error("PROJECT_EDIT_INVALID_SHAPE");
  const files: GeneratedProjectFile[] = []; const seen = new Set<string>(); let total = 0;
  for (const file of bundle.files) {
    const rawPath = typeof file?.path === "string" ? file.path.trim().replace(/\\/g, "/") : "";
    const path = rawPath.replace(/^(?:\.\/)+/, ""); const ext = path.split(".").pop()?.toLowerCase() || "";
    const content = typeof file?.content === "string" ? file.content : "";
    if (!path || path.startsWith("/") || path.length > 180 || path.split("/").some((part:string)=>!part||part==="."||part==="..") || !ALLOWED_EXTENSIONS.has(ext) || /^\.env/i.test(path) || /secret|credential|\.pem$|\.key$|\.p12$|\.pfx$/i.test(path) || seen.has(path)) throw new Error("PROJECT_EDIT_UNSAFE_PATH");
    if (content.length > 16000 || content.includes("\u0000") || /(?:sk-or-v1-[A-Za-z0-9-]{20,}|sk-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/i.test(content)) throw new Error("PROJECT_EDIT_UNSAFE_CONTENT");
    total += new TextEncoder().encode(content).length; if (total > 80000) throw new Error("PROJECT_EDIT_BUNDLE_TOO_LARGE");
    seen.add(path); files.push({path,content,language:languageFor(path)});
  }
  const deletedFiles = bundle.deleted_files.map((value:any)=>typeof value==="string"?value.trim().replace(/\\/g,"/").replace(/^(?:\.\/)+/,""):"");
  if (deletedFiles.some((path:string)=>!path || path.startsWith("/") || path.length>180 || path.split("/").some((part:string)=>!part||part==="."||part==="..") || /^\.env/i.test(path) || /secret|credential|\.pem$|\.key$|\.p12$|\.pfx$/i.test(path)) || new Set(deletedFiles).size!==deletedFiles.length) throw new Error("PROJECT_EDIT_UNSAFE_DELETE_PATH");
  if (!files.length && !deletedFiles.length) return {files,deletedFiles,summary:typeof bundle.summary==="string"?bundle.summary:""};
  return {files,deletedFiles,summary:typeof bundle.summary==="string"?bundle.summary:"تم تطبيق التعديلات."};
}
