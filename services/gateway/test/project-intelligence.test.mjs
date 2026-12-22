import test from "node:test";
import assert from "node:assert/strict";
import { createGitHubReadProvider } from "../src/github-read-provider.mjs";
import { buildProjectIntelligence } from "../src/project-intelligence.mjs";

function response(value, status=200) {
  return { ok: status>=200 && status<300, status, json: async()=>value, text: async()=>value };
}

test("GitHub provider reads repository tree and bounded source files", async () => {
  const calls=[];
  const fetchImpl=async (url) => {
    calls.push(String(url));
    if(String(url).includes("/repos/acme/demo")) return response({private:false,full_name:"acme/demo",default_branch:"main"});
    if(String(url).includes("/git/trees/")) return response({truncated:false,tree:[
      {type:"blob",path:"package.json",size:80},
      {type:"blob",path:"src/main.ts",size:20},
      {type:"blob",path:".env",size:30},
      {type:"blob",path:"node_modules/pkg/index.js",size:20}
    ]});
    if(String(url).includes("raw.githubusercontent.com") && String(url).includes("package.json")) return response('{"name":"demo","dependencies":{"hono":"^4"}}');
    if(String(url).includes("raw.githubusercontent.com")) return response("export const main = true;");
    throw new Error("unexpected request");
  };
  const result=await createGitHubReadProvider({fetchImpl}).inspectRepository({owner:"acme",repo:"demo"});
  assert.equal(result.repository.fullName,"acme/demo");
  assert.deepEqual(result.files.map(x=>x.path),["package.json","src/main.ts"]);
  assert.equal(calls.some(x=>x.includes(".env")),false);
});

test("GitHub provider rejects private repositories without a scoped installation adapter", async () => {
  const provider=createGitHubReadProvider({fetchImpl:async()=>response({private:true,default_branch:"main",full_name:"acme/private"})});
  await assert.rejects(()=>provider.inspectRepository({owner:"acme",repo:"private"}),/PRIVATE_REPOSITORY_UNSUPPORTED/);
});

test("GitHub provider rejects path-like owner and repository values", async () => {
  const provider=createGitHubReadProvider({fetchImpl:async()=>{throw new Error("must not fetch");}});
  await assert.rejects(()=>provider.inspectRepository({owner:"../acme",repo:"demo"}),/INVALID_GITHUB_OWNER/);
});

test("project intelligence extracts manifests, extensions and entry points", () => {
  const intelligence=buildProjectIntelligence({
    repository:{fullName:"acme/demo",branch:"main"},
    tree:[{path:"package.json"},{path:"src/main.ts"},{path:"README.md"}],
    files:[
      {path:"package.json",content:'{"packageManager":"pnpm@9","dependencies":{"hono":"^4"},"devDependencies":{"vite":"^7"}}'},
      {path:"src/main.ts",content:"export const main = true;"},
      {path:"README.md",content:"# Demo"}
    ],
    limits:{filesIncluded:3,bytesIncluded:100}
  });
  assert.equal(intelligence.summary.fileCount,3);
  assert.deepEqual(intelligence.summary.entryPoints,["src/main.ts"]);
  assert.deepEqual(intelligence.dependencies.javascript.runtimeDependencies,["hono"]);
  assert.equal(intelligence.readmeExcerpt,"# Demo");
});
