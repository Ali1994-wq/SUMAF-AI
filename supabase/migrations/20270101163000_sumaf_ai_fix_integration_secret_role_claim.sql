-- Fix service-role claim resolution for Vault-backed integration credentials.
-- The existing function only checked request.jwt.claim.role, while Supabase
-- service clients can expose the role through auth.jwt() / request.jwt.claims.
CREATE OR REPLACE FUNCTION sumaf_ai.read_integration_secret(
  p_workspace_id uuid,
  p_user_id uuid,
  p_provider text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'sumaf_ai', 'vault'
AS $function$
DECLARE
  v_secret text;
  v_role text;
BEGIN
  v_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(auth.jwt()->>'role', '')
  );

  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
  END IF;

  SELECT d.decrypted_secret
    INTO v_secret
    FROM sumaf_ai.integration_connections c
    JOIN vault.decrypted_secrets d ON d.id = c.secret_id
   WHERE c.workspace_id = p_workspace_id
     AND c.user_id = p_user_id
     AND c.provider = p_provider
     AND c.status = 'connected';

  RETURN v_secret;
END;
$function$;

REVOKE ALL ON FUNCTION sumaf_ai.read_integration_secret(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION sumaf_ai.read_integration_secret(uuid, uuid, text)
  TO service_role;
