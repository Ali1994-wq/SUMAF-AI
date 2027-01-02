import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Live Build Studio queues direct Termux commands and renders persisted events', async () => {
  const [component, app, gateway] = await Promise.all([
    read('../src/components/LiveBuildStudio.tsx'),
    read('../src/App.tsx'),
    read('../../../supabase/functions/sumaf-ai-gateway/index.ts'),
  ]);
  assert.match(app, /<LiveBuildStudio/);
  assert.match(component, /task_type:"project_command"/);
  assert.match(component, /from\("build_events"\)/);
  assert.match(component, /setInterval\(\(\)=>void tick\(\),1200\)/);
  assert.match(component, /preview:true/);
  assert.match(component, /tunnel:false/);
  assert.doesNotMatch(component, /app\.lhr\.life|public_preview_url/);
  assert.match(component, /معاينة محلية خاصة/);
  assert.match(app, /tunnel=false/);
  assert.ok(app.includes("framework-specific dev command bound to 127.0.0.1 on port 4173"));
  assert.ok(app.includes("Next.js uses --hostname 127.0.0.1 --port 4173"));
  assert.ok(app.includes("Create React App uses HOST=127.0.0.1 PORT=4173"));
  assert.ok(app.includes("require HTTP 200 before reporting preview success"));
  assert.match(gateway, /tunnel=false/);
  assert.match(gateway, /127\.0\.0\.1/);
  assert.match(component, /ArrowDownToLine/);
  assert.match(gateway, /route==="events"\|\|route==="artifact"/);
  assert.match(gateway, /TASK_LEASE_INVALID_OR_EXPIRED/);
  assert.match(gateway, /createSignedUrl\(artifact\.storage_path,60\)/);
});

test('private build artifact schema scopes event and artifact reads to the owner', async () => {
  const migration = await read('../../../supabase/migrations/20270101090000_sumaf_ai_live_build_studio.sql');
  assert.match(migration, /create table if not exists sumaf_ai\.build_events/);
  assert.match(migration, /create policy build_events_read_own[\s\S]*user_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /create table if not exists sumaf_ai\.build_artifacts/);
  assert.match(migration, /create policy build_artifacts_read_own[\s\S]*user_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /values \('sumaf-build-artifacts','sumaf-build-artifacts',false/);
});
test('Studio Terminal dispatches real project commands directly to the Termux worker', async () => {
  const app = await read('../src/App.tsx');
  assert.match(app, /gateway<any>\("\/tasks"/);
  assert.match(app, /task_type:"project_command"/);
  assert.match(app, /argv:\["bash","-lc",raw\]/);
  assert.match(app, /approveTerminalTask/);
  assert.match(app, /تُرسل أوامر Termux وShell مباشرة إلى العامل دون موافقة إضافية/);
  assert.match(app, /from\("build_events"\)/);
  assert.doesNotMatch(app, /Linux Sandbox غير متصل/);
  assert.match(app, /Termux Worker/);
  assert.match(app, /CheckCircle2/);
});

test('Live preview uses only the running Termux server URL, never saved srcDoc fallback', async () => {
  const component = await read('../src/components/LiveBuildStudio.tsx');
  const gateway = await read('../../../supabase/functions/sumaf-ai-gateway/index.ts');
  assert.match(component, /src=\{previewUrl\}/);
  assert.doesNotMatch(component, /srcDoc=\{previewUrl/);
  assert.match(gateway, /preview===true\?\{preview:true/);
  assert.match(gateway, /preview_action===\"stop\"/);
  assert.match(gateway, /project_command:\"termux_direct\"/);
});

test('Termux worker logs idle claims and identifies the failing request phase', async () => {
  const worker = await read('../../../apps/termux-worker/worker.py');
  assert.match(worker, /claim_idle worker=/);
  assert.match(worker, /task_claimed task=/);
  assert.match(worker, /loop_error phase=/);
  assert.match(worker, /http_error phase=/);
});

test('Termux Studio explains missing auth, workspace and project context separately and exposes project selection', async () => {
  const app = await read('../src/App.tsx');
  assert.match(app, /جلسة الدخول غير جاهزة/);
  assert.match(app, /لا توجد مساحة عمل متاحة لهذا الحساب/);
  assert.match(app, /لا توجد مشاريع في مساحة العمل الحالية/);
  assert.match(app, /aria-label="مشروع Termux Studio"/);
  assert.match(app, /termux-studio-summary/);
  assert.match(app, /راقب السجلات هنا دون فتح تطبيق Termux/);
  assert.match(app, /<b>Termux Studio<\/b>/);
  assert.match(app, /project_id:activeProjectId/);
  assert.match(app, /activeProjectId=projects\.find/);
});
