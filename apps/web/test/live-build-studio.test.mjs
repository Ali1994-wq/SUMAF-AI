import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Live Build Studio queues direct Termux commands and renders live preview events', async () => {
  const [component, app, gateway] = await Promise.all([
    read('../src/components/LiveBuildStudio.tsx'),
    read('../src/App.tsx'),
    read('../../../supabase/functions/sumaf-ai-gateway/index.ts'),
  ]);
  assert.match(app, /<LiveBuildStudio/);
  assert.match(component, /task_type:"project_command"/);
  assert.match(component, /from\("build_events"\)/);
  assert.match(component, /setInterval\(\(\)=>void tick\(\),1200\)/);
  assert.match(component, /تشغيل Live Preview/);
  assert.match(component, /preview:true/);
  assert.match(component, /previewCommand/);
  assert.match(component, /previewPort/);
  assert.match(component, /preview_action:"stop"/);
  assert.match(component, /src=\{previewUrl\|\|undefined\}/);
  assert.match(component, /ArrowDownToLine/);
  assert.match(gateway, /route==="events"\|\|route==="artifact"/);
  assert.match(gateway, /TASK_LEASE_INVALID_OR_EXPIRED/);
  assert.match(gateway, /project_command:"termux_direct"/);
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
