import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("workspace connects to existing SUMAF schema and provides integrated chat and IDE", () => {
  const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  assert.match(source, /المحادثة/);
  assert.match(source, /مساحة العمل/);
  assert.match(source, /\/inference/);
  assert.match(source, /searchIntent/);
  assert.match(source, /searchWeb\(token,workspaceId,text,6\)/);
  assert.match(source, /المصادر التي عُثر عليها/);
  assert.match(api, /\/api\/v1\/search/);
  assert.match(api, /export async function searchWeb/);
  assert.match(source, /conversation_messages/);
  assert.match(source, /project_files/);
  assert.match(source, /sandbox="allow-scripts"/);
  assert.match(source, /activeWorkTab/);
  assert.match(source, /importProjectFiles/);
  assert.match(source, /jpg:"image\\/jpeg",jpeg:"image\\/jpeg",png:"image\\/png"/);
  assert.match(source, /حجم الصورة يتجاوز 5MB/);\n  assert.match(source, /imageMimeByType/);\n  assert.match(source, /file.type\|\|""/);\n  assert.match(source, /imageMimeByExt\[ext\]\|\|imageMimeByType/);
  assert.match(source, /selectedFile\\?\\.language==="image"/);
  assert.match(source, /visual image analysis is not enabled/);
  assert.match(source, /fileInputRef\.current\?\.click\(\)/);
  assert.match(source, /Terminal غير متصل/);
  assert.match(source, /disabled title="يتطلب ربط Runtime آمن/);
  assert.match(source, /إنشاء مشروع/);
  assert.match(source, /توليد فيديو بالوصف/);\n  assert.match(source, /SUMAF IMAGE STUDIO/);\n  assert.match(source, /searchImages\(token,workspaceId,imagePrompt.trim\(\)\)/);\n  assert.match(source, /generateImage\(token,workspaceId,projectId,imagePrompt.trim\(\),true\)/);\n  assert.match(api, /sumaf-ai-images/);\n  assert.match(api, /export async function searchImages/);\n  assert.match(api, /export async function generateImage/);
  assert.match(source, /createVideoGeneration/);
  assert.match(source, /prepareMegaConnection/);
  assert.match(source, /تحديث حالة الفيديو/);
  assert.ok(source.includes("maxLength={11000}"));
  assert.match(source, /newProjectType/);
  assert.match(api, /sumaf-ai-media/);
  assert.match(api, /createVideoGeneration/);
  assert.match(api, /prepareMegaConnection/);
  assert.match(source, /إنشاء APK/);
  assert.match(source, /createAndroidBuild/);
  assert.match(source, /getAndroidBuild/);
  assert.match(source, /refreshBuildStatus/);
  assert.match(source, /تنزيل APK مرة أخرى/);
  assert.match(source, /archive\.name\.toLowerCase\(\)\.endsWith\("\.zip"\)/);
  assert.match(api, /schema\("sumaf_ai"\)/);
  assert.match(api, /fetchPublicRepoSnapshot/);
  assert.match(api, /sumaf-ai-android-builds/);
  assert.match(api, /createAndroidBuild/);
  assert.match(api, /getAndroidBuild/);
  assert.match(api, /loadLatestAndroidBuild/);
  assert.match(styles, /\.chat-pane/);
  assert.match(styles, /\.workbench/);
  assert.match(styles, /\.save-file-button/);
  assert.match(styles, /@media\(max-width:760px\)/);
});

test("browser API configuration never references service role or provider credentials", () => {
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  assert.match(api, /VITE_SUPABASE_ANON_KEY/);
  assert.doesNotMatch(api, /SERVICE_ROLE|OPENROUTER_API_KEY/);
});

test("Android build API does not expose a build action without a project-scoped ZIP upload", () => {
  const api = readFileSync(new URL("../../../supabase/functions/sumaf-ai-android-builds/index.ts", import.meta.url), "utf8");
  assert.match(api, /AUTH_REQUIRED/);
  assert.match(api, /WORKSPACE_FORBIDDEN/);
  assert.match(api, /PROJECT_NOT_FOUND/);
  assert.match(api, /createSignedUrl/);
  assert.match(api, /createSignedUploadUrl/);
  assert.match(api, /claim_android_build_job/);
  assert.match(api, /APK_SIGNATURE_INVALID/);
  assert.doesNotMatch(api, /RUNNER_TOKEN\s*=\s*["']/);
});

test("media Edge Function requires authenticated cost confirmation and keeps MEGA credentials out of SUMAF", () => {
  const media = readFileSync(new URL("../../../supabase/functions/sumaf-ai-media/index.ts", import.meta.url), "utf8");
  assert.match(media, /AUTH_REQUIRED/);
  assert.match(media, /confirmCost !== true/);
  assert.match(media, /RUNWAYML_API_SECRET/);
  assert.match(media, /prompt.length > 11000/);
  assert.match(media, /Existing MEGA connection could not be read/);
  assert.match(media, /sumaf-ai-media/);
  assert.match(media, /pending_local_auth/);
  assert.doesNotMatch(media, /MEGA_PASSWORD|MEGA_SESSION_TOKEN/);
});
