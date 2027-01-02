import test from "node:test";
import assert from "node:assert/strict";
import { classifyRequestIntent, agentTypeForIntent, isInferenceRoutePath } from "../../../supabase/functions/sumaf-ai-gateway/agent-runtime.mjs";

test("Arabic current AI news request with publication date is routed to research", () => {
  const request = "ابحث في الويب الآن عن أحدث أخبار الذكاء الاصطناعي بتاريخ اليوم. اعرض عنوان كل نتيجة ورابط المصدر وتاريخ النشر ثم لخّص النتائج.";
  assert.equal(classifyRequestIntent(request), "research");
  assert.equal(agentTypeForIntent(classifyRequestIntent(request)), "research_analysis");
});

test("publication-date wording alone never triggers deployment", () => {
  assert.equal(classifyRequestIntent("ما تاريخ النشر لهذا الخبر؟"), "conversation");
  assert.equal(classifyRequestIntent("ابحث عن تاريخ نشر أحدث نماذج الذكاء الاصطناعي"), "research");
});

test("explicit Arabic publish/deploy requests remain deployment intent", () => {
  assert.equal(classifyRequestIntent("انشر التطبيق على الإنتاج"), "deployment");
  assert.equal(classifyRequestIntent("نشر التطبيق الآن"), "deployment");
  assert.equal(classifyRequestIntent("ارفع الموقع إلى الإنتاج"), "deployment");
});

test("English web research with release dates is routed to research", () => {
  assert.equal(classifyRequestIntent("Search the web for the latest AI news and publication dates"), "research");
});

test("explicit deployment verbs retain deployment priority", () => {
  assert.equal(classifyRequestIntent("Deploy the application to production"), "deployment");
  assert.equal(classifyRequestIntent("Publish the website"), "deployment");
});

test("gateway inference route accepts explicit endpoint and legacy function root", () => {
  assert.equal(isInferenceRoutePath("/functions/v1/sumaf-ai-gateway/inference"), true);
  assert.equal(isInferenceRoutePath("/functions/v1/sumaf-ai-gateway"), true);
  assert.equal(isInferenceRoutePath("/"), true);
  assert.equal(isInferenceRoutePath("/functions/v1/sumaf-ai-gateway/health"), false);
  assert.equal(isInferenceRoutePath("/functions/v1/sumaf-ai-gateway/tasks"), false);
});

test("scientific, historical and geographic reference requests are classified as research", () => {
  for (const request of ["أريد مراجع علمية موثقة عن الطاقة الشمسية", "اعرض معلومات تاريخية موثقة عن السودان", "ابحث جغرافياً عن الخرطوم مع الإحداثيات والخرائط", "Find academic citations for battery degradation", "Find historical primary sources about the Roman Republic", "Show geographic maps and coordinates for Frankfurt"]) {
    assert.equal(classifyRequestIntent(request), "research", request);
  }
});
