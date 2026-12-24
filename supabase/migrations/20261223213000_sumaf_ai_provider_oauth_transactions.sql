-- OAuth authorization transactions and refresh-token storage for provider Connect.
alter table sumaf_ai.integration_connections drop constraint if exists integration_connections_provider_check;
alter table sumaf_ai.integration_connections add constraint integration_connections_provider_check
check (provider in ('supabase','github','vercel','cloudflare','stripe','openai','openrouter','huggingface','notion','slack','discord','dropbox','figma','gitlab','bitbucket','linear','google_drive','onedrive','canva','airtable','asana','jira','zoom','spotify'));
create table if not exists sumaf_ai.oauth_transactions (
  id uuid primary key default gen_random_uuid(),
  state_hash text not null unique,
  provider text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references sumaf_ai.workspaces(id) on delete cascade,
  code_verifier text not null,
  redirect_uri text not null,
  frontend_origin text not null,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists oauth_transactions_expiry_idx on sumaf_ai.oauth_transactions(expires_at);
alter table sumaf_ai.oauth_transactions enable row level security;
revoke all on sumaf_ai.oauth_transactions from anon, authenticated;
grant all on sumaf_ai.oauth_transactions to service_role;

alter table sumaf_ai.integration_connections
  add column if not exists oauth_refresh_secret_id uuid,
  add column if not exists token_expires_at timestamptz,
  add column if not exists auth_type text;

create or replace function sumaf_ai.store_oauth_tokens(
  p_workspace_id uuid, p_user_id uuid, p_provider text, p_access_token text,
  p_refresh_token text, p_account_label text, p_scopes text[], p_expires_at timestamptz
) returns uuid
language plpgsql security definer
set search_path to 'pg_catalog','sumaf_ai','vault'
as $$
declare v_access_id uuid; v_refresh_id uuid; v_name text;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;
  if p_access_token is null or length(p_access_token)<8 or length(p_access_token)>8192 then
    raise exception 'INVALID_ACCESS_TOKEN';
  end if;
  if p_provider not in ('github','google_drive','onedrive','slack','discord','notion','dropbox','figma','zoom','spotify','twitch','vercel','cloudflare') then
    raise exception 'UNSUPPORTED_OAUTH_PROVIDER';
  end if;
  if not exists(select 1 from sumaf_ai.memberships m where m.user_id=p_user_id and m.workspace_id=p_workspace_id and m.status='active') then
    raise exception 'WORKSPACE_FORBIDDEN';
  end if;
  v_name := 'sumaf-ai:'||p_user_id::text||':'||p_workspace_id::text||':'||p_provider;
  select secret_id,oauth_refresh_secret_id into v_access_id,v_refresh_id
    from sumaf_ai.integration_connections
   where workspace_id=p_workspace_id and user_id=p_user_id and provider=p_provider for update;
  if v_access_id is null then v_access_id := vault.create_secret(p_access_token,v_name,'OAuth access token for SUMAF AI '||p_provider,null);
  else perform vault.update_secret(v_access_id,p_access_token,v_name,'OAuth access token for SUMAF AI '||p_provider,null); end if;
  if p_refresh_token is not null and length(p_refresh_token)>=8 then
    if v_refresh_id is null then v_refresh_id := vault.create_secret(p_refresh_token,v_name||':refresh','OAuth refresh token for SUMAF AI '||p_provider,null);
    else perform vault.update_secret(v_refresh_id,p_refresh_token,v_name||':refresh','OAuth refresh token for SUMAF AI '||p_provider,null); end if;
  end if;
  insert into sumaf_ai.integration_connections(workspace_id,user_id,provider,status,account_label,scopes,secret_id,oauth_refresh_secret_id,token_expires_at,auth_type,last_verified_at,updated_at)
  values(p_workspace_id,p_user_id,p_provider,'connected',nullif(left(coalesce(p_account_label,''),160),''),coalesce(p_scopes,'{}'::text[]),v_access_id,v_refresh_id,p_expires_at,'oauth',now(),now())
  on conflict(workspace_id,user_id,provider) do update set
    status='connected',account_label=excluded.account_label,scopes=excluded.scopes,secret_id=excluded.secret_id,
    oauth_refresh_secret_id=coalesce(excluded.oauth_refresh_secret_id,sumaf_ai.integration_connections.oauth_refresh_secret_id),
    token_expires_at=excluded.token_expires_at,auth_type='oauth',last_verified_at=now(),updated_at=now();
  return v_access_id;
end; $$;

create or replace function sumaf_ai.read_oauth_refresh_secret(p_workspace_id uuid,p_user_id uuid,p_provider text)
returns text language plpgsql security definer set search_path to 'pg_catalog','sumaf_ai','vault' as $$
declare v_id uuid; v_secret text;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select oauth_refresh_secret_id into v_id from sumaf_ai.integration_connections
   where workspace_id=p_workspace_id and user_id=p_user_id and provider=p_provider and auth_type='oauth';
  if v_id is null then return null; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where id=v_id;
  return v_secret;
end; $$;
