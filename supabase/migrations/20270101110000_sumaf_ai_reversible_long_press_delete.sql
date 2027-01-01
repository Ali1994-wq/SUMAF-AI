-- Reversible deletion for conversations and projects. Records remain stored; no child rows are deleted.
alter table sumaf_ai.conversations add column if not exists deleted_at timestamptz;
alter table sumaf_ai.projects add column if not exists deleted_at timestamptz;

create index if not exists conversations_user_active_updated_idx
  on sumaf_ai.conversations(user_id, updated_at desc) where deleted_at is null;
create index if not exists projects_workspace_active_created_idx
  on sumaf_ai.projects(workspace_id, created_at) where deleted_at is null;

create or replace function sumaf_ai.manage_deleted_item(
  p_kind text,
  p_id uuid,
  p_restore boolean default false
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_user_id uuid := auth.uid(); v_workspace_id uuid;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;

  if p_kind = 'conversation' then
    update sumaf_ai.conversations
       set deleted_at = case when p_restore then null else coalesce(deleted_at, now()) end
     where id = p_id and user_id = v_user_id
       and ((p_restore and deleted_at is not null) or (not p_restore and deleted_at is null));
    return found;
  elsif p_kind = 'project' then
    select workspace_id into v_workspace_id
      from sumaf_ai.projects where id = p_id and deleted_at is null;
    if p_restore then
      select workspace_id into v_workspace_id
        from sumaf_ai.projects where id = p_id and deleted_at is not null;
    end if;
    if v_workspace_id is null or not exists (
      select 1 from sumaf_ai.memberships m
       where m.workspace_id = v_workspace_id and m.user_id = v_user_id
         and m.status = 'active' and m.role in ('owner','admin')
    ) then raise exception 'PROJECT_DELETE_FORBIDDEN'; end if;
    update sumaf_ai.projects
       set deleted_at = case when p_restore then null else coalesce(deleted_at, now()) end
     where id = p_id and workspace_id = v_workspace_id
       and ((p_restore and deleted_at is not null) or (not p_restore and deleted_at is null));
    return found;
  else
    raise exception 'INVALID_ITEM_KIND';
  end if;
end;
$$;

revoke all on function sumaf_ai.manage_deleted_item(text,uuid,boolean) from public, anon;
grant execute on function sumaf_ai.manage_deleted_item(text,uuid,boolean) to authenticated;
