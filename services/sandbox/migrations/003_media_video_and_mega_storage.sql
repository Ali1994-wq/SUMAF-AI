-- SUMAF AI media generation and MEGA storage connection metadata.
-- No MEGA password, session token, or encryption key is stored here.
alter table sumaf_ai.projects
  add column if not exists project_type text not null default 'web_app';

alter table sumaf_ai.projects
  drop constraint if exists projects_project_type_check;
alter table sumaf_ai.projects
  add constraint projects_project_type_check
  check (project_type in ('web_app','large_web_app','game_2d','game_3d','godot_2d','flutter_app'));

create table if not exists sumaf_ai.video_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references sumaf_ai.workspaces(id) on delete cascade,
  project_id uuid not null references sumaf_ai.projects(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete restrict,
  provider text not null default 'runway' check (provider = 'runway'),
  model text not null default 'kling_4_flash' check (model = 'kling_4_flash'),
  prompt text not null check (length(prompt) between 8 and 25000),
  duration_seconds integer not null check (duration_seconds between 3 and 20),
  ratio text not null check (ratio in ('1280:720','720:1280','960:960','1464:628')),
  status text not null default 'submitted' check (status in ('submitted','running','succeeded','failed','cancelled')),
  provider_task_id uuid unique,
  estimated_cost_usd numeric(10,4) not null check (estimated_cost_usd >= 0),
  actual_cost_credits numeric(12,4),
  output_storage_path text,
  output_filename text,
  output_size_bytes bigint check (output_size_bytes is null or output_size_bytes between 1 and 209715200),
  diagnostics text not null default '',
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (workspace_id, id)
);

create index if not exists video_generation_jobs_workspace_created_idx
  on sumaf_ai.video_generation_jobs(workspace_id, created_at desc);
create index if not exists video_generation_jobs_user_created_idx
  on sumaf_ai.video_generation_jobs(created_by, created_at desc);

alter table sumaf_ai.video_generation_jobs enable row level security;
drop policy if exists video_generation_jobs_member_read on sumaf_ai.video_generation_jobs;
create policy video_generation_jobs_member_read on sumaf_ai.video_generation_jobs
  for select to authenticated
  using (
    sumaf_ai.is_active_member()
    and (created_by = (select auth.uid()) or sumaf_ai.is_admin())
  );
revoke all on sumaf_ai.video_generation_jobs from anon, authenticated;
grant select on sumaf_ai.video_generation_jobs to authenticated;
grant all on sumaf_ai.video_generation_jobs to service_role;

create table if not exists sumaf_ai.storage_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references sumaf_ai.workspaces(id) on delete cascade,
  provider text not null check (provider in ('mega')),
  connection_mode text not null check (connection_mode in ('megacmd_local')),
  status text not null default 'pending_local_auth'
    check (status in ('pending_local_auth','connected','disconnected','error')),
  account_label text,
  remote_root text not null default '/SUMAF-AI',
  created_by uuid not null references auth.users(id) on delete cascade,
  last_verified_at timestamptz,
  diagnostics text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, provider, created_by)
);

alter table sumaf_ai.storage_connections enable row level security;
drop policy if exists storage_connections_member_read on sumaf_ai.storage_connections;
create policy storage_connections_member_read on sumaf_ai.storage_connections
  for select to authenticated
  using (
    sumaf_ai.is_active_member()
    and (created_by = (select auth.uid()) or sumaf_ai.is_admin())
  );
revoke all on sumaf_ai.storage_connections from anon, authenticated;
grant select on sumaf_ai.storage_connections to authenticated;
grant all on sumaf_ai.storage_connections to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'sumaf-ai-media',
  'sumaf-ai-media',
  false,
  209715200,
  array['video/mp4','video/quicktime','image/png','image/jpeg','image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
