import test from "node:test";
import assert from "node:assert/strict";
import { classifyRequestIntent, chunkProjectFile, toolPermissionDecision, runAgentLoop } from "../../../packages/agent-core/src/agent-runtime.mjs";

const qualityCases = [
  ["اشرح لي الفرق بين الذاكرة والتخزين", "conversation"],
  ["ابحث عن آخر تحديثات PostgreSQL", "database"],
  ["أنشئ موقعاً لإدارة المخزون", "project"],
  ["عدّل ملف App.tsx وأضف دالة تحقق", "code"],
  ["احذف الجزء القديم من الكود", "code"],
  ["أدرج دالة بعد تعريف المستخدم", "code"],
  ["اكتب SQL لإنشاء جدول الموردين", "database"],
  ["أصلح خطأ البناء ثم أعد الاختبار", "code"],
  ["انشر النسخة على Vercel", "deployment"],
  ["قارن بين حلول البحث المفتوح", "research"],
  ["Fix the failing unit test and refactor the parser", "code"],
  ["Deploy the app to production", "deployment"],
  ["Create a project website with authentication", "project"],
  ["Research the latest MCP protocol changes", "research"]
];

test("repeatable Arabic and English AI intent quality suite", () => {
  const results = qualityCases.map(([prompt, expected]) => ({ prompt, expected, actual: classifyRequestIntent(prompt) }));
  const passed = results.filter(item => item.actual === item.expected);
  assert.equal(passed.length, results.length, JSON.stringify(results.filter(item => item.actual !== item.expected)));
  assert.equal(Math.round((passed.length / results.length) * 100), 100);
});

test("project file chunking covers the source with deterministic overlap", () => {
  const source = "0123456789".repeat(800);
  const chunks = chunkProjectFile("src/large.ts", source, 1000, 100);
  assert.ok(chunks.length > 1);
  assert.equal(chunks[0].start_offset, 0);
  assert.equal(chunks[1].start_offset, 900);
  assert.equal(chunks.at(-1).end_offset, source.length);
  assert.ok(chunks.every(chunk => chunk.path === "src/large.ts" && chunk.content.length <= 1000));
});

test("MCP permissions default deny and require approval for write tools", () => {
  assert.deepEqual(toolPermissionDecision(null), { allowed: false, reason: "TOOL_NOT_GRANTED" });
  assert.equal(toolPermissionDecision({ enabled: true, access_mode: "read" }, "read").allowed, true);
  assert.equal(toolPermissionDecision({ enabled: true, access_mode: "read" }, "write").reason, "WRITE_SCOPE_REQUIRED");
  assert.equal(toolPermissionDecision({ enabled: true, access_mode: "write" }, "write").reason, "WRITE_REQUIRES_APPROVAL");
});

test("agent executes multiple tool rounds, reattaches tools, and finalizes", async () => {
  const seen = [];
  const executed = [];
  const payloads = [
    { choices: [{ message: { role: "assistant", tool_calls: [{ id: "1", function: { name: "web_search", arguments: '{"query":"SUMAF"}' } }] } }] },
    { choices: [{ message: { role: "assistant", tool_calls: [{ id: "2", function: { name: "search_project_context", arguments: '{"query":"auth"}' } }] } }] },
    { choices: [{ message: { role: "assistant", content: "تم التحقق من المصدرين." } }] }
  ];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ابحث ثم راجع ملفات المشروع" }],
    tools: [{ type: "function", function: { name: "web_search" } }],
    invoke: async (messages, includeTools) => { seen.push({ count: messages.length, includeTools }); return { ok: true, payload: payloads.shift() }; },
    executeTool: async (name, args) => { executed.push([name, args]); return { status: "succeeded", result: { ok: true, name }, readOnly: true }; }
  });
  assert.equal(executed.length, 2);
  assert.equal(result.rounds, 3);
  assert.equal(result.toolCallCount, 2);
  assert.equal(result.payload.choices[0].message.content, "تم التحقق من المصدرين.");
  assert.deepEqual(seen.map(item => item.includeTools), [true, true, true]);
});

test("agent retries failed read-only tools once but never retries write tools", async () => {
  let readCalls = 0, writeCalls = 0;
  const payloads = [
    { choices: [{ message: { role: "assistant", tool_calls: [{ id: "r", function: { name: "web_search", arguments: "{}" } }, { id: "w", function: { name: "queue_task", arguments: "{}" } }] } }] },
    { choices: [{ message: { role: "assistant", content: "انتهى." } }] }
  ];
  const result = await runAgentLoop({
    messages: [], tools: [],
    invoke: async () => ({ ok: true, payload: payloads.shift() }),
    executeTool: async name => {
      if (name === "web_search") { readCalls++; return { status: "failed", result: { ok: false }, readOnly: true, retryable: readCalls === 1 }; }
      writeCalls++; return { status: "failed", result: { ok: false }, readOnly: false, retryable: true };
    }
  });
  assert.equal(readCalls, 2);
  assert.equal(writeCalls, 1);
  assert.equal(result.toolAudit[0].attempts, 2);
  assert.equal(result.toolAudit[1].attempts, 1);
});

test("agent caps tool work and performs a no-tools final response", async () => {
  let call = 0;
  const result = await runAgentLoop({
    messages: [], tools: [], maxRounds: 1, maxToolCalls: 1,
    invoke: async (_messages, withTools) => {
      call++;
      return { ok: true, payload: withTools
        ? { choices: [{ message: { role: "assistant", tool_calls: [
          { id: "1", function: { name: "web_search", arguments: "{}" } },
          { id: "2", function: { name: "map_lookup", arguments: "{}" } }
        ] } }] }
        : { choices: [{ message: { role: "assistant", content: "بلغ حد التنفيذ." } }] } };
    },
    executeTool: async () => ({ status: "succeeded", result: { ok: true }, readOnly: true })
  });
  assert.equal(call, 2);
  assert.equal(result.limitReached, true);
  assert.equal(result.toolCallCount, 1);
  assert.equal(result.payload.choices[0].message.content, "بلغ حد التنفيذ.");
});
