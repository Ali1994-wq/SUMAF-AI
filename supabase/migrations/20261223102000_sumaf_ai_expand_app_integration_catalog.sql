alter table sumaf_ai.integration_connections drop constraint if exists integration_connections_provider_check;
alter table sumaf_ai.integration_connections add constraint integration_connections_provider_check
check (provider in ('supabase','github','vercel','cloudflare','stripe','openai','openrouter','huggingface','notion','slack','discord','dropbox','figma','gitlab','bitbucket','linear','google_drive','onedrive','canva','airtable','asana','jira'));

create or replace function sumaf_ai.store_integration_secret(
  p_workspace_id uuid,p_user_id uuid,p_provider text,p_secret text,p_account_label text,p_scopes text[] default '{}'::text[]
) returns uuid language plpgsql security definer set search_path=pg_catalog,sumaf_ai,vault as $$
declare v_secret_id uuid; v_name text;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if p_secret is null or length(p_secret)<8 or length(p_secret)>8192 then raise exception 'INVALID_SECRET'; end if;
  if p_provider not in ('supabase','github','vercel','cloudflare','stripe','openai','openrouter','huggingface','notion','slack','discord','dropbox','figma','gitlab','bitbucket','linear','google_drive','onedrive','canva','airtable','asana','jira') then raise exception 'UNSUPPORTED_PROVIDER'; end if;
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
