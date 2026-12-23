-- Keep integration metadata and Vault secret references server-only.
revoke all on sumaf_ai.integration_connections from anon,authenticated;
grant all on sumaf_ai.integration_connections to service_role;
revoke all on function sumaf_ai.store_integration_secret(uuid,uuid,text,text,text,text[]) from public,anon,authenticated;
revoke all on function sumaf_ai.read_integration_secret(uuid,uuid,text) from public,anon,authenticated;
revoke all on function sumaf_ai.delete_integration_secret(uuid,uuid,text) from public,anon,authenticated;
grant execute on function sumaf_ai.store_integration_secret(uuid,uuid,text,text,text,text[]) to service_role;
grant execute on function sumaf_ai.read_integration_secret(uuid,uuid,text) to service_role;
grant execute on function sumaf_ai.delete_integration_secret(uuid,uuid,text) to service_role;
