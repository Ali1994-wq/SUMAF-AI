export type McpToolPermissionRecord = {
  access_mode: "read" | "write";
  enabled: boolean;
} | null | undefined;

export function resolveMcpToolPermission(
  tool: { annotations?: { readOnlyHint?: boolean } },
  grant: McpToolPermissionRecord,
) {
  const granted = grant?.enabled === true && (
    grant.access_mode === "write" ||
    (grant.access_mode === "read" && tool.annotations?.readOnlyHint === true)
  );
  return {
    granted,
    access_mode: granted ? grant!.access_mode : null,
    requires_approval: granted && grant!.access_mode === "write",
  };
}
