-- Live Termux build events and private downloadable build artifacts.
create table if not exists sumaf_ai.build_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  project_id uuid not null,
  task_id uuid not null references sumaf_ai.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  sequence integer not null,
  channel text not null default 'stdout' check (channel in ('stdout','stderr','system')),
  message text not null check (char_length(message) <= 2000),
  created_at timestamptz not null default now(),
  unique(task_id, sequence)
);
create index if not exists build_events_task_sequence_idx on sumaf_ai.build_events(task_id, sequence);
alter table sumaf_ai.build_events enable row level security;
revoke all on sumaf_ai.build_events from anon, authenticated;
grant select on sumaf_ai.build_events to authenticated;
create policy build_events_read_own on sumaf_ai.build_events for select to authenticated
  using (user_id = (select auth.uid()));

grant usage, select on sequence sumaf_ai.build_events_id_seq to authenticated;

create table if not exists sumaf_ai.build_artifacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  task_id uuid not null unique references sumaf_ai.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null unique,
  filename text not null,
  content_type text not null default 'application/zip',
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  created_at timestamptz not null default now()
);
alter table sumaf_ai.build_artifacts enable row level security;
revoke all on sumaf_ai.build_artifacts from anon, authenticated;
grant select on sumaf_ai.build_artifacts to authenticated;
create policy build_artifacts_read_own on sumaf_ai.build_artifacts for select to authenticated
  using (user_id = (select auth.uid()));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('sumaf-build-artifacts','sumaf-build-artifacts',false,52428800,array['application/zip'])
on conflict (id) do update set public=false,file_size_limit=52428800,allowed_mime_types=array['application/zip'];

[executed on device: localhost (9f0651a8-bf22-4edd-afe1-b1367e17a4e1)]