import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createMegaCmdProvider } from "../src/mega-cmd.mjs";

test("MEGA adapter uses only fixed MEGAcmd binaries and never shell", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sumaf-mega-"));
  await writeFile(path.join(root, "demo.zip"), "zip");
  const calls = [];
  const execFileImpl = (command, args, options, callback) => {
    calls.push({ command, args, options });
    callback(null, command === "mega-whoami" ? "account@example.test" : "ok", "");
  };
  const mega = createMegaCmdProvider({ workspaceRoot: root, execFileImpl });
  assert.equal((await mega.status()).connected, true);
  await mega.list();
  await mega.ensureFolder("/SUMAF-AI/Projects");
  await mega.upload("demo.zip", "/SUMAF-AI/Projects");
  await mega.download("/SUMAF-AI/Projects/demo.zip", ".");
  assert.deepEqual(calls.map(c => c.command), ["mega-whoami","mega-ls","mega-mkdir","mega-put","mega-get"]);
  assert.ok(calls.every(c => c.options.shell === false));
  assert.ok(calls.every(c => !c.args.some(a => String(a).includes("password"))));
  await rm(root, { recursive: true, force: true });
});

test("MEGA adapter blocks remote path traversal and paths outside SUMAF root", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sumaf-mega-"));
  const mega = createMegaCmdProvider({ workspaceRoot: root, execFileImpl: (_c,_a,_o,cb)=>cb(null,"","") });
  await assert.rejects(() => mega.list("/"));
  await assert.rejects(() => mega.ensureFolder("/SUMAF-AI/../private"));
  await assert.rejects(() => mega.list("/SUMAF-AI\nmega-rm -r /"));
  await rm(root, { recursive: true, force: true });
});

test("MEGA adapter blocks local path traversal", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sumaf-mega-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "sumaf-outside-"));
  await writeFile(path.join(outside, "secret.txt"), "not for upload");
  const mega = createMegaCmdProvider({ workspaceRoot: root, execFileImpl: (_c,_a,_o,cb)=>cb(null,"","") });
  await assert.rejects(() => mega.upload(path.join(outside, "secret.txt")));
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});
