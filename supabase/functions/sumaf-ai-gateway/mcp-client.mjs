function parseMcpPayload(response, raw) {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("text/event-stream")) {
    const messages = raw.split(/\\r?\\n/).filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim()).filter(Boolean)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter((item) => item && typeof item === "object");
    const message = messages.findLast((item) => "result" in item || "error" in item) ?? messages.at(-1);
    if (!message) throw new Error("MCP_EMPTY_RESPONSE");
    return message;
  }
  try { return JSON.parse(raw || "{}"); }
  catch { throw new Error("MCP_INVALID_JSON_RESPONSE"); }
}

async function readMcpResponse(response) {
  const raw = await response.text();
  if (!response.ok) throw new Error(`MCP_HTTP_${response.status}`);
  const payload = parseMcpPayload(response, raw);
  if (payload.error) {
    const code = typeof payload.error.code === "number" ? `_${payload.error.code}` : "";
    throw new Error(`MCP_RPC_ERROR${code}`);
  }
  return payload.result ?? {};
}

export async function callMcp(endpoint, token, method, params = {}, fetchImpl = fetch) {
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const send = (body, extraHeaders = {}) => fetchImpl(endpoint, {
    method: "POST",
    headers: { ...headers, ...extraHeaders },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });

  const initializeResponse = await send({
    jsonrpc: "2.0", id: crypto.randomUUID(), method: "initialize",
    params: {
      protocolVersion: "2025-03-26", capabilities: {},
      clientInfo: { name: "SUMAF AI", version: "1.0.0" },
    },
  });
  const initialized = await readMcpResponse(initializeResponse);
  const protocolVersion = typeof initialized.protocolVersion === "string"
    ? initialized.protocolVersion : "2025-03-26";
  const sessionId = initializeResponse.headers.get("Mcp-Session-Id");
  const sessionHeaders = { "MCP-Protocol-Version": protocolVersion };
  if (sessionId) sessionHeaders["Mcp-Session-Id"] = sessionId;

  const notification = await send({
    jsonrpc: "2.0", method: "notifications/initialized", params: {},
  }, sessionHeaders);
  if (!notification.ok) throw new Error(`MCP_INITIALIZED_HTTP_${notification.status}`);

  const response = await send({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }, sessionHeaders);
  return await readMcpResponse(response);
}
