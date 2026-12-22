-- Private, workspace-scoped Android build queue and artifact storage.
create table if not exists sumaf_ai.android_build_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references sumaf_ai.workspaces(id) on delete cascade,
  project_id uuid not null references sumaf_ai.projects(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete restrict,
  framework text not null check (framework in ('flutter','native-gradle','react-native','capacitor')),
  build_type text not null default 'debug' check (build_type in ('debug')),
  status text not null default 'queued' check (status in ('queued','building','succeeded','failed','cancelled')),
  source_storage_path text not null,
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  runner_id text,
  runner_lease_expires_at timestamptz,
  attempt integer not null default 0 check (attempt >= 0 and attempt <= 3),
  artifact_storage_path text,
  artifact_filename text,
  artifact_size_bytes bigint check (artifact_size_bytes is null or artifact_size_bytes between 4 and 188743680),
  artifact_sha256 text check (artifact_sha256 is null or artifact_sha256 ~ '^[a-f0-9]{64}$'),
  diagnostics text not null default '',
  exit_code integer,
  error_code text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create index if not exists android_build_jobs_workspace_created_idx
  on sumaf_ai.android_build_jobs(workspace_id, created_at desc);
create index if not exists android_build_jobs_queue_idx
  on sumaf_ai.android_build_jobs(status, created_at)
  where status in ('queued','building');

alter table sumaf_ai.android_build_jobs enable row level security;
drop policy if exists android_build_jobs_member_read on sumaf_ai.android_build_jobs;
create policy android_build_jobs_member_read on sumaf_ai.android_build_jobs
  for select to authenticated
  using (
    sumaf_ai.is_active_member()
    and (requested_by = (select auth.uid()) or sumaf_ai.is_admin())
  );

revoke all on sumaf_ai.android_build_jobs from anon, authenticated;
grant select on sumaf_ai.android_build_jobs to authenticated;
grant all on sumaf_ai.android_build_jobs to service_role;

create or replace function sumaf_ai.claim_android_build_job(p_runner_id text)
returns setof sumaf_ai.android_build_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_runner_id is null or length(p_runner_id) < 3 or length(p_runner_id) > 120 then
    raise exception 'INVALID_RUNNER_ID';
  end if;
  return query
  with candidate as (
    select j.id
    from sumaf_ai.android_build_jobs j
    where j.attempt < 3
      and (
        j.status = 'queued'
        or (j.status = 'building' and j.runner_lease_expires_at < now())
      )
    order by j.created_at
    for update skip locked
    limit 1
  )
  update sumaf_ai.android_build_jobs j
  set status = 'building',
      runner_id = p_runner_id,
      runner_lease_expires_at = now() + interval '10 minutes',
      attempt = j.attempt + 1,
      started_at = coalesce(j.started_at, now()),
      updated_at = now()
  from candidate c
  where j.id = c.id
  returning j.*;
end;
$$;

revoke all on function sumaf_ai.claim_android_build_job(text) from public, anon, authenticated;
grant execute on function sumaf_ai.claim_android_build_job(text) to service_role;

-- The bucket is private. Only the Edge Function service role may create signed
-- download URLs or read/write objects; no browser policy is added here.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'sumaf-ai-android-builds',
  'sumaf-ai-android-builds',
  false,
  188743680,
  array['application/json','application/zip','application/vnd.android.package-archive']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
