import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Bitbucket MCP uses the current Atlassian Streamable HTTP endpoint", async () => {
  const gateway = await readFile(new URL("../../../supabase/functions/sumaf-ai-gateway/index.ts", import.meta.url), "utf8");
  assert.match(gateway, /bitbucket:"https:\/\/mcp\.atlassian\.com\/v2\/mcp\?tools=all"/);
  assert.doesNotMatch(gateway, /mcp\.atlassian\.com\/v1\/sse/);
});
