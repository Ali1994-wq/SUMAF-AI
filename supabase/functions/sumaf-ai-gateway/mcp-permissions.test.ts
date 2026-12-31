import { assertEquals } from "jsr:@std/assert";
import { resolveMcpToolPermission } from "./mcp-permissions.ts";

Deno.test("MCP tools are denied when no explicit grant exists", () => {
  assertEquals(resolveMcpToolPermission({ annotations: { readOnlyHint: true } }, null), {
    granted: false, access_mode: null, requires_approval: false,
  });
});

Deno.test("disabled grants do not authorize a tool", () => {
  assertEquals(resolveMcpToolPermission({ annotations: { readOnlyHint: true } }, {
    access_mode: "read", enabled: false,
  }).granted, false);
});

Deno.test("read grants require an explicit read-only annotation", () => {
  assertEquals(resolveMcpToolPermission({ annotations: { readOnlyHint: false } }, {
    access_mode: "read", enabled: true,
  }).granted, false);
  assertEquals(resolveMcpToolPermission({ annotations: { readOnlyHint: true } }, {
    access_mode: "read", enabled: true,
  }), { granted: true, access_mode: "read", requires_approval: false });
});

Deno.test("write grants remain approval-gated", () => {
  assertEquals(resolveMcpToolPermission({}, { access_mode: "write", enabled: true }), {
    granted: true, access_mode: "write", requires_approval: true,
  });
});
