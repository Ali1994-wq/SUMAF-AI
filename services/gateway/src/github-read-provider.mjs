const API = "https://api.github.com";
const MAX_TREE_ENTRIES = 5000;
const MAX_FILE_BYTES = 20_000;
const MAX_TOTAL_BYTES = 100_000;
const MAX_FILES = 20;
const SKIP_DIRS = new Set([".git","node_modules","dist","build","coverage",".next","vendor"]);
const PRIORITY = [
  "package.json","pnpm-workspace.yaml","turbo.json","tsconfig.json","README.md",
  "pyproject.toml","requirements.txt","Cargo.toml","go.mod","Dockerfile",
  "vite.config.ts","next.config.js","next.config.ts","src/main.tsx","src/main.jsx",
  "src/index.ts","src/index.js","app/page.tsx","app/layout.tsx"
];

function assertRepoPart(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_.-]{1,100}$/.test(value) || value === "." || value === "..") {
    throw new Error("INVALID_GITHUB_" + label.toUpperCase());
  }
  return value;
}

function safePath(path) {
  return typeof path === "string" && path.length <= 512 &&
    !path.startsWith("/") && !path.includes("\\") &&
    path.split("/").every((part) => part && part !== "." && part !== "..");
}

function skipPath(path) {
  return path.split("/").some((part) => SKIP_DIRS.has(part)) ||
    /(^|\/)(\.env($|\.)|.*\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|wasm|lock)$)/i.test(path) ||
    /(^|\/)(secrets?|credentials?)(\/|$)/i.test(path);
}

function rankPath(path) {
  const base = path.split("/").at(-1);
  const exact = PRIORITY.indexOf(path);
  if (exact >= 0) return exact;
  const baseRank = PRIORITY.indexOf(base);
  if (baseRank >= 0) return baseRank + 20;
  if (/^(src|app|pages|lib|packages)\//.test(path) && /\.(ts|tsx|js|jsx|py|go|rs|sql)$/.test(path)) return 100;
  if (/^(README|CONTRIBUTING|ARCHITECTURE)/i.test(base)) return 80;
  return 200;
}

export function createGitHubReadProvider({ fetchImpl = fetch, token = null } = {}) {
  async function request(path) {
    const headers = {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "SUMAF-AI-Project-Intelligence"
    };
    if (token) headers.authorization = "Bearer " + token;
    const response = await fetchImpl(API + path, { headers, signal: AbortSignal.timeout(20_000) });
    if (response.status === 404) throw new Error("GITHUB_REPOSITORY_NOT_FOUND");
    if (response.status === 403 || response.status === 429) throw new Error("GITHUB_RATE_LIMITED_OR_FORBIDDEN");
    if (!response.ok) throw new Error("GITHUB_PROVIDER_ERROR:" + response.status);
    return response.json();
  }

  return {
    async inspectRepository({ owner, repo, branch }) {
      owner = assertRepoPart(owner, "owner");
      repo = assertRepoPart(repo, "repo");
      const metadata = await request("/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo));
      if (metadata.private) throw new Error("PRIVATE_REPOSITORY_UNSUPPORTED");
      const selectedBranch = branch || metadata.default_branch;
      if (selectedBranch !== metadata.default_branch && !/^[A-Za-z0-9_./-]{1,200}$/.test(selectedBranch)) {
        throw new Error("INVALID_GITHUB_BRANCH");
      }
      const tree = await request("/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) +
        "/git/trees/" + encodeURIComponent(selectedBranch) + "?recursive=1");
      if (tree.truncated || !Array.isArray(tree.tree) || tree.tree.length > MAX_TREE_ENTRIES) {
        throw new Error("GITHUB_TREE_TOO_LARGE");
      }
      const files = tree.tree.filter((item) => item.type === "blob" && safePath(item.path) && !skipPath(item.path))
        .sort((a,b) => rankPath(a.path)-rankPath(b.path) || a.path.localeCompare(b.path));
      const selected = [];
      let totalBytes = 0;
      for (const item of files) {
        if (selected.length >= MAX_FILES || totalBytes >= MAX_TOTAL_BYTES) break;
        if (typeof item.size === "number" && item.size > MAX_FILE_BYTES) continue;
        const raw = await fetchImpl("https://raw.githubusercontent.com/" +
          encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/" +
          selectedBranch.split("/").map(encodeURIComponent).join("/") + "/" +
          item.path.split("/").map(encodeURIComponent).join("/"), {
            headers: token ? { authorization: "Bearer " + token } : {},
            signal: AbortSignal.timeout(15_000)
          });
        if (!raw.ok) continue;
        const content = await raw.text();
        const bytes = Buffer.byteLength(content, "utf8");
        if (bytes > MAX_FILE_BYTES || totalBytes + bytes > MAX_TOTAL_BYTES) continue;
        if (content.includes("\u0000")) continue;
        selected.push({ path: item.path, content, size: bytes });
        totalBytes += bytes;
      }
      return {
        repository: { owner, name: repo, fullName: metadata.full_name, defaultBranch: metadata.default_branch, branch: selectedBranch, private: false },
        tree: files.map((item) => ({ path: item.path, size: item.size || 0 })),
        files: selected,
        limits: { treeEntries: tree.tree.length, filesIncluded: selected.length, bytesIncluded: totalBytes, maxFiles: MAX_FILES, maxBytes: MAX_TOTAL_BYTES }
      };
    }
  };
}
