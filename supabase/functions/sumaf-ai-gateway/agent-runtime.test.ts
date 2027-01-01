import { assertEquals } from "jsr:@std/assert";
import { classifyRequestIntent, isAnalysisOnlyRequest, isProjectInspectionRequest, isToolAllowedForRequest } from "./agent-runtime.mjs";

Deno.test("analysis-only Secure request stays in conversation mode even with pasted Vercel logs", () => {
  const request = `أنشئ تطبيق Secure وفق المتطلبات التالية:
1. خزنة معلومات مشفرة.
2. تشفير AES-256-GCM.
3. إدارة المستخدمين وتسجيل الدخول.
4. مراسلات مشفرة بين المستخدمين.
5. نظام بلاغات آمن.
6. واجهة عربية RTL.

ابدأ بتحليل المتطلبات وتحديد هيكل المشروع والتقنيات.
لا تنفذ أي عمليات إنشاء أو تعديل بعد.

نتيجة اختبار اتصال Vercel: نجح التحقق من قراءة تفاصيل المشروع.
سجل التنفيذ الفعلي: web_search، search_project_context، integration_api_request.`;
  assertEquals(isAnalysisOnlyRequest(request), true);
  assertEquals(classifyRequestIntent(request), "conversation");
});

Deno.test("a verification report does not become a web research request", () => {
  assertEquals(classifyRequestIntent("نتيجة اختبار اتصال Vercel: نجح التحقق من قراءة تفاصيل المشروع. web_search search_project_context GET /v9/projects"), "conversation");
});

Deno.test("explicit research commands still route to research", () => {
  assertEquals(classifyRequestIntent("ابحث عن أحدث توصيات OWASP لتخزين كلمات المرور"), "research");
  assertEquals(classifyRequestIntent("Search for current Argon2id guidance"), "research");
  assertEquals(classifyRequestIntent("Build a web application with login and reports"), "project");
});

Deno.test("Arabic and English application and web-page build requests route to the project agent", () => {
  assertEquals(classifyRequestIntent("اعمل نظام لإدارة المستخدمين"), "project");
  assertEquals(classifyRequestIntent("أنشئ صفحة ويب عربية"), "project");
  assertEquals(classifyRequestIntent("Create a web page with a dashboard"), "project");
  assertEquals(classifyRequestIntent("Build a mobile app"), "project");
});

Deno.test("SUMAF build-workflow preference requests are not mistaken for creating a user project", () => {
  const request = "انا عايز من SUMAF لمن اطلب منه بناء تطبيق او نظام او صفحة ويب يقوم بعملية البناء المباشرة";
  assertEquals(classifyRequestIntent(request), "conversation");
  assertEquals(classifyRequestIntent("I want SUMAF AI to build an app whenever I ask"), "conversation");
});

Deno.test("Arabic code review and remediation routes to engineering", () => {
  assertEquals(classifyRequestIntent("قم بالفحص و عالج جميع المشاكل والأخطاء في الكود"), "code");
  assertEquals(classifyRequestIntent("Review the project code and fix all errors"), "code");
});

Deno.test("read-only inspection of an existing project keeps project scope without write tools", () => {
  const request = "راجع الكود في المشروع الحالي دون تعديله";
  assertEquals(isAnalysisOnlyRequest(request), true);
  assertEquals(isProjectInspectionRequest(request), true);
  assertEquals(classifyRequestIntent(request), "conversation");
  assertEquals(isToolAllowedForRequest("search_project_context", { analysisOnly: true, projectScoped: true }), true);
  assertEquals(isToolAllowedForRequest("write_project_files", { analysisOnly: true, projectScoped: true }), false);
});

Deno.test("analysis-only requests cannot invoke project writes, MCP, or connected API tools", () => {
  for (const name of ["create_project", "write_project_files", "queue_task", "mcp_list_tools", "mcp_call_tool", "integration_api_request"]) {
    assertEquals(isToolAllowedForRequest(name, { analysisOnly: true, projectScoped: true }), false);
  }
  assertEquals(isToolAllowedForRequest("web_search", { analysisOnly: true }), true);
});

Deno.test("project tools require a selected project or explicit project creation", () => {
  assertEquals(isToolAllowedForRequest("search_project_context", { projectScoped: false }), false);
  assertEquals(isToolAllowedForRequest("search_project_context", { projectScoped: true }), true);
  assertEquals(isToolAllowedForRequest("list_projects", { explicitProjectList: false }), false);
});

Deno.test("analysis-only guard does not suppress a requested fix after review", () => {
  assertEquals(isAnalysisOnlyRequest("راجع الكود دون تعديله، ثم أصلح زر تسجيل الدخول"), false);
});
