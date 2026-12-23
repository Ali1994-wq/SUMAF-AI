-- Workspace-scoped membership and integration credential authorization.
-- Existing membership rows are assigned only to the workspace they own; ambiguous rows abort.
alter table sumaf_ai.memberships add column if not exists workspace_id uuid;

do $$
declare v_workspace_count integer;
begin
  select count(*) into v_workspace_count from sumaf_ai.workspaces;
  update sumaf_ai.memberships m
     set workspace_id = w.id
    from sumaf_ai.workspaces w
   where m.workspace_id is null and w.created_by = m.user_id;
  if v_workspace_count = 1 then
    update sumaf_ai.memberships
       set workspace_id = (select id from sumaf_ai.workspaces order by created_at asc limit 1)
     where workspace_id is null;
  end if;
  if exists(select 1 from sumaf_ai.memberships where workspace_id is null) then
    raise exception 'MEMBERSHIP_WORKSPACE_BACKFILL_REQUIRED';
  end if;
end $$;

alter table sumaf_ai.memberships alter column workspace_id set not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='sumaf_ai.memberships'::regclass and conname='memberships_workspace_id_fkey') then
    alter table sumaf_ai.memberships add constraint memberships_workspace_id_fkey
      foreign key (workspace_id) references sumaf_ai.workspaces(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='sumaf_ai.memberships'::regclass and conname='memberships_user_workspace_key') then
    alter table sumaf_ai.memberships add constraint memberships_user_workspace_key unique(user_id,workspace_id);
  end if;
end $$;

create index if not exists memberships_workspace_user_status_idx
  on sumaf_ai.memberships(workspace_id,user_id,status);

drop policy if exists sumaf_workspaces_member_read on sumaf_ai.workspaces;
create policy sumaf_workspaces_member_read on sumaf_ai.workspaces
  for select to authenticated
  using (exists (
    select 1 from sumaf_ai.memberships m
     where m.workspace_id = workspaces.id
       and m.user_id = (select auth.uid())
       and m.status = 'active'
  ));

drop policy if exists sumaf_workspaces_admin_update on sumaf_ai.workspaces;
create policy sumaf_workspaces_admin_update on sumaf_ai.workspaces
  for update to authenticated
  using (exists (
    select 1 from sumaf_ai.memberships m
     where m.workspace_id = workspaces.id
       and m.user_id = (select auth.uid())
       and m.status = 'active'
       and m.role in ('owner','admin')
  ))
  with check (exists (
    select 1 from sumaf_ai.memberships m
     where m.workspace_id = workspaces.id
       and m.user_id = (select auth.uid())
       and m.status = 'active'
       and m.role in ('owner','admin')
  ));

drop policy if exists "sumaf integration connections owner read" on sumaf_ai.integration_connections;
create policy "sumaf integration connections owner read" on sumaf_ai.integration_connections
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from sumaf_ai.memberships m
       where m.workspace_id = integration_connections.workspace_id
         and m.user_id = (select auth.uid())
         and m.status = 'active'
    )
  );

create or replace function sumaf_ai.store_integration_secret(
  p_workspace_id uuid, p_user_id uuid, p_provider text, p_secret text,
  p_account_label text, p_scopes text[] default '{}'::text[]
) returns uuid
language plpgsql security definer
set search_path to 'pg_catalog','sumaf_ai','vault'
as $function$
declare v_secret_id uuid; v_name text;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;
  if p_secret is null or length(p_secret)<8 or length(p_secret)>8192 then
    raise exception 'INVALID_SECRET';
  end if;
  if p_provider not in ('supabase','github','vercel','cloudflare','stripe','openai','openrouter','huggingface','notion','slack','discord','dropbox','figma','gitlab','bitbucket','linear','google_drive','onedrive','canva','airtable','asana','jira') then
    raise exception 'UNSUPPORTED_PROVIDER';
  end if;
  if not exists(
    select 1 from sumaf_ai.memberships m
     where m.user_id=p_user_id and m.workspace_id=p_workspace_id and m.status='active'
  ) then raise exception 'WORKSPACE_FORBIDDEN'; end if;

  v_name := 'sumaf-ai:'||p_user_id::text||':'||p_workspace_id::text||':'||p_provider;
  select secret_id into v_secret_id from sumaf_ai.integration_connections
   where workspace_id=p_workspace_id and user_id=p_user_id and provider=p_provider for update;
  if v_secret_id is null then
    v_secret_id := vault.create_secret(p_secret,v_name,'Encrypted credential for SUMAF AI integration '||p_provider,null);
  else
    perform vault.update_secret(v_secret_id,p_secret,v_name,'Encrypted credential for SUMAF AI integration '||p_provider,null);
  end if;
  insert into sumaf_ai.integration_connections(workspace_id,user_id,provider,status,account_label,scopes,secret_id,last_verified_at,updated_at)
  values(p_workspace_id,p_user_id,p_provider,'connected',nullif(left(coalesce(p_account_label,''),160),''),coalesce(p_scopes,'{}'::text[]),v_secret_id,now(),now())
  on conflict(workspace_id,user_id,provider) do update
    set status='connected',account_label=excluded.account_label,scopes=excluded.scopes,
        secret_id=excluded.secret_id,last_verified_at=now(),updated_at=now();
  return v_secret_id;
end;
$function$;

create or replace function sumaf_ai.delete_integration_secret(
  p_workspace_id uuid, p_user_id uuid, p_provider text
) returns boolean
language plpgsql security definer
set search_path to 'pg_catalog','sumaf_ai','vault'
as $function$
declare v_secret_id uuid;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;
  if not exists(
    select 1 from sumaf_ai.memberships m
     where m.user_id=p_user_id and m.workspace_id=p_workspace_id and m.status='active'
  ) then raise exception 'WORKSPACE_FORBIDDEN'; end if;
  select secret_id into v_secret_id from sumaf_ai.integration_connections
   where workspace_id=p_workspace_id and user_id=p_user_id and provider=p_provider for update;
  if v_secret_id is not null then delete from vault.secrets where id=v_secret_id; end if;
  delete from sumaf_ai.integration_connections
   where workspace_id=p_workspace_id and user_id=p_user_id and provider=p_provider;
  return true;
end;
$function$;
