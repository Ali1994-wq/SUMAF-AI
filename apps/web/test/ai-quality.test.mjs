import test from "node:test";
import assert from "node:assert/strict";
import { classifyRequestIntent, agentTypeForIntent, extractAssistantText, chunkProjectFile, toolPermissionDecision, runAgentLoop } from "../../../packages/agent-core/src/agent-runtime.mjs";
import { validateProjectFileBatch, validateProjectName, isProjectType } from "../../../supabase/functions/sumaf-ai-gateway/project-files.mjs";
import { classifyRequestIntent as classifyGatewayRequestIntent, agentTypeForIntent as gatewayAgentTypeForIntent } from "../../../supabase/functions/sumaf-ai-gateway/agent-runtime.mjs";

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
  ["Build a website for a logistics company", "project"],
  ["Build an inventory management app", "project"],
  ["Build and run the unit tests for this parser", "code"],
  ["Research the latest MCP protocol changes", "research"]
];

test("repeatable Arabic and English AI intent quality suite", () => {
  const results = qualityCases.map(([prompt, expected]) => ({ prompt, expected, actual: classifyRequestIntent(prompt) }));
  const passed = results.filter(item => item.actual === item.expected);
  assert.equal(passed.length, results.length, JSON.stringify(results.filter(item => item.actual !== item.expected)));
  assert.equal(Math.round((passed.length / results.length) * 100), 100);
});

test("deployed Edge Function intent classifier stays in parity with agent-core", () => {
  const cases = [
    ["Build a website for a logistics company", "project"],
    ["Build an inventory management app", "project"],
    ["Build and run the unit tests for this parser", "code"],
    ["Run the tests for the authentication module", "code"],
    ["Create a new mobile application", "project"]
  ];
  for (const [prompt, expected] of cases) {
    assert.equal(classifyRequestIntent(prompt), expected, `agent-core: ${prompt}`);
    assert.equal(classifyGatewayRequestIntent(prompt), expected, `gateway: ${prompt}`);
  }
});

test("request intents select the correct specialist agent in both runtimes", () => {
  const cases = [
    ["deployment", "devops_deployment"],
    ["database", "database_engineering"],
    ["code", "software_engineering"],
    ["project", "software_engineering"],
    ["research", "research_analysis"],
    ["conversation", null]
  ];
  for (const [intent, expected] of cases) {
    assert.equal(agentTypeForIntent(intent), expected);
    assert.equal(gatewayAgentTypeForIntent(intent), expected);
  }
});

test("health smoke test uses a locally defined OpenRouter endpoint", async () => {
  const gateway = (await import("node:fs")).readFileSync(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  assert.match(gateway, /const healthApiEndpoint="https:\/\/openrouter\.ai\/api\/v1\/chat\/completions"/);
  assert.match(gateway, /fetch\(healthApiEndpoint/);
});

test("gateway automatically selects specialists and refreshes orchestration health after success", async () => {
  const gateway = (await import("node:fs")).readFileSync(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  assert.match(gateway, /const specialistType=analysisOnlyRequest\?null:agentTypeForIntent\(requestIntent\)/);
  assert.match(gateway, /eq\("agent_type",specialistType\)/);
  assert.match(gateway, /agent_routing:agent\?\(agentId\?"explicit":"automatic"\):"general"/);
  assert.match(gateway, /eq\("service_key","agent_orchestration"\)/);
  assert.match(gateway, /eq\("service_key","local_agent"\)/);
  assert.match(gateway, /eq\("service_key","task_worker"\)/);
  assert.match(gateway, /deviceAge<=120000/);
  assert.match(gateway, /workerAge<=90000/);
  assert.match(gateway, /local_agent:deviceCheck\.error\?"unknown"/);
  assert.match(gateway, /version:50/);
  assert.match(gateway, /request_intent:requestIntent/);
  assert.match(gateway, /retrieval_mode:"postgres_full_text_search"/);
  assert.match(gateway, /semantic_embeddings:false/);
});

test("direct Studio project writes validate bounded safe files", () => {
  const projectId = "4c588d98-d5ea-4f0d-9eea-2bc9ed468fb5";
  const files = validateProjectFileBatch(projectId, [
    { path: "src/App.tsx", content: "export default function App() {}", },
    { path: "README.md", content: "# Afro" },
    { path: ".gitignore", content: "node_modules" }
  ]);
  assert.equal(files.length, 3);
  assert.equal(files[0].language, "typescript");
  assert.equal(files[1].language, "markdown");
  assert.equal(files[2].language, "plaintext");
  assert.equal(files[0].contentBytes, 32);
  assert.throws(() => validateProjectFileBatch(projectId, [{ path: "../secrets.txt", content: "x" }]), /PROJECT_FILE_PATH_REJECTED/);
  assert.throws(() => validateProjectFileBatch(projectId, [{ path: ".env", content: "SECRET=value" }]), /PROJECT_FILE_PATH_REJECTED/);
  assert.throws(() => validateProjectFileBatch(projectId, [{ path: "private.pem", content: "key" }]), /PROJECT_FILE_PATH_REJECTED/);
  assert.throws(() => validateProjectFileBatch(projectId, [{ path: "secrets/config.json", content: "key" }]), /PROJECT_FILE_PATH_REJECTED/);
  assert.throws(() => validateProjectFileBatch(projectId, [{ path: ".npmrc", content: "token=secret" }]), /PROJECT_FILE_PATH_REJECTED/);
  assert.throws(() => validateProjectFileBatch(projectId, [{ path: "src/App.tsx", content: "a" }, { path: "src/App.tsx", content: "b" }]), /PROJECT_FILE_PATH_DUPLICATE/);
  assert.throws(() => validateProjectFileBatch(projectId, [{ path: "large.txt", content: "x".repeat(1024 * 1024 + 1) }]), /PROJECT_FILE_TOO_LARGE/);
});

test("project creation validates names and supported project types", () => {
  assert.equal(validateProjectName("  Afro Messenger  "), "Afro Messenger");
  assert.throws(() => validateProjectName("x"), /PROJECT_NAME_INVALID/);
  assert.equal(isProjectType("web_app"), true);
  assert.equal(isProjectType("unknown"), false);
});

test("gateway exposes direct Studio project writes without approval tasks", async () => {
  const gateway = (await import("node:fs")).readFileSync(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  assert.match(gateway, /name:"create_project"/);
  assert.match(gateway, /name:"write_project_files"/);
  assert.match(gateway, /execution:"saved_to_studio"/);
  assert.match(gateway, /code_executed:false,build_executed:false/);
  assert.match(gateway, /PROJECT_FILE_INDEX_VERIFY_FAILED/);
  assert.match(gateway, /create_project","write_project_files","queue_task/);
  assert.match(gateway, /For ordinary Studio project creation and file generation or editing/);
  assert.ok(gateway.indexOf("agent?.system_prompt?") < gateway.indexOf("For ordinary Studio project creation and file generation or editing"));
});

test("newly generated projects always refresh and activate Studio state", async () => {
  const app = (await import("node:fs")).readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /setProjectId\(targetProjectId\);setFiles\(refreshed\);setSelectedPath\(files\[0\]\?\.path\|\|refreshed\[0\]\?\.path\|\|""\)/);
  assert.doesNotMatch(app, /if\(targetProjectId===projectId\)\{setFiles\(refreshed\)/);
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


test("gateway executes repeated tool rounds and retains tool schemas for every follow-up", async () => {
  const gateway = (await import("node:fs")).readFileSync(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  assert.match(gateway, /while\(Array\.isArray\(toolCalls\)&&toolCalls\.length&&round<5&&toolCallCount<16\)/);
  assert.match(gateway, /tools:requestTools,tool_choice:"auto"/);
  assert.match(gateway, /AGENT_TOOL_BUDGET_REACHED/);
  assert.match(gateway, /agent_rounds:round,tool_call_count:toolCallCount/);
  assert.match(gateway, /attempts<2&&retryableReadOnly\.has\(String\(fn\)\)/);
  assert.match(gateway, /attempt:attempts/);
});

test("project RAG indexes file content, imports and symbols and is searchable", async () => {
  const { readFileSync } = await import("node:fs");
  const migration = readFileSync(new URL("../../../supabase/migrations/20261223133000_sumaf_ai_project_rag_and_mcp_registry.sql", import.meta.url), "utf8");
  const gateway = readFileSync(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  assert.match(migration, /project_file_chunks/);
  assert.match(migration, /project_file_index/);
  assert.match(migration, /search_vector tsvector/);
  assert.match(migration, /project_files_index_after_write/);
  assert.match(migration, /on delete cascade/);
  assert.match(gateway, /search_project_context/);
  assert.match(gateway, /textSearch\("search_vector"/);
});

test("MCP connectors require a verified provider, explicit tool grants, and audit events", async () => {
  const { readFileSync } = await import("node:fs");
  const gateway = readFileSync(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../../../supabase/migrations/20261223133000_sumaf_ai_project_rag_and_mcp_registry.sql", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(gateway, /VERIFIED_PROVIDER_CONNECTION_REQUIRED/);
  assert.match(gateway, /MCP_TOOL_NOT_GRANTED/);
  assert.match(gateway, /readOnlyHint!==true/);
  assert.match(gateway, /MCP_TOOL_NOT_DECLARED_READ_ONLY/);
  assert.match(gateway, /mcp\.permission\.granted/);
  assert.match(gateway, /MCP_WRITE_REQUIRES_APPROVAL/);
  assert.match(migration, /mcp_tool_permissions/);
  assert.match(migration, /access_mode in \('read','write'\)/);
  assert.match(app, /تفعيل MCP/);
  assert.match(app, /منح قراءة/);
  assert.match(app, /منح كتابة \(بموافقة\)/);
});

test("studio writes and deletes are persisted then reloaded before success is reported", async () => {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const start = app.indexOf("async function applyStudioRequest");
  const end = app.indexOf("async function startVoiceRecording", start);
  const studio = app.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(studio, /project_files"\)\.update\(base\)/);
  assert.match(studio, /project_files"\)\.insert\(/);
  assert.match(studio, /project_files"\)\.delete\(\)/);
  assert.match(studio, /const refreshed=await loadProjectFiles/);
  assert.match(studio, /persisted\.content!==changed\.content/);
  assert.match(studio, /remainingDeleted\.length/);
  assert.doesNotMatch(studio, /queue_task|create_task_request/);
});


test("ordinary questions stay conversational and latest-message intent is independently classifiable", () => {
  assert.equal(classifyRequestIntent("اشرح لي كيف تعمل قواعد البيانات العلائقية"), "database");
  assert.equal(classifyRequestIntent("ما الفرق بين REST و GraphQL؟"), "conversation");
  assert.equal(classifyRequestIntent("كيف أبدأ في تعلم البرمجة؟"), "conversation");
  assert.equal(classifyRequestIntent("ابحث عن أحدث إصدار من Node.js"), "research");
  assert.equal(classifyRequestIntent(""), "conversation");
});

test("assistant response extraction accepts text blocks and refusal content, rejects empty payloads", () => {
  assert.equal(extractAssistantText({ content: "  إجابة مباشرة  " }), "إجابة مباشرة");
  assert.equal(extractAssistantText({ content: [{ type: "text", text: "الجزء الأول" }, { type: "text", text: "الجزء الثاني" }] }), "الجزء الأول\nالجزء الثاني");
  assert.equal(extractAssistantText({ content: null, refusal: "لا أستطيع تنفيذ هذا الطلب." }), "لا أستطيع تنفيذ هذا الطلب.");
  assert.equal(extractAssistantText({ content: null }), null);
  assert.equal(extractAssistantText(null), null);
});

test("gateway uses latest user request for intent and has explicit conversational response policy", async () => {
  const { readFileSync } = await import("node:fs");
  const gateway = readFileSync(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  assert.match(gateway, /latestUserMessage/);
  assert.match(gateway, /classifyRequestIntent\(requestText\)/);
  assert.match(gateway, /Do not force every message into project creation/);
  assert.match(gateway, /extractAssistantText\(choice\?\.message\)/);
  assert.match(gateway, /LLM_EMPTY_RESPONSE/);
  assert.match(gateway, /SUMAF AI Response Recovery/);
});


test("agent does not retry a successful read-only tool marked retryable", async () => {
  let calls = 0;
  const payloads = [
    { choices: [{ message: { role: "assistant", tool_calls: [
      { id: "success", function: { name: "web_search", arguments: "{}" } }
    ] } }] },
    { choices: [{ message: { role: "assistant", content: "اكتمل." } }] }
  ];
  const result = await runAgentLoop({
    messages: [], tools: [],
    invoke: async () => ({ ok: true, payload: payloads.shift() }),
    executeTool: async () => {
      calls++;
      return { status: "succeeded", result: { ok: true }, readOnly: true, retryable: true };
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.toolAudit[0].attempts, 1);
  assert.equal(result.toolAudit[0].status, "succeeded");
});

test("agent retries a failed read-only tool once only when explicitly transient", async () => {
  let transientCalls = 0, permanentCalls = 0;
  const payloads = [
    { choices: [{ message: { role: "assistant", tool_calls: [
      { id: "transient", function: { name: "web_search", arguments: "{}" } },
      { id: "permanent", function: { name: "map_lookup", arguments: "{}" } }
    ] } }] },
    { choices: [{ message: { role: "assistant", content: "اكتمل." } }] }
  ];
  const result = await runAgentLoop({
    messages: [], tools: [],
    invoke: async () => ({ ok: true, payload: payloads.shift() }),
    executeTool: async name => {
      if (name === "web_search") {
        transientCalls++;
        return transientCalls === 1
          ? { status: "failed", result: { ok: false }, readOnly: true, retryable: true }
          : { status: "succeeded", result: { ok: true }, readOnly: true, retryable: true };
      }
      permanentCalls++;
      return { status: "failed", result: { ok: false }, readOnly: true, retryable: false };
    }
  });
  assert.equal(transientCalls, 2);
  assert.equal(permanentCalls, 1);
  assert.equal(result.toolAudit[0].attempts, 2);
  assert.equal(result.toolAudit[1].attempts, 1);
});

test("authenticated app connections are exposed through a bounded REST bridge", async () => {
  const fs = await import("node:fs");
  const gateway = fs.readFileSync(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  const integrations = fs.readFileSync(new URL("../../../supabase/functions/sumaf-ai-integrations/index.ts", import.meta.url), "utf8");
  assert.match(gateway, /name:"integration_api_request"/);
  assert.match(gateway, /INTEGRATION_API_BASES/);
  assert.match(gateway, /INTEGRATION_PATH_INVALID/);
  assert.match(gateway, /SENSITIVE_QUERY_KEY_NOT_ALLOWED/);
  assert.match(gateway, /SENSITIVE_ENDPOINT_NOT_ALLOWED/);
  assert.match(gateway, /INTEGRATION_BODY_INVALID_OR_SENSITIVE/);
  assert.match(gateway, /redirect:"error"/);
  assert.match(gateway, /p_execution_mode:"scoped_write"/);
  assert.match(gateway, /integration\.api\.executed/);
  assert.match(integrations, /agent_tools:\{available:true,mode:"provider_rest_api"\}/);
});
