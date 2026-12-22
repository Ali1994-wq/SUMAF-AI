const DEPENDENCY_FILES = new Set(["package.json","pyproject.toml","requirements.txt","Cargo.toml","go.mod","Gemfile"]);
const ENTRY_NAMES = new Set(["main.ts","main.tsx","main.js","main.jsx","index.ts","index.tsx","index.js","index.jsx","app.py","main.py","main.go","main.rs","server.mjs","server.js"]);

export function buildProjectIntelligence(snapshot) {
  if (!snapshot?.repository || !Array.isArray(snapshot.tree) || !Array.isArray(snapshot.files)) {
    throw new Error("INVALID_REPOSITORY_SNAPSHOT");
  }
  const paths = snapshot.tree.map((item) => item.path);
  const extensions = {};
  for (const path of paths) {
    const match = /\.([A-Za-z0-9]+)$/.exec(path);
    if (match) extensions[match[1].toLowerCase()] = (extensions[match[1].toLowerCase()] || 0) + 1;
  }
  const dependencies = {};
  for (const file of snapshot.files) {
    const base = file.path.split("/").at(-1);
    if (!DEPENDENCY_FILES.has(base)) continue;
    try {
      if (base === "package.json") {
        const pkg = JSON.parse(file.content);
        dependencies.javascript = {
          packageManager: pkg.packageManager || null,
          runtimeDependencies: Object.keys(pkg.dependencies || {}),
          developmentDependencies: Object.keys(pkg.devDependencies || {})
        };
      } else if (base === "requirements.txt") {
        dependencies.python = file.content.split(/\r?\n/).map((line) => line.trim())
          .filter((line) => line && !line.startsWith("#")).slice(0, 100);
      } else if (base === "pyproject.toml") {
        dependencies.python = { manifest: "pyproject.toml", detected: true };
      } else if (base === "Cargo.toml") dependencies.rust = { manifest: base, detected: true };
      else if (base === "go.mod") dependencies.go = { manifest: base, detected: true };
    } catch { dependencies[base] = { parseError: true }; }
  }
  const entryPoints = paths.filter((path) => ENTRY_NAMES.has(path.split("/").at(-1)) ||
    /^(app|pages)\/(page|layout)\.(tsx|ts|jsx|js)$/.test(path)).slice(0, 100);
  const readme = snapshot.files.find((file) => /^README(?:\.md)?$/i.test(file.path.split("/").at(-1)));
  return {
    repository: snapshot.repository,
    summary: {
      fileCount: paths.length,
      extensionCounts: extensions,
      entryPoints,
      manifests: paths.filter((path) => DEPENDENCY_FILES.has(path.split("/").at(-1))),
      hasReadme: Boolean(readme)
    },
    dependencies,
    readmeExcerpt: readme?.content.slice(0, 8000) || null,
    contextFiles: snapshot.files.map(({ path, content }) => ({ path, content })),
    limits: snapshot.limits
  };
}
