import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Live Build Studio queues approved project commands and renders persisted events', async () => {
  const [component, app, gateway] = await Promise.all([
    read('../src/components/LiveBuildStudio.tsx'),
    read('../src/App.tsx'),
    read('../../../supabase/functions/sumaf-ai-gateway/index.ts'),
  ]);
  assert.match(app, /<LiveBuildStudio/);
  assert.match(component, /task_type:"project_command"/);
  assert.match(component, /from\("build_events"\)/);
  assert.match(component, /setInterval\(\(\)=>void tick\(\),1200\)/);
  assert.match(component, /موافقة وبدء البناء/);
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

[executed on device: localhost (9f0651a8-bf22-4edd-afe1-b1367e17a4e1)]