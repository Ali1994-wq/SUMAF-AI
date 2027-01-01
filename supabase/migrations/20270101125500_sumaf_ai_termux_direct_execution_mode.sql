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

DO $migration$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'sumaf_ai' AND p.proname = 'create_task_request';
  IF v_definition IS NULL THEN RAISE EXCEPTION 'CREATE_TASK_REQUEST_NOT_FOUND'; END IF;
  IF position($find$'termux_direct'$find$ in v_definition) = 0 THEN
    v_definition := replace(
      v_definition,
      $old$p_execution_mode NOT IN ('read_only','plan_diff','scoped_write')$old$,
      $new$p_execution_mode NOT IN ('read_only','plan_diff','scoped_write','termux_direct')$new$
    );
    IF position($find$'termux_direct'$find$ in v_definition) = 0 THEN
      RAISE EXCEPTION 'CREATE_TASK_REQUEST_PATCH_FAILED';
    END IF;
    EXECUTE v_definition;
  END IF;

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