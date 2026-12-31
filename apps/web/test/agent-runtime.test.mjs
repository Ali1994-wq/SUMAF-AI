import test from "node:test";
import assert from "node:assert/strict";
import { classifyRequestIntent, agentTypeForIntent } from "../../../supabase/functions/sumaf-ai-gateway/agent-runtime.mjs";

test("Arabic publication-date research is classified as research, not deployment", () => {
  const request = "ابحث عن أحدث أخبار الذكاء الاصطناعي بتاريخ اليوم واعرض تاريخ النشر وروابط المصادر";
  assert.equal(classifyRequestIntent(request), "research");
  assert.equal(agentTypeForIntent(classifyRequestIntent(request)), "research_analysis");
});

test("explicit Arabic publish/deploy requests remain deployment intent", () => {
  assert.equal(classifyRequestIntent("انشر التطبيق على الإنتاج"), "deployment");
  assert.equal(classifyRequestIntent("نشر التطبيق الآن"), "deployment");
});
