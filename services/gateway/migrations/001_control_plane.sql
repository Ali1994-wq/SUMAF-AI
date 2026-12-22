-- SUMAF AI standalone control-plane schema.
-- Apply with Supabase CLI or an equivalent PostgreSQL migration runner.
create extension if not exists pgcrypto;

create table if not exists public.sumaf_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.sumaf_memberships (
  workspace_id uuid not null references public.sumaf_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','member')),
  status text not null default 'active' check (status in ('active','suspended','invited')),
  capabilities text[] not null default array['project.read','git.read']::text[],
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.sumaf_projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.sumaf_workspaces(id) on delete cascade,
  name text not null check (length(name) between 1 and 160),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create table if not exists public.sumaf_tasks (
  id text primary key check (length(id) between 1 and 128),
  workspace_id uuid not null references public.sumaf_workspaces(id) on delete cascade,
  project_id uuid,
  user_id uuid not null references auth.users(id) on delete restrict,
  kind text not null check (kind in ('question','repository_analysis','code_review','code_change','test','build','deployment')),
  state text not null check (state in ('queued','awaiting_approval','claimed','running','completed','failed','cancelled')),
  input jsonb not null default '{}'::jsonb,
  requested_capabilities text[] not null default '{}'::text[],
  trace_id text not null,
  idempotency_key text not null,
  payload_digest text not null check (payload_digest ~ '^[a-f0-9]{64}$'),
  approval_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, idempotency_key),
  foreign key (workspace_id, project_id) references public.sumaf_projects(workspace_id, id) on delete set null
);

create table if not exists public.sumaf_approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.sumaf_workspaces(id) on delete cascade,
  task_id text not null references public.sumaf_tasks(id) on delete cascade,
  proposal_digest text not null check (proposal_digest ~ '^[a-f0-9]{64}$'),
  action text not null,
  scope jsonb not null default '{}'::jsonb,
  policy_version text not null default '1.0',
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired')),
  requested_by uuid not null references auth.users(id) on delete restrict,
  decided_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.sumaf_tasks
  drop constraint if exists sumaf_tasks_approval_id_fkey;
alter table public.sumaf_tasks
  add constraint sumaf_tasks_approval_id_fkey
  foreign key (approval_id) references public.sumaf_approvals(id) on delete set null;

create table if not exists public.sumaf_task_events (
  id bigint generated always as identity primary key,
  task_id text not null references public.sumaf_tasks(id) on delete cascade,
  sequence bigint not null check (sequence > 0),
  event_type text not null,
  data jsonb not null default '{}'::jsonb,
  trace_id text not null,
  occurred_at timestamptz not null default now(),
  unique (task_id, sequence)
);

create table if not exists public.sumaf_audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.sumaf_workspaces(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  resource_type text not null,
  resource_id text not null,
  trace_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists sumaf_tasks_workspace_created_idx on public.sumaf_tasks(workspace_id, created_at desc);
create index if not exists sumaf_task_events_task_sequence_idx on public.sumaf_task_events(task_id, sequence);
create index if not exists sumaf_approvals_workspace_status_idx on public.sumaf_approvals(workspace_id, status, expires_at);
create index if not exists sumaf_audit_workspace_created_idx on public.sumaf_audit_events(workspace_id, created_at desc);

create or replace function public.sumaf_is_active_member(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.sumaf_memberships m
    where m.workspace_id = target_workspace
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

alter table public.sumaf_workspaces enable row level security;
alter table public.sumaf_memberships enable row level security;
alter table public.sumaf_projects enable row level security;
alter table public.sumaf_tasks enable row level security;
alter table public.sumaf_approvals enable row level security;
alter table public.sumaf_task_events enable row level security;
alter table public.sumaf_audit_events enable row level security;

drop policy if exists sumaf_workspace_member_read on public.sumaf_workspaces;
create policy sumaf_workspace_member_read on public.sumaf_workspaces
for select to authenticated using (public.sumaf_is_active_member(id));

drop policy if exists sumaf_membership_workspace_read on public.sumaf_memberships;
create policy sumaf_membership_workspace_read on public.sumaf_memberships
for select to authenticated using (public.sumaf_is_active_member(workspace_id));

drop policy if exists sumaf_projects_member_read on public.sumaf_projects;
create policy sumaf_projects_member_read on public.sumaf_projects
for select to authenticated using (public.sumaf_is_active_member(workspace_id));

drop policy if exists sumaf_tasks_member_read on public.sumaf_tasks;
create policy sumaf_tasks_member_read on public.sumaf_tasks
for select to authenticated using (public.sumaf_is_active_member(workspace_id));

drop policy if exists sumaf_approvals_member_read on public.sumaf_approvals;
create policy sumaf_approvals_member_read on public.sumaf_approvals
for select to authenticated using (public.sumaf_is_active_member(workspace_id));

drop policy if exists sumaf_task_events_member_read on public.sumaf_task_events;
create policy sumaf_task_events_member_read on public.sumaf_task_events
for select to authenticated using (
  exists (
    select 1 from public.sumaf_tasks t
    where t.id = sumaf_task_events.task_id
      and public.sumaf_is_active_member(t.workspace_id)
  )
);

drop policy if exists sumaf_audit_member_read on public.sumaf_audit_events;
create policy sumaf_audit_member_read on public.sumaf_audit_events
for select to authenticated using (public.sumaf_is_active_member(workspace_id));

revoke insert, update, delete on public.sumaf_workspaces, public.sumaf_memberships,
  public.sumaf_projects, public.sumaf_tasks, public.sumaf_approvals,
  public.sumaf_task_events, public.sumaf_audit_events from anon, authenticated;
grant select on public.sumaf_workspaces, public.sumaf_memberships,
  public.sumaf_projects, public.sumaf_tasks, public.sumaf_approvals,
  public.sumaf_task_events, public.sumaf_audit_events to authenticated;
grant all on public.sumaf_workspaces, public.sumaf_memberships,
  public.sumaf_projects, public.sumaf_tasks, public.sumaf_approvals,
  public.sumaf_task_events, public.sumaf_audit_events to service_role;
grant usage, select on all sequences in schema public to service_role;

create or replace function public.sumaf_create_task(
  p_user_id uuid,
  p_workspace_id uuid,
  p_task jsonb,
  p_payload_digest text,
  p_initial_state text,
  p_requires_approval boolean,
  p_trace_id text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_task public.sumaf_tasks%rowtype;
  v_approval_id uuid;
begin
  if p_initial_state not in ('queued','awaiting_approval') then
    raise exception 'INVALID_INITIAL_STATE';
  end if;
  if p_requires_approval <> (p_initial_state = 'awaiting_approval') then
    raise exception 'INVALID_APPROVAL_STATE';
  end if;
  if p_requires_approval then v_approval_id := gen_random_uuid(); end if;

  insert into public.sumaf_tasks (
    id, workspace_id, project_id, user_id, kind, state, input,
    requested_capabilities, trace_id, idempotency_key, payload_digest, approval_id
  ) values (
    p_task->>'taskId', p_workspace_id, nullif(p_task->>'projectId','')::uuid,
    p_user_id, p_task->>'kind', p_initial_state, coalesce(p_task->'input','{}'::jsonb),
    array(select jsonb_array_elements_text(coalesce(p_task->'requestedCapabilities','[]'::jsonb))),
    p_trace_id, p_task->>'idempotencyKey', p_payload_digest, null
  )
  on conflict (workspace_id, idempotency_key) do nothing
  returning * into v_task;

  if not found then
    select * into v_task from public.sumaf_tasks
    where workspace_id = p_workspace_id and idempotency_key = p_task->>'idempotencyKey';
    if v_task.payload_digest <> p_payload_digest then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return to_jsonb(v_task);
  end if;

  if p_requires_approval then
    insert into public.sumaf_approvals (
      id, workspace_id, task_id, proposal_digest, action, scope,
      requested_by, expires_at
    ) values (
      v_approval_id, p_workspace_id, v_task.id, p_payload_digest,
      'task:' || v_task.kind,
      jsonb_build_object('projectId', v_task.project_id, 'capabilities', v_task.requested_capabilities),
      p_user_id, now() + interval '24 hours'
    );
    update public.sumaf_tasks set approval_id = v_approval_id
    where id = v_task.id
    returning * into v_task;
  end if;

  insert into public.sumaf_task_events(task_id, sequence, event_type, data, trace_id)
  values (
    v_task.id, 1, 'task.created',
    jsonb_build_object('state', v_task.state, 'kind', v_task.kind, 'approvalId', v_approval_id),
    p_trace_id
  );

  insert into public.sumaf_audit_events(workspace_id, actor_id, action, resource_type, resource_id, trace_id, metadata)
  values (
    p_workspace_id, p_user_id, 'task.created', 'task', v_task.id, p_trace_id,
    jsonb_build_object('kind', v_task.kind, 'state', v_task.state, 'requiresApproval', p_requires_approval)
  );

  return to_jsonb(v_task);
end;
$$;

create or replace function public.sumaf_decide_approval(
  p_approval_id uuid,
  p_user_id uuid,
  p_decision text,
  p_proposal_digest text,
  p_trace_id text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_approval public.sumaf_approvals%rowtype;
  v_task public.sumaf_tasks%rowtype;
  v_sequence bigint;
begin
  if p_decision not in ('approved','rejected') then raise exception 'INVALID_DECISION'; end if;
  select * into v_approval from public.sumaf_approvals where id = p_approval_id for update;
  if not found or v_approval.status <> 'pending'
     or v_approval.expires_at <= now()
     or v_approval.proposal_digest <> p_proposal_digest then
    raise exception 'APPROVAL_CONFLICT';
  end if;

  update public.sumaf_approvals
  set status = p_decision, decided_by = p_user_id, decided_at = now()
  where id = p_approval_id
  returning * into v_approval;

  update public.sumaf_tasks
  set state = case when p_decision = 'approved' then 'queued' else 'cancelled' end,
      updated_at = now()
  where id = v_approval.task_id
  returning * into v_task;

  select coalesce(max(sequence),0) + 1 into v_sequence
  from public.sumaf_task_events where task_id = v_task.id;

  insert into public.sumaf_task_events(task_id, sequence, event_type, data, trace_id)
  values (
    v_task.id, v_sequence, 'approval.decided',
    jsonb_build_object('decision', p_decision, 'approvalId', p_approval_id, 'state', v_task.state),
    p_trace_id
  );

  insert into public.sumaf_audit_events(workspace_id, actor_id, action, resource_type, resource_id, trace_id, metadata)
  values (
    v_approval.workspace_id, p_user_id, 'approval.' || p_decision, 'approval', p_approval_id::text, p_trace_id,
    jsonb_build_object('taskId', v_task.id, 'proposalDigest', p_proposal_digest)
  );

  return jsonb_build_object('id', v_approval.id, 'status', v_approval.status, 'taskId', v_task.id, 'taskState', v_task.state);
end;
$$;

revoke all on function public.sumaf_create_task(uuid,uuid,jsonb,text,text,boolean,text) from public, anon, authenticated;
revoke all on function public.sumaf_decide_approval(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.sumaf_create_task(uuid,uuid,jsonb,text,text,boolean,text) to service_role;
grant execute on function public.sumaf_decide_approval(uuid,uuid,text,text,text) to service_role;
revoke all on function public.sumaf_is_active_member(uuid) from public, anon;
grant execute on function public.sumaf_is_active_member(uuid) to authenticated, service_role;


create or replace function public.sumaf_create_workspace(
  p_user_id uuid,
  p_name text,
  p_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_workspace public.sumaf_workspaces%rowtype;
begin
  if length(trim(p_name)) not between 1 and 120
     or p_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception 'INVALID_WORKSPACE_INPUT';
  end if;

  insert into public.sumaf_workspaces(name, slug, created_by)
  values (trim(p_name), p_slug, p_user_id)
  returning * into v_workspace;

  insert into public.sumaf_memberships(workspace_id, user_id, role, status, capabilities)
  values (
    v_workspace.id, p_user_id, 'owner', 'active',
    array['project.read','project.write','git.read','git.write','terminal.execute','network.access','secret.read','artifact.publish','deployment.execute']::text[]
  );

  insert into public.sumaf_audit_events(workspace_id, actor_id, action, resource_type, resource_id, trace_id, metadata)
  values (v_workspace.id, p_user_id, 'workspace.created', 'workspace', v_workspace.id::text, 'workspace-bootstrap', '{}'::jsonb);

  return to_jsonb(v_workspace);
end;
$$;

revoke all on function public.sumaf_create_workspace(uuid,text,text) from public, anon, authenticated;
grant execute on function public.sumaf_create_workspace(uuid,text,text) to service_role;
