export function isAnalysisOnlyRequest(input) {
  const text = String(input ?? "").normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .toLowerCase();
  const asksForAnalysis =
    /(?:تحليل|حلل|مراجعة|راجع|افحص|الفحص|فحص|تقييم|هيكل المشروع|هيكل النظام|المتطلبات|التقنيات|دراسة|analy[sz]e|analysis|review|inspect|audit|assess|evaluate|requirements|architecture|technical plan|design proposal|plan the)/iu.test(text);
  const forbidsExecution =
    /(?:لا|لن|دون|بدون|عدم|ممنوع)[^.!?؟؛;\n]{0,140}(?:تنفذ|تنفيذ|تنشئ|انشئ|انشاء|تعدل|تعديل|تغير|تغيير|تكتب|كتابة|تضيف|اضافة|تحذف|حذف|تطبق|تطبيق|عمليات|ملفات|مشاريع)|(?:do\s+not|don't|dont|never|without|no)\s+(?:actually\s+)?(?:create|build|implement|write|modify|edit|change|add|delete|apply|execute|run|make)|(?:analysis|analyze|review|plan|architecture)[^.!?]{0,100}(?:only|without\s+(?:creating|building|implementing|modifying)|no\s+(?:changes|implementation|code))/iu.test(text);
  const explicitEdit = text.split(/[.!?؟؛;،,\n]+/).some(clause =>
    /(?:fix|debug|refactor|edit|modify|change|remove|delete|insert|append|اصلح|عالج|عدل|تعديل|احذف|اضف|أصلح).{0,100}(?:code|file|button|bug|error|issue|الكود|ملف|الملفات|الزر|زر|الخطأ|الاخطاء|المشاكل|المشكلة)/iu.test(clause)
  );
  return asksForAnalysis && forbidsExecution && !explicitEdit;
}

export function isProjectInspectionRequest(input) {
  const text = String(input ?? "").normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .toLowerCase();
  return /(?:(?:حلل|راجع|افحص|فحص|تدقيق|analy[sz]e|review|inspect|audit).{0,100}(?:المشروع الحالي|مشروع قائم|المشروع|الكود|ملفات المشروع|المستودع|repository|repo|codebase|source code|project files)|(?:الكود|ملفات المشروع|المستودع|repository|repo|codebase|source code|project files).{0,100}(?:حلل|راجع|افحص|فحص|تدقيق|analy[sz]e|review|inspect|audit))/iu.test(text);
}

// Arabic creation verbs: ابني|ابنِ|برمج (diacritics are normalized before matching).
export function isStudioPreviewRequest(input) {
  const text = String(input ?? "").normalize("NFKC")
    .replace(/\p{M}/gu, "")
    .replace(/[أإآ]/g, "ا")
    .toLowerCase();
  const action = /(?:حول|انقل|اعرض|افتح|شغل|عايز|اريد|جهز|اعمل|make|move|open|show|run|prepare|preview)/iu;
  const studio = /(?:الاستديو|الاستوديو|استديو|استوديو|studio)/iu;
  const preview = /(?:المعاينه|معاينه|المعاينة|معاينة|preview|live\s+preview)/iu;
  return (action.test(text) && studio.test(text) && preview.test(text)) ||
    /(?:حول|انقل|اعرض|افتح|شغل).{0,90}(?:التطبيق|الموقع|الصفحه|الصفحة|المشروع|app|website|site).{0,90}(?:الاستديو|الاستوديو|studio).{0,50}(?:المعاينه|معاينه|المعاينة|معاينة|preview)/iu.test(text);
}

export function isProjectCreationRequest(input) {
  const text = String(input ?? "").normalize("NFKC")
    .replace(/\p{M}/gu, "")
    .replace(/[أإآ]/g, "ا")
    .toLowerCase();
  const english = /(?:\b(?:new|standalone|independent|separate)\s+(?:project|workspace|app|application|website|site)\b|\b(?:create|build|develop|implement|generate|make|start|scaffold)\b.{0,120}\b(?:project|workspace|app|application|website|webpage|web\s+page|site|system|tool|module|feature|game|screen)\b|\b(?:project|workspace|app|application|website|webpage|web\s+page|site|system|tool|module|feature|game|screen)\b.{0,120}\b(?:create|build|develop|implement|generate|make|start|scaffold)\b)/iu;
  const arabic = /(?:مشروع\s+(?:جديد|مستقل)|مساحة\s*(?:عمل|مشروع)\s*(?:جديدة|مستقلة)|مشروع\s+باسم|مساحة\s+مستقلة|(?:انشئ|انشاء|ابني|ابن|بناء|برمج|طور|اصنع|اعمل|جهز|سوي|صمم|تصميم).{0,120}(?:مشروع|مساحة|تطبيق|موقع|نظام|اداة|وحدة|ميزة|صفحة|لعبة))/iu;
  return isStudioPreviewRequest(text) || english.test(text) || arabic.test(text);
}

export function isToolAllowedForRequest(name, options = {}) {
  const toolName = String(name ?? "");
  const analysisOnly = options?.analysisOnly === true;
  if (analysisOnly && [
    "create_project", "write_project_files", "queue_task",
    "mcp_list_tools", "mcp_call_tool", "integration_api_request",
  ].includes(toolName)) return false;
  if (toolName === "list_projects") return options?.explicitProjectList === true;
  if (["search_project_context", "create_project", "write_project_files", "queue_task"].includes(toolName)) {
    return options?.projectScoped === true;
  }
  return true;
}

export function classifyRequestIntent(input) {
  const text = String(input ?? "").trim().toLowerCase();
  if (!text) return "conversation";
  if (isAnalysisOnlyRequest(text)) return "conversation";

  // Treat deployment as an explicit action on an application or release.
  // The Arabic noun "النشر" also appears in ordinary research requests
  // (for example, "تاريخ النشر"), so a bare "نشر" must not trigger DevOps.
  const deploymentIntent =
    /\b(?:deploy|redeploy|release)\b|\bpublish\s+(?:the\s+)?(?:app|application|site|website|project|build|service)\b|(?:^|[^\p{L}])(?:انشر|انشروا|نشر)\s+(?:هذا\s+)?(?:التطبيق|الموقع|النظام|المشروع|الإصدار|النسخة|الخدمة)(?=$|[^\p{L}])|(?:^|[^\p{L}])(?:ارفع|رفع)\s+(?:التطبيق|الموقع|النظام|المشروع)\s+(?:إلى|على)\s+الإنتاج(?=$|[^\p{L}])|(?:^|[^\p{L}])(?:أطلق|اطلق|إطلاق)\s+(?:التطبيق|الموقع|النظام|الإصدار)(?=$|[^\p{L}])|(?:vercel|فيرسل).{0,80}(?:قم\s+(?:بإجراء|بذلك|بالنشر)|نفذ|نفّذ|اجري|أجري|انشر|انشروا)(?=$|[^\p{L}])/iu.test(text);
  if (deploymentIntent) return "deployment";

  // Match explicit research commands, not nouns inside pasted reports or tool logs.
  const explicitResearchIntent =
    /\b(?:research|search(?:\s+the\s+web)?\s+for|look\s+up|investigate|compare|scientific|academic|scholarly|citation|citations|historical|geographic|coordinates|maps)\b|\b(?:latest|current|recent)\s+(?:news|updates|releases|versions|research|guidance)\b|(?:^|[^\p{L}\p{N}_])(?:ابحث|أبحث|فتش).{0,60}عن(?=$|[^\p{L}\p{N}_])|(?:^|[^\p{L}\p{N}_])(?:بحث\s+عن|قارن\s+بين|تحقق\s+من)(?=$|[^\p{L}\p{N}_])|(?:^|[^\p{L}\p{N}_])(?:أحدث\s+(?:أخبار|توصيات|إصدارات|تحديثات)|ما\s+أحدث|ما\s+آخر|آخر\s+الأخبار|مراجع|مرجع|علمي|علمية|أكاديمي|أكاديمية|اقتباس|اقتباسات|تاريخي|تاريخية|جغرافي|جغرافيا|خريطة|خرائط|إحداثيات)(?=$|[^\p{L}\p{N}_])/iu.test(text);
  if (explicitResearchIntent) return "research";

  if (/(?:\b(?:sql|database|postgres|postgresql|schema|migration|query|table|rls)\b|قاعدة بيانات|قواعد البيانات|استعلام|ترحيل|مخطط قاعدة|جدول|سياسة rls)/iu.test(text)) return "database";
  const codeAuditIntent =
    /(?:افحص|الفحص|فحص|راجع|مراجعة|عالج|علاج|أصلح|اصلح).{0,120}(?:الكود|الملفات|المشروع|الأخطاء|الاخطاء|المشاكل|المشكلة|الخطأ|الخطا)|\b(?:review|inspect|audit|fix|debug)\b.{0,100}\b(?:code|project|files|bugs|errors|issues)\b/iu.test(text);
  const explicitTestIntent =
    /\b(?:test|tests|testing)\b.{0,80}\b(?:code|project|app|application|build|suite|ci|unit|integration)\b|\b(?:build|run|execute)\b.{0,50}\b(?:unit|integration|component|acceptance)\s+tests?\b|\b(?:run|execute)\s+(?:the\s+)?tests?\s+(?:for|of)\b|(?:اختبر|اختبار).{0,28}(?:الكود|المشروع|التطبيق|الملفات|الاختبارات|ci|build)/iu.test(text);
  if (codeAuditIntent || explicitTestIntent || /(?:\b(?:debug|fix|refactor|edit|modify|insert|remove|delete|code|coding|patch)\b|إصلاح|تصحيح|تعديل|أضف|اضف|احذف|حذف|إدراج|أدرج|كود|عدّل|عدل)/iu.test(text)) return "code";
  const explicitProjectIntent = isProjectCreationRequest(text);
  const buildWorkflowPreferenceIntent =
    /(?:عايز|أريد|اريد).{0,70}(?:من\s+SUMAF|SUMAF\s*AI|المساعد).{0,120}(?:لما|لمن|عندما|إذا|وقت|حين|when).{0,80}(?:اطلب|أطلب|طلب|ask|request).{0,80}(?:بناء|إنشاء|build|create)|\bI\s+want\s+SUMAF(?:\s+AI)?\s+to.{0,80}\b(?:build|create)\b.{0,80}\b(?:when|whenever)\s+I\s+(?:ask|request)\b|\b(?:configure|make|teach)\s+SUMAF.{0,80}\b(?:when|whenever)\s+I\s+(?:ask|request)\b.{0,60}\b(?:build|create)\b/iu.test(text);
  if (explicitProjectIntent && !buildWorkflowPreferenceIntent) return "project";
  return "conversation";
}

export function isInferenceRoutePath(pathname) {
  const segments = String(pathname ?? "").split("/").filter(Boolean);
  const last = segments.at(-1) ?? "";
  // Accept both the explicit /inference endpoint and the function root for
  // clients still configured against the original gateway URL.
  return last === "inference" || last === "sumaf-ai-gateway" || segments.length === 0;
}

export function agentTypeForIntent(intent) {
  const routes = {
    deployment: "devops_deployment",
    database: "database_engineering",
    code: "software_engineering",
    project: "software_engineering",
    research: "research_analysis"
  };
  return routes[String(intent ?? "")] ?? null;
}

export function extractAssistantText(message) {
  if (!message || typeof message !== "object") return null;
  const content = message.content;
  if (typeof content === "string" && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    const parts = content.map(part => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && typeof part.text === "string" &&
          (part.type === "text" || part.type === "output_text" || typeof part.text === "string")) return part.text;
      return "";
    }).filter(part => typeof part === "string" && part.trim());
    const combined = parts.join("\n").trim();
    if (combined) return combined;
  }
  if (typeof message.output_text === "string" && message.output_text.trim()) return message.output_text.trim();
  if (typeof message.refusal === "string" && message.refusal.trim()) return message.refusal.trim();
  return null;
}

export function chunkProjectFile(path, content, chunkSize = 2400, overlap = 240) {
  if (!Number.isInteger(chunkSize) || chunkSize < 256 || !Number.isInteger(overlap) || overlap < 0 || overlap >= chunkSize) {
    throw new Error("INVALID_CHUNK_CONFIGURATION");
  }
  const source = String(content ?? "");
  const chunks = [];
  const step = chunkSize - overlap;
  for (let offset = 0, index = 0; offset < source.length; offset += step, index++) {
    const text = source.slice(offset, offset + chunkSize);
    if (!text) break;
    chunks.push({ path: String(path), chunk_index: index, start_offset: offset, end_offset: offset + text.length, content: text });
  }
  return chunks;
}

export function toolPermissionDecision(permission, requestedMode = "read") {
  if (!permission || permission.enabled !== true) return { allowed: false, reason: "TOOL_NOT_GRANTED" };
  const mode = permission.access_mode === "write" ? "write" : "read";
  if (requestedMode === "write" && mode !== "write") return { allowed: false, reason: "WRITE_SCOPE_REQUIRED" };
  if (mode === "write") return { allowed: false, reason: "WRITE_REQUIRES_APPROVAL" };
  return { allowed: true, reason: "READ_SCOPE_GRANTED" };
}

export async function runAgentLoop({ messages, tools, invoke, executeTool, audit = async () => {}, maxRounds = 5, maxToolCalls = 16, retryReadOnly = true }) {
  const transcript = [...messages];
  const toolAudit = [];
  let payload = null;
  let rounds = 0;
  let toolCallCount = 0;
  let limitReached = false;
  for (; rounds < maxRounds; rounds++) {
    const response = await invoke(transcript, true);
    if (!response || response.ok !== true) {
      const error = new Error("MODEL_UPSTREAM_FAILED");
      error.status = Number(response?.status) || 502;
      error.payload = response?.payload ?? null;
      throw error;
    }
    payload = response.payload;
    const assistant = payload?.choices?.[0]?.message;
    const calls = Array.isArray(assistant?.tool_calls) ? assistant.tool_calls : [];
    if (!calls.length) return { payload, transcript, toolAudit, rounds: rounds + 1, toolCallCount, limitReached: false };
    transcript.push(assistant);
    for (const call of calls) {
      if (toolCallCount >= maxToolCalls) {
        limitReached = true;
        transcript.push({ role: "tool", tool_call_id: String(call?.id ?? "budget"), content: JSON.stringify({ ok: false, code: "AGENT_TOOL_BUDGET_REACHED", max_tool_calls: maxToolCalls }) });
        continue;
      }
      toolCallCount++;
      const name = String(call?.function?.name ?? "unknown");
      const callId = String(call?.id ?? "missing-call-id");
      let args = {};
      try {
        const parsed = JSON.parse(String(call?.function?.arguments ?? "{}"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
      } catch {
        args = {};
      }
      const toolStarted = Date.now();
      let execution = await executeTool(name, args);
      let attempts = 1;
      // Retry only an explicitly failed, transient, read-only operation.
      // A successful result must never be repeated merely because a provider
      // also marks it retryable; this avoids duplicate reads and side effects
      // in misclassified adapters.
      if (retryReadOnly && execution?.status === "failed" &&
          execution?.retryable === true && execution?.readOnly === true) {
        attempts++;
        execution = await executeTool(name, args);
      }
      const result = execution?.result && typeof execution.result === "object" ? execution.result : { ok: false, code: "INVALID_TOOL_RESULT" };
      const status = ["succeeded", "failed", "blocked"].includes(execution?.status) ? execution.status : (result.ok ? "succeeded" : "failed");
      const entry = { tool_name: name, status, attempts, round: rounds + 1, latency_ms: Date.now() - toolStarted };
      toolAudit.push(entry);
      await audit({ ...entry, input: args, result });
      transcript.push({ role: "tool", tool_call_id: callId, content: JSON.stringify(result).slice(0, 12000) });
    }
  }
  limitReached = true;
  const finalResponse = await invoke(transcript, false);
  if (!finalResponse || finalResponse.ok !== true) {
    const error = new Error("MODEL_FINALIZATION_FAILED");
    error.status = Number(finalResponse?.status) || 502;
    error.payload = finalResponse?.payload ?? null;
    throw error;
  }
  payload = finalResponse.payload;
  return { payload, transcript, toolAudit, rounds, toolCallCount, limitReached };
}
