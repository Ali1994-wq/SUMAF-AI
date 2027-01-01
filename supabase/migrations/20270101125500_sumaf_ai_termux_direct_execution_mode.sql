-- Give user-directed Termux project commands their own execution mode.
-- This is not a read-only classification and does not create an approval row.
ALTER TABLE sumaf_ai.tasks
  DROP CONSTRAINT IF EXISTS tasks_execution_mode_check;
ALTER TABLE sumaf_ai.tasks
  ADD CONSTRAINT tasks_execution_mode_check
  CHECK (execution_mode IN ('read_only','plan_diff','scoped_write','termux_direct'));

UPDATE sumaf_ai.command_allowlist
SET network_required = false, enabled = true
WHERE command_pattern = 'project_command';

-- Ensure the task RPC exists in fresh environments and returns direct execution status.
CREATE OR REPLACE FUNCTION sumaf_ai.create_task_request(
  p_workspace_id uuid,
  p_user_id uuid,
  p_project_id uuid,
  p_title text,
  p_task_type text,
  p_execution_mode text,
  p_input_context jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_task sumaf_ai.tasks%ROWTYPE;
  v_approval sumaf_ai.approvals%ROWTYPE;
  v_approval_type text;
BEGIN
  IF p_execution_mode NOT IN ('read_only','plan_diff','scoped_write','termux_direct') THEN
    RAISE EXCEPTION 'INVALID_EXECUTION_MODE' USING ERRCODE='22023';
  END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM sumaf_ai.projects p
    WHERE p.id=p_project_id AND p.workspace_id=p_workspace_id
  ) THEN
    RAISE EXCEPTION 'PROJECT_OUTSIDE_WORKSPACE' USING ERRCODE='23503';
  END IF;
  IF p_execution_mode='scoped_write' THEN
    v_approval_type := CASE p_task_type
      WHEN 'command' THEN 'command_execution'
      WHEN 'deployment' THEN 'deployment'
      WHEN 'network_access' THEN 'network_access'
      WHEN 'secret_access' THEN 'secret_access'
      WHEN 'model_training' THEN 'model_training'
      ELSE 'scoped_write'
    END;
  END IF;
  INSERT INTO sumaf_ai.tasks(
    workspace_id,project_id,title,task_type,status,execution_mode,
    requested_by,input_context,max_retries
  ) VALUES (
    p_workspace_id,p_project_id,p_title,p_task_type,
    CASE WHEN p_execution_mode='scoped_write' THEN 'awaiting_approval' ELSE 'queued' END,
    p_execution_mode,p_user_id,coalesce(p_input_context,'{}'::jsonb),2
  ) RETURNING * INTO v_task;
  IF p_execution_mode='scoped_write' THEN
    INSERT INTO sumaf_ai.approvals(task_id,approval_type,decision,requested_scope,requested_by)
    VALUES (
      v_task.id,v_approval_type,'pending',
      jsonb_build_object(
        'task_type',p_task_type,
        'execution_mode',p_execution_mode,
        'project_id',p_project_id,
        'execution_enabled',p_execution_mode='termux_direct',
        'sandbox_required',true
      ),
      p_user_id
    ) RETURNING * INTO v_approval;
  END IF;
  INSERT INTO sumaf_ai.audit_events(actor_user_id,event_type,resource_type,resource_id,details)
  VALUES (
    p_user_id,'task.created','task',v_task.id::text,
    jsonb_build_object('task_type',p_task_type,'execution_mode',p_execution_mode,
      'approval_id',CASE WHEN v_approval.id IS NULL THEN NULL ELSE v_approval.id::text END)
  );
  RETURN jsonb_build_object(
    'task',jsonb_build_object('id',v_task.id,'title',v_task.title,'task_type',v_task.task_type,
      'status',v_task.status,'execution_mode',v_task.execution_mode,'created_at',v_task.created_at),
    'approval',CASE WHEN v_approval.id IS NULL THEN NULL ELSE
      jsonb_build_object('id',v_approval.id,'approval_type',v_approval.approval_type,
        'decision',v_approval.decision,'created_at',v_approval.created_at) END,
    'execution_enabled',p_execution_mode='termux_direct'
  );
END;
$function$;

DO $migration$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'sumaf_ai' AND p.proname = 'claim_worker_task';
  IF v_definition IS NULL THEN RAISE EXCEPTION 'CLAIM_WORKER_TASK_NOT_FOUND'; END IF;
  IF position($find$'termux_direct'$find$ in v_definition) = 0 THEN
    v_definition := replace(
      v_definition,
      $old$t.execution_mode in ('read_only','plan_diff')$old$,
      $new$t.execution_mode in ('read_only','plan_diff','termux_direct')$new$
    );
    v_definition := replace(
      v_definition,
      $old$v_authorized := v_task.execution_mode='scoped_write' and exists (
    select 1 from sumaf_ai.approvals a
    where a.task_id=v_task.id and a.decision='approved'
  );$old$,
      $new$v_authorized := v_task.execution_mode='termux_direct' or (
    v_task.execution_mode='scoped_write' and exists (
      select 1 from sumaf_ai.approvals a
      where a.task_id=v_task.id and a.decision='approved'
    )
  );$new$
    );
    IF position($find$v_task.execution_mode='termux_direct'$find$ in v_definition) = 0 THEN
      RAISE EXCEPTION 'CLAIM_WORKER_TASK_PATCH_FAILED';
    END IF;
    EXECUTE v_definition;
  END IF;
END;
$migration$;
