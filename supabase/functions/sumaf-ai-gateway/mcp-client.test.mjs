import test from "node:test";
import assert from "node:assert/strict";
import { callMcp } from "./mcp-client.mjs";

test("MCP client carries negotiated protocol and session headers after initialize", async () => {
  const calls = [];
  const fakeFetch = async (_input, init = {}) => {
    const headers = new Headers(init.headers);
    const body = JSON.parse(String(init.body));
    calls.push({ headers, body });
    if (body.method === "initialize") {
      return new Response(JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "test", version: "1" } },
      }), { status: 200, headers: { "content-type": "application/json", "Mcp-Session-Id": "session-test" } });
    }
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "list_projects" }] } }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  const result = await callMcp("https://mcp.example.test", "test-token-value", "tools/list", {}, fakeFetch);
  assert.equal(calls.length, 3);
  for (const call of calls.slice(1)) {
    assert.equal(call.headers.get("MCP-Protocol-Version"), "2025-03-26");
    assert.equal(call.headers.get("Mcp-Session-Id"), "session-test");
  }
  assert.equal(result.tools[0].name, "list_projects");
});

test("MCP client reports upstream HTTP status without leaking response body", async () => {
  const fakeFetch = async () => new Response("sensitive upstream body", { status: 401 });
  await assert.rejects(callMcp("https://mcp.example.test", "test-token-value", "tools/list", {}, fakeFetch), { message: "MCP_HTTP_401" });
});
