-- Backup of the deployed function before the 2027-01-01 MCP credential fix.
-- Restoring this definition reintroduces the known claim-resolution defect.
CREATE OR REPLACE FUNCTION sumaf_ai.read_integration_secret(p_workspace_id uuid, p_user_id uuid, p_provider text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'sumaf_ai', 'vault'
AS $function$
declare v_secret text;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select d.decrypted_secret into v_secret
  from sumaf_ai.integration_connections c
  join vault.decrypted_secrets d on d.id=c.secret_id
  where c.workspace_id=p_workspace_id and c.user_id=p_user_id and c.provider=p_provider and c.status='connected';
  return v_secret;
end;
$function$;
