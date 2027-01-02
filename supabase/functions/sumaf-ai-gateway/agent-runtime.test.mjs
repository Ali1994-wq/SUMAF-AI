import test from "node:test";
import assert from "node:assert/strict";
import {
  isProjectCreationRequest,
  isToolAllowedForRequest,
  classifyRequestIntent,
} from "./agent-runtime.mjs";

test("recognizes Arabic requests to create a new independent project", () => {
  const request = "أنشئ مشروعاً مستقلاً باسم SUMAF Studio Smoke Test";
  assert.equal(isProjectCreationRequest(request), true);
  assert.equal(classifyRequestIntent(request), "project");
  assert.equal(isToolAllowedForRequest("create_project", { projectScoped: true }), true);
  assert.equal(isToolAllowedForRequest("write_project_files", { projectScoped: true }), true);
  assert.equal(isToolAllowedForRequest("queue_task", { projectScoped: true }), true);
});

test("recognizes Arabic build requests for a new web page", () => {
  assert.equal(isProjectCreationRequest("ابني صفحة ويب لاختبار الاستديو"), true);
});

test("recognizes English standalone project creation", () => {
  assert.equal(isProjectCreationRequest("Create a standalone project named Studio Smoke Test"), true);
});

test("does not treat a general preference as a request to create a project", () => {
  assert.equal(isProjectCreationRequest("أريد من SUMAF أن ينشئ المشاريع تلقائياً عندما أطلب بناءها"), false);
});

test("does not expose project write tools for ordinary conversation", () => {
  assert.equal(isToolAllowedForRequest("create_project", { projectScoped: false }), false);
  assert.equal(isToolAllowedForRequest("write_project_files", { projectScoped: false }), false);
  assert.equal(isToolAllowedForRequest("queue_task", { projectScoped: false }), false);
});

test("keeps analysis-only requests from receiving write tools", () => {
  assert.equal(isToolAllowedForRequest("create_project", { projectScoped: true, analysisOnly: true }), false);
});


test("recognizes requests to move an app into internal Studio preview", () => {
  const requests = [
    "معاينه من SUMAF حول لي التطبيق إلى الاستديو الداخلي للمعاينه",
    "حوّل التطبيق إلى الاستديو الداخلي للمعاينة",
    "اعرض التطبيق داخل SUMAF Studio للمعاينة",
    "Open the app in the internal Studio live preview",
  ];
  for (const request of requests) {
    assert.equal(isProjectCreationRequest(request), true, request);
    assert.equal(classifyRequestIntent(request), "project", request);
  }
  assert.equal(isProjectCreationRequest("ما هو SUMAF Studio؟"), false);
});


test("routes a contextual Vercel action request to deployment", () => {
  assert.equal(classifyRequestIntent("اليس مرتبط مع Vercel قم بإجراء"), "deployment");
  assert.equal(classifyRequestIntent("لدي حساب Vercel"), "conversation");
});
