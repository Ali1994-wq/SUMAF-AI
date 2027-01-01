-- Report direct Termux execution accurately to clients and MCP callers.
DO $migration$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'sumaf_ai' AND p.proname = 'create_task_request';
  IF v_definition IS NULL THEN RAISE EXCEPTION 'CREATE_TASK_REQUEST_NOT_FOUND'; END IF;
  IF position($find$'execution_enabled',p_execution_mode='termux_direct'$find$ in v_definition) = 0 THEN
    v_definition := replace(
      v_definition,
      $old$'execution_enabled',false$old$,
      $new$'execution_enabled',p_execution_mode='termux_direct'$new$
    );
    IF position($find$'execution_enabled',p_execution_mode='termux_direct'$find$ in v_definition) = 0 THEN
      RAISE EXCEPTION 'CREATE_TASK_REQUEST_RESPONSE_PATCH_FAILED';
    END IF;
    EXECUTE v_definition;
  END IF;
END;
$migration$;
