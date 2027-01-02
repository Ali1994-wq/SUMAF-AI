import test from "node:test";
import assert from "node:assert/strict";
import { detectAnalysisOnlyIntent, detectCodeEditIntent, detectProjectInspectionIntent, detectStudioPreviewIntent } from "../src/utils/request-intent.mjs";

test("routes explicit code edits to the editor", () => {
  assert.equal(detectCodeEditIntent("أصلح هذا الخطأ في الكود"), true);
  assert.equal(detectCodeEditIntent("عدّل ملف تسجيل الدخول"), true);
  assert.equal(detectCodeEditIntent("Fix the login button bug"), true);
  assert.equal(detectCodeEditIntent("Please update the project file"), true);
  assert.equal(detectCodeEditIntent("أنشئ صفحة ويب بها زر يغيّر النص عند الضغط عليه"), false);
  assert.equal(detectCodeEditIntent("Build a test website with a button that changes the text when clicked"), false);
  assert.equal(detectCodeEditIntent("غيّر نص الزر في الصفحة"), true);
  assert.equal(detectCodeEditIntent("ثم أصلحها في الملفات"), true);
});

test("does not route analysis and review requests to the editor", () => {
  assert.equal(detectCodeEditIntent("راجع الكود واشرح الأخطاء دون تعديل الملفات"), false);
  assert.equal(detectCodeEditIntent("حلل المشروع ولا تعدّل أي شيء"), false);
  assert.equal(detectCodeEditIntent("Review the source code without modifying files"), false);
  assert.equal(detectCodeEditIntent("Do not edit or delete any files; only explain the design"), false);
  assert.equal(detectCodeEditIntent("راجع تحليلك السابق، ولا تنشئ ملفات أو مشاريع، ولا تعدّل أي شيء"), false);
});

test("respects mixed positive and negative actions", () => {
  assert.equal(detectCodeEditIntent("لا تحذف الملفات، لكن أصلح زر تسجيل الدخول"), true);
  assert.equal(detectCodeEditIntent("لا تعدّل الكود، بل اشرح سبب الخطأ"), false);
});

test("Secure requirements plus pasted Vercel logs remain analysis-only and do not inspect the selected project", () => {
  const request = "أنشئ تطبيق Secure وفق المتطلبات التالية. ابدأ بتحليل المتطلبات وتحديد هيكل المشروع والتقنيات. لا تنفذ أي عمليات إنشاء أو تعديل بعد. نتيجة اختبار اتصال Vercel: نجح التحقق من قراءة تفاصيل المشروع. سجل التنفيذ الفعلي: web_search، search_project_context، integration_api_request.";
  assert.equal(detectAnalysisOnlyIntent(request), true);
  assert.equal(detectProjectInspectionIntent(request), false);
});

test("analysis-only requests override create/build keywords", () => {
  const secure = "أنشئ تطبيق Secure وفق المتطلبات التالية. ابدأ بتحليل المتطلبات وتحديد هيكل المشروع والتقنيات. لا تنفذ أي عمليات إنشاء أو تعديل بعد.";
  assert.equal(detectAnalysisOnlyIntent(secure), true);
  assert.equal(detectAnalysisOnlyIntent("Start by analyzing the requirements and defining the architecture. Do not create or modify anything yet."), true);
  assert.equal(detectAnalysisOnlyIntent("حلل المشروع وحدد الأخطاء ثم أصلحها في الملفات"), false);
  assert.equal(detectAnalysisOnlyIntent("راجع الكود دون تعديله، ثم أصلح زر تسجيل الدخول"), false);
  assert.equal(detectAnalysisOnlyIntent("راجع الكود في المشروع الحالي دون تعديله"), true);
  assert.equal(detectProjectInspectionIntent("راجع الكود في المشروع الحالي دون تعديله"), true);
  assert.equal(detectAnalysisOnlyIntent("Build a web application with login and reports"), false);
  assert.equal(detectAnalysisOnlyIntent("راجع الكود واشرح الأخطاء دون تعديل الملفات"), true);
});


test("routes requests to move an app into the internal Studio preview", () => {
  assert.equal(detectStudioPreviewIntent("معاينه من SUMAF حول لي التطبيق إلى الاستديو الداخلي للمعاينه"), true);
  assert.equal(detectStudioPreviewIntent("حوّل التطبيق إلى الاستديو الداخلي للمعاينة"), true);
  assert.equal(detectStudioPreviewIntent("اعرض التطبيق داخل SUMAF Studio للمعاينة"), true);
  assert.equal(detectStudioPreviewIntent("Open the app in the internal Studio live preview"), true);
  assert.equal(detectStudioPreviewIntent("ما هو SUMAF Studio؟"), false);
});
