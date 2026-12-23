-- Encrypted per-user integration credentials and server-only Vault access.
create table if not exists sumaf_ai.integration_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references sumaf_ai.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('supabase','github','vercel','cloudflare','stripe','openai','openrouter','huggingface','notion','slack','discord','dropbox','figma','gitlab','bitbucket','linear')),
  status text not null default 'connected' check (status in ('connected','error','disconnected')),
  account_label text,
  scopes text[] not null default '{}'::text[],
  secret_id uuid,
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id,user_id,provider)
);
create index if not exists integration_connections_user_workspace_idx on sumaf_ai.integration_connections(user_id,workspace_id,status);
alter table sumaf_ai.integration_connections enable row level security;
drop policy if exists "sumaf integration connections owner read" on sumaf_ai.integration_connections;
create policy "sumaf integration connections owner read" on sumaf_ai.integration_connections for select to authenticated
using (user_id=(select auth.uid()) and exists(select 1 from sumaf_ai.memberships m where m.user_id=(select auth.uid()) and m.status='active'));
revoke all on sumaf_ai.integration_connections from anon,authenticated;
grant select on sumaf_ai.integration_connections to authenticated;
grant all on sumaf_ai.integration_connections to service_role;

create or replace function sumaf_ai.store_integration_secret(p_workspace_id uuid,p_user_id uuid,p_provider text,p_secret text,p_account_label text,p_scopes text[] default '{}'::text[])
returns uuid language plpgsql security definer set search_path=pg_catalog,sumaf_ai,vault as $$
declare v_secret_id uuid; v_name text;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if p_secret is null or length(p_secret)<8 or length(p_secret)>8192 then raise exception 'INVALID_SECRET'; end if;
  if p_provider not in ('supabase','github','vercel','cloudflare','stripe','openai','openrouter','huggingface','notion','slack','discord','dropbox','figma','gitlab','bitbucket','linear') then raise exception 'UNSUPPORTED_PROVIDER'; end if;
  if not exists(select 1 from sumaf_ai.memberships m where m.user_id=p_user_id and m.status='active') or not exists(select 1 from sumaf_ai.workspaces w where w.id=p_workspace_id) then raise exception 'WORKSPACE_FORBIDDEN'; end if;
  v_name := 'sumaf-ai:'||p_user_id::text||':'||p_workspace_id::text||':'||p_provider;
  select secret_id into v_secret_id from sumaf_ai.integration_connections where workspace_id=p_workspace_id and user_id=p_user_id and provider=p_provider for update;
  if v_secret_id is null then v_secret_id := vault.create_secret(p_secret,v_name,'Encrypted credential for SUMAF AI integration '||p_provider,null);
  else perform vault.update_secret(v_secret_id,p_secret,v_name,'Encrypted credential for SUMAF AI integration '||p_provider,null); end if;
  insert into sumaf_ai.integration_connections(workspace_id,user_id,provider,status,account_label,scopes,secret_id,last_verified_at,updated_at)
  values(p_workspace_id,p_user_id,p_provider,'connected',nullif(left(coalesce(p_account_label,''),160),''),coalesce(p_scopes,'{}'::text[]),v_secret_id,now(),now())
  on conflict(workspace_id,user_id,provider) do update set status='connected',account_label=excluded.account_label,scopes=excluded.scopes,secret_id=excluded.secret_id,last_verified_at=now(),updated_at=now();
  return v_secret_id;
end; $$;

create or replace function sumaf_ai.read_integration_secret(p_workspace_id uuid,p_user_id uuid,p_provider text)
returns text language plpgsql security definer set search_path=pg_catalog,sumaf_ai,vault as $$
declare v_secret text;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select d.decrypted_secret into v_secret from sumaf_ai.integration_connections c join vault.decrypted_secrets d on d.id=c.secret_id
  where c.workspace_id=p_workspace_id and c.user_id=p_user_id and c.provider=p_provider and c.status='connected';
  return v_secret;
end; $$;

create or replace function sumaf_ai.delete_integration_secret(p_workspace_id uuid,p_user_id uuid,p_provider text)
returns boolean language plpgsql security definer set search_path=pg_catalog,sumaf_ai,vault as $$
declare v_secret_id uuid;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select secret_id into v_secret_id from sumaf_ai.integration_connections where workspace_id=p_workspace_id and user_id=p_user_id and provider=p_provider for update;
  if v_secret_id is not null then delete from vault.secrets where id=v_secret_id; end if;
  delete from sumaf_ai.integration_connections where workspace_id=p_workspace_id and user_id=p_user_id and provider=p_provider;
  return true;
end; $$;

revoke all on function sumaf_ai.store_integration_secret(uuid,uuid,text,text,text,text[]) from public,anon,authenticated;
revoke all on function sumaf_ai.read_integration_secret(uuid,uuid,text) from public,anon,authenticated;
revoke all on function sumaf_ai.delete_integration_secret(uuid,uuid,text) from public,anon,authenticated;
grant execute on function sumaf_ai.store_integration_secret(uuid,uuid,text,text,text,text[]) to service_role;
grant execute on function sumaf_ai.read_integration_secret(uuid,uuid,text) to service_role;
grant execute on function sumaf_ai.delete_integration_secret(uuid,uuid,text) to service_role;
