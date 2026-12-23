-- Enable only fixed, non-shell read-only diagnostics on the registered Termux worker.
create or replace function sumaf_ai.claim_worker_task(p_worker_id uuid, p_workspace_id uuid, p_lease_hash text)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
 v_task sumaf_ai.tasks%rowtype;
 v_worker sumaf_ai.worker_credentials%rowtype;
 v_command text;
 v_run sumaf_ai.execution_runs%rowtype;
 v_agent jsonb;
begin
 select * into v_worker from sumaf_ai.worker_credentials
 where id=p_worker_id and workspace_id=p_workspace_id and status='active'
 and (expires_at is null or expires_at>now()) and scopes @> array['claim']::text[];
 if not found then raise exception 'WORKER_NOT_AUTHORIZED' using errcode='42501'; end if;

 update sumaf_ai.execution_runs r set status='failed',stderr='WORKER_LEASE_EXPIRED',
 metadata=coalesce(r.metadata,'{}'::jsonb)||jsonb_build_object('lease_expired',true),finished_at=now()
 from sumaf_ai.tasks t where r.task_id=t.id and r.status='running' and t.status='running'
 and t.workspace_id=p_workspace_id and t.lease_expires_at<=now();
 update sumaf_ai.tasks t set status=case when t.retry_count<t.max_retries then 'queued' else 'escalated' end,
 retry_count=t.retry_count+1,lease_token_hash=null,lease_expires_at=null,claimed_by_worker_id=null,
 escalation_reason=case when t.retry_count>=t.max_retries then 'WORKER_LEASE_EXPIRED_MAX_RETRIES' else t.escalation_reason end,
 updated_at=now() where t.workspace_id=p_workspace_id and t.status='running' and t.lease_expires_at<=now();

 select t.* into v_task from sumaf_ai.tasks t where t.workspace_id=p_workspace_id
 and t.status='queued' and t.execution_mode in ('read_only','plan_diff')
 order by t.created_at asc for update skip locked limit 1;
 if not found then return jsonb_build_object('claimed',false); end if;

 v_command:=case
  when v_task.task_type='code_review' then 'static_code_review'
  when v_task.task_type='data_analysis' then 'static_data_profile'
  when v_task.task_type='device_info' then case v_task.input_context->>'command'
   when 'pwd' then 'pwd'
   when 'node_version' then 'node_version'
   when 'python_version' then 'python_version'
   when 'git_version' then 'git_version'
   else 'invalid_device_command' end
  else 'static_analysis'
 end;

 if not exists(select 1 from sumaf_ai.command_allowlist c where c.command_pattern=v_command
 and c.platform in ('linux','any') and c.enabled=true and c.network_required=false) then
  update sumaf_ai.tasks set status='escalated',escalation_reason='COMMAND_NOT_ALLOWLISTED',updated_at=now() where id=v_task.id;
  insert into sumaf_ai.audit_events(event_type,resource_type,resource_id,details)
  values('task.execution_rejected','task',v_task.id::text,jsonb_build_object('reason','COMMAND_NOT_ALLOWLISTED','command_key',v_command));
  return jsonb_build_object('claimed',false,'rejected_task_id',v_task.id,'reason','COMMAND_NOT_ALLOWLISTED');
 end if;

 update sumaf_ai.tasks set status='running',claimed_by_worker_id=p_worker_id,lease_token_hash=p_lease_hash,
 lease_expires_at=now()+interval '5 minutes',started_at=coalesce(started_at,now()),updated_at=now()
 where id=v_task.id returning * into v_task;
 insert into sumaf_ai.execution_runs(workspace_id,task_id,worker_credential_id,attempt,status,command_key,command)
 values(v_task.workspace_id,v_task.id,p_worker_id,v_task.retry_count+1,'running',v_command,'fixed_read_only_executor')
 returning * into v_run;
 if v_task.assigned_agent_id is not null then
  select jsonb_build_object('id',a.id,'name',a.name,'agent_type',a.agent_type,
  'system_prompt',left(coalesce(a.system_prompt,''),4000),'model_provider',a.model_provider,'model_name',a.model_name)
  into v_agent from sumaf_ai.agents a where a.id=v_task.assigned_agent_id
  and a.workspace_id=p_workspace_id and a.status='active';
 end if;
 return jsonb_build_object('claimed',true,'task',jsonb_build_object('id',v_task.id,'title',v_task.title,
 'task_type',v_task.task_type,'execution_mode',v_task.execution_mode,'input_context',v_task.input_context,
 'assigned_agent_id',v_task.assigned_agent_id),'command_key',v_command,'execution_run_id',v_run.id,'agent',v_agent);
end;
$function$;
