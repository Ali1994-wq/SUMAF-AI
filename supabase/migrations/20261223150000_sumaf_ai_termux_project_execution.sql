-- SUMAF AI Termux project execution contract.
-- Project roots are created locally under the worker's fixed workspaces directory.
-- The model never supplies an absolute path or approval flag.

alter table sumaf_ai.tool_invocations
  drop constraint if exists tool_invocations_tool_name_check;
alter table sumaf_ai.tool_invocations
  add constraint tool_invocations_tool_name_check
  check (tool_name = any(array[
    'web_search','map_lookup','queue_task','list_projects','runtime_status',
    'list_integrations','search_project_context','mcp_list_tools','mcp_call_tool',
    'integration_api_request'
  ]::text[]));

insert into sumaf_ai.command_allowlist
  (command_pattern, platform, working_directory_scope, network_required, enabled)
values
  ('workspace_operation', 'linux', 'project_root', false, true),
  ('project_command', 'linux', 'project_root', true, true)
on conflict (command_pattern) do update
set working_directory_scope = excluded.working_directory_scope,
    network_required = excluded.network_required,
    enabled = true;

create or replace function sumaf_ai.claim_worker_task(
  p_worker_id uuid,
  p_workspace_id uuid,
  p_lease_hash text
) returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  v_task sumaf_ai.tasks%rowtype;
  v_worker sumaf_ai.worker_credentials%rowtype;
  v_command text;
  v_run sumaf_ai.execution_runs%rowtype;
  v_agent jsonb;
  v_files jsonb := '[]'::jsonb;
  v_file_count integer := 0;
  v_file_bytes bigint := 0;
  v_authorized boolean := false;
begin
  select * into v_worker from sumaf_ai.worker_credentials
  where id=p_worker_id and workspace_id=p_workspace_id and status='active'
    and (expires_at is null or expires_at>now())
    and scopes @> array['claim']::text[];
  if not found then raise exception 'WORKER_NOT_AUTHORIZED' using errcode='42501'; end if;

  update sumaf_ai.execution_runs r
  set status='failed', stderr='WORKER_LEASE_EXPIRED',
      metadata=coalesce(r.metadata,'{}'::jsonb)||jsonb_build_object('lease_expired',true),
      finished_at=now()
  from sumaf_ai.tasks t
  where r.task_id=t.id and r.status='running' and t.status='running'
    and t.workspace_id=p_workspace_id and t.lease_expires_at<=now();

  update sumaf_ai.tasks t
  set status=case when t.retry_count<t.max_retries then 'queued' else 'escalated' end,
      retry_count=t.retry_count+1, lease_token_hash=null, lease_expires_at=null,
      claimed_by_worker_id=null,
      escalation_reason=case when t.retry_count>=t.max_retries
        then 'WORKER_LEASE_EXPIRED_MAX_RETRIES' else t.escalation_reason end,
      updated_at=now()
  where t.workspace_id=p_workspace_id and t.status='running' and t.lease_expires_at<=now();

  select t.* into v_task
  from sumaf_ai.tasks t
  where t.workspace_id=p_workspace_id and t.status='queued'
    and (
      t.execution_mode in ('read_only','plan_diff')
      or (
        t.execution_mode='scoped_write'
        and exists (
          select 1 from sumaf_ai.approvals a
          where a.task_id=t.id and a.decision='approved'
        )
      )
    )
    and t.task_type in (
      'analysis','data_analysis','device_info','code_review',
      'workspace_operation','workspace_destructive','project_command'
    )
  order by t.created_at asc
  for update skip locked
  limit 1;

  if not found then return jsonb_build_object('claimed',false); end if;

  v_command := case
    when v_task.task_type='code_review' then 'static_code_review'
    when v_task.task_type='data_analysis' then 'static_data_profile'
    when v_task.task_type='device_info' then
      case v_task.input_context->>'command'
        when 'pwd' then 'pwd'
        when 'node_version' then 'node_version'
        when 'python_version' then 'python_version'
        when 'git_version' then 'git_version'
        else 'invalid_device_command'
      end
    when v_task.task_type in ('workspace_operation','workspace_destructive') then 'workspace_operation'
    when v_task.task_type='project_command' then 'project_command'
    else 'static_analysis'
  end;

  if v_command in ('workspace_operation','project_command') and v_task.project_id is null then
    update sumaf_ai.tasks set status='escalated',
      escalation_reason='PROJECT_ID_REQUIRED_FOR_LOCAL_EXECUTION', updated_at=now()
    where id=v_task.id;
    return jsonb_build_object('claimed',false,'rejected_task_id',v_task.id,
      'reason','PROJECT_ID_REQUIRED_FOR_LOCAL_EXECUTION');
  end if;

  v_authorized := v_task.execution_mode='scoped_write' and exists (
    select 1 from sumaf_ai.approvals a
    where a.task_id=v_task.id and a.decision='approved'
  );

  if not exists (
    select 1 from sumaf_ai.command_allowlist c
    where c.command_pattern=v_command
      and c.platform in ('linux','any')
      and c.enabled=true
      and (c.network_required=false or (v_command='project_command' and v_authorized))
      and (
        v_command not in ('workspace_operation','project_command')
        or c.working_directory_scope='project_root'
      )
  ) then
    update sumaf_ai.tasks set status='escalated',
      escalation_reason='COMMAND_NOT_ALLOWLISTED', updated_at=now()
    where id=v_task.id;
    insert into sumaf_ai.audit_events(event_type,resource_type,resource_id,details)
    values('task.execution_rejected','task',v_task.id::text,
      jsonb_build_object('reason','COMMAND_NOT_ALLOWLISTED','command_key',v_command));
    return jsonb_build_object('claimed',false,'rejected_task_id',v_task.id,
      'reason','COMMAND_NOT_ALLOWLISTED');
  end if;

  if v_task.project_id is not null then
    select count(*), coalesce(sum(octet_length(pf.content)),0)
      into v_file_count,v_file_bytes
    from sumaf_ai.project_files pf
    where pf.workspace_id=p_workspace_id and pf.project_id=v_task.project_id
      and pf.path !~* '(^|/)(\.git|\.ssh|\.aws|\.config|\.secrets|secrets|credentials|node_modules|\.env([^/]*)?)($|/)'
      and pf.path !~* '\.(pem|key|p12|pfx|jks|keystore)$';
    if v_file_count>200 or v_file_bytes>5242880 then
      update sumaf_ai.tasks set status='escalated',
        escalation_reason='PROJECT_SNAPSHOT_LIMIT_EXCEEDED', updated_at=now()
      where id=v_task.id;
      return jsonb_build_object('claimed',false,'rejected_task_id',v_task.id,
        'reason','PROJECT_SNAPSHOT_LIMIT_EXCEEDED','file_count',v_file_count,
        'file_bytes',v_file_bytes);
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
      'path',pf.path,'content',pf.content,'language',pf.language
    ) order by pf.path),'[]'::jsonb)
    into v_files
    from sumaf_ai.project_files pf
    where pf.workspace_id=p_workspace_id and pf.project_id=v_task.project_id
      and pf.path !~* '(^|/)(\.git|\.ssh|\.aws|\.config|\.secrets|secrets|credentials|node_modules|\.env([^/]*)?)($|/)'
      and pf.path !~* '\.(pem|key|p12|pfx|jks|keystore)$';
  end if;

  update sumaf_ai.tasks
  set status='running', claimed_by_worker_id=p_worker_id,
      lease_token_hash=p_lease_hash, lease_expires_at=now()+interval '10 minutes',
      started_at=coalesce(started_at,now()), updated_at=now()
  where id=v_task.id returning * into v_task;

  insert into sumaf_ai.execution_runs(
    workspace_id,task_id,worker_credential_id,attempt,status,command_key,command
  ) values (
    v_task.workspace_id,v_task.id,p_worker_id,v_task.retry_count+1,
    'running',v_command,'termux_project_executor'
  ) returning * into v_run;

  if v_task.assigned_agent_id is not null then
    select jsonb_build_object('id',a.id,'name',a.name,'agent_type',a.agent_type,
      'system_prompt',left(coalesce(a.system_prompt,''),4000),
      'model_provider',a.model_provider,'model_name',a.model_name)
    into v_agent
    from sumaf_ai.agents a
    where a.id=v_task.assigned_agent_id
      and a.workspace_id=p_workspace_id and a.status='active';
  end if;

  return jsonb_build_object(
    'claimed',true,
    'task',jsonb_build_object(
      'id',v_task.id,'title',v_task.title,'task_type',v_task.task_type,
      'execution_mode',v_task.execution_mode,'project_id',v_task.project_id,
      'input_context',v_task.input_context,'assigned_agent_id',v_task.assigned_agent_id
    ),
    'command_key',v_command,'execution_run_id',v_run.id,
    'execution_authorized',v_authorized,
    'files',v_files,'agent',v_agent
  );
end;
$function$;

create or replace function sumaf_ai.complete_worker_task(
  p_worker_id uuid,
  p_workspace_id uuid,
  p_task_id uuid,
  p_lease_hash text,
  p_status text,
  p_exit_code integer,
  p_stdout text,
  p_stderr text,
  p_tests jsonb,
  p_metadata jsonb,
  p_file_changes jsonb
) returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  v_task sumaf_ai.tasks%rowtype;
  v_run sumaf_ai.execution_runs%rowtype;
  v_change jsonb;
  v_path text;
  v_content text;
  v_deleted boolean;
  v_count integer := 0;
  v_total_bytes bigint := 0;
begin
  if p_status not in ('completed','failed') then
    raise exception 'INVALID_RUN_STATUS' using errcode='22023';
  end if;
  if not exists (
    select 1 from sumaf_ai.worker_credentials w
    where w.id=p_worker_id and w.workspace_id=p_workspace_id
      and w.status='active' and (w.expires_at is null or w.expires_at>now())
      and w.scopes @> array['complete']::text[]
  ) then raise exception 'WORKER_NOT_AUTHORIZED' using errcode='42501'; end if;

  select * into v_task from sumaf_ai.tasks t
  where t.id=p_task_id and t.workspace_id=p_workspace_id
    and t.status='running' and t.claimed_by_worker_id=p_worker_id
    and t.lease_token_hash=p_lease_hash and t.lease_expires_at>now()
  for update;
  if not found then raise exception 'TASK_LEASE_INVALID_OR_EXPIRED' using errcode='P0002'; end if;

  select * into v_run from sumaf_ai.execution_runs r
  where r.task_id=p_task_id and r.worker_credential_id=p_worker_id
    and r.status='running'
  order by r.created_at desc limit 1 for update;
  if not found then raise exception 'EXECUTION_RUN_NOT_FOUND' using errcode='P0002'; end if;

  if p_file_changes is not null then
    if jsonb_typeof(p_file_changes)<>'array' or jsonb_array_length(p_file_changes)>200 then
      raise exception 'INVALID_FILE_CHANGE_BATCH' using errcode='22023';
    end if;
    if jsonb_array_length(p_file_changes)>0 and v_task.project_id is null then
      raise exception 'PROJECT_ID_REQUIRED_FOR_FILE_SYNC' using errcode='22023';
    end if;
    if jsonb_array_length(p_file_changes)>0 and v_task.requested_by is null then
      raise exception 'TASK_REQUESTER_REQUIRED_FOR_FILE_SYNC' using errcode='22023';
    end if;
    if v_task.execution_mode='scoped_write' and not exists (
      select 1 from sumaf_ai.approvals a where a.task_id=v_task.id and a.decision='approved'
    ) then raise exception 'APPROVAL_REQUIRED_FOR_SCOPED_WRITE' using errcode='42501'; end if;

    for v_change in select value from jsonb_array_elements(p_file_changes)
    loop
      v_count:=v_count+1;
      v_path:=v_change->>'path';
      v_deleted:=coalesce((v_change->>'deleted')::boolean,false);
      if v_path is null or length(v_path)<1 or length(v_path)>240
        or v_path like '/%' or v_path like '%\\%'
        or v_path ~ '(^|/)\.\.(/|$)' or v_path ~ '(^|/)\.(/|$)'
        or v_path ~* '(^|/)(\.git|\.ssh|\.aws|\.config|\.secrets|secrets|credentials|node_modules|\.env([^/]*)?)($|/)'
        or v_path ~* '\.(pem|key|p12|pfx|jks|keystore)$' then
        raise exception 'UNSAFE_PROJECT_FILE_PATH' using errcode='22023';
      end if;
      if v_deleted then
        if v_task.execution_mode<>'scoped_write' then
          raise exception 'APPROVAL_REQUIRED_FOR_FILE_DELETE' using errcode='42501';
        end if;
        delete from sumaf_ai.project_files
        where workspace_id=p_workspace_id and project_id=v_task.project_id and path=v_path;
      else
        v_content:=v_change->>'content';
        if v_content is null or octet_length(v_content)>1048576 then
          raise exception 'PROJECT_FILE_CONTENT_INVALID' using errcode='22023';
        end if;
        v_total_bytes:=v_total_bytes+octet_length(v_content);
        if v_total_bytes>5242880 then raise exception 'PROJECT_FILE_BATCH_TOO_LARGE' using errcode='22023'; end if;
        update sumaf_ai.project_files
        set content=v_content,
            language=left(coalesce(v_change->>'language','plaintext'),40),
            updated_by=v_task.requested_by,updated_at=now()
        where workspace_id=p_workspace_id and project_id=v_task.project_id and path=v_path;
        if not found then
          insert into sumaf_ai.project_files(
            workspace_id,project_id,path,content,language,created_by,updated_by
          ) values (
            p_workspace_id,v_task.project_id,v_path,v_content,
            left(coalesce(v_change->>'language','plaintext'),40),
            v_task.requested_by,v_task.requested_by
          );
        end if;
      end if;
    end loop;
  end if;

  update sumaf_ai.execution_runs
  set status=p_status,exit_code=p_exit_code,
      stdout=left(coalesce(p_stdout,''),24000),
      stderr=left(coalesce(p_stderr,''),12000),
      test_results=coalesce(p_tests,'{}'::jsonb),
      metadata=coalesce(p_metadata,'{}'::jsonb)||jsonb_build_object('synced_file_changes',v_count),
      finished_at=now()
  where id=v_run.id returning * into v_run;

  update sumaf_ai.tasks
  set status=p_status,
      result=jsonb_build_object(
        'execution_run_id',v_run.id,'exit_code',p_exit_code,
        'stdout',left(coalesce(p_stdout,''),12000),
        'stderr',left(coalesce(p_stderr,''),6000),
        'tests',coalesce(p_tests,'{}'::jsonb),
        'worker_metadata',coalesce(p_metadata,'{}'::jsonb),
        'synced_file_changes',v_count,'completed_at',now()
      ),
      completed_at=case when p_status='completed' then now() else completed_at end,
      lease_token_hash=null,lease_expires_at=null,updated_at=now()
  where id=p_task_id returning * into v_task;

  insert into sumaf_ai.audit_events(event_type,resource_type,resource_id,details)
  values('task.'||p_status,'task',p_task_id::text,
    jsonb_build_object('worker_id',p_worker_id,'execution_run_id',v_run.id,
      'exit_code',p_exit_code,'synced_file_changes',v_count));
  return jsonb_build_object('ok',true,'task_id',v_task.id,'status',v_task.status,
    'execution_run_id',v_run.id,'synced_file_changes',v_count);
end;
$function$;

-- Preserve compatibility for older workers that do not send file changes.
create or replace function sumaf_ai.complete_worker_task(
  p_worker_id uuid,
  p_workspace_id uuid,
  p_task_id uuid,
  p_lease_hash text,
  p_status text,
  p_exit_code integer,
  p_stdout text,
  p_stderr text,
  p_tests jsonb,
  p_metadata jsonb
) returns jsonb
language sql
set search_path to ''
as $function$
  select sumaf_ai.complete_worker_task(
    p_worker_id,p_workspace_id,p_task_id,p_lease_hash,p_status,p_exit_code,
    p_stdout,p_stderr,p_tests,p_metadata,'[]'::jsonb
  );
$function$;

revoke all on function sumaf_ai.complete_worker_task(uuid,uuid,uuid,text,text,integer,text,text,jsonb,jsonb,jsonb) from public,anon,authenticated;
revoke all on function sumaf_ai.complete_worker_task(uuid,uuid,uuid,text,text,integer,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function sumaf_ai.complete_worker_task(uuid,uuid,uuid,text,text,integer,text,text,jsonb,jsonb,jsonb) to service_role;
grant execute on function sumaf_ai.complete_worker_task(uuid,uuid,uuid,text,text,integer,text,text,jsonb,jsonb) to service_role;