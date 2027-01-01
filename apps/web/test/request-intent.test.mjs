import test from "node:test";
import assert from "node:assert/strict";
import { detectCodeEditIntent } from "../src/utils/request-intent.mjs";

test("routes explicit code edits to the editor", () => {
  assert.equal(detectCodeEditIntent("أصلح هذا الخطأ في الكود"), true);
  assert.equal(detectCodeEditIntent("عدّل ملف تسجيل الدخول"), true);
  assert.equal(detectCodeEditIntent("Fix the login button bug"), true);
  assert.equal(detectCodeEditIntent("Please update the project file"), true);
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
