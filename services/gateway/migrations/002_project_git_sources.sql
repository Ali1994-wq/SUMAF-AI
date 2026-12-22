-- Git repository connections and read-only project intelligence.
create table if not exists public.sumaf_project_git_sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.sumaf_workspaces(id) on delete cascade,
  project_id uuid not null,
  provider text not null check (provider = 'github'),
  owner text not null check (owner ~ '^[A-Za-z0-9_.-]{1,100}$'),
  repository text not null check (repository ~ '^[A-Za-z0-9_.-]{1,100}$'),
  branch text,
  connected_by uuid not null references auth.users(id) on delete restrict,
  status text not null default 'active' check (status in ('active','disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id),
  foreign key (workspace_id, project_id)
    references public.sumaf_projects(workspace_id, id) on delete cascade
);

create index if not exists sumaf_git_sources_workspace_idx
  on public.sumaf_project_git_sources(workspace_id, status);

alter table public.sumaf_project_git_sources enable row level security;
drop policy if exists sumaf_git_sources_member_read on public.sumaf_project_git_sources;
create policy sumaf_git_sources_member_read on public.sumaf_project_git_sources
for select to authenticated using (public.sumaf_is_active_member(workspace_id));

revoke insert, update, delete on public.sumaf_project_git_sources from anon, authenticated;
grant select on public.sumaf_project_git_sources to authenticated;
grant all on public.sumaf_project_git_sources to service_role;
