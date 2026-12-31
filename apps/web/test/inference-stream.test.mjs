import test from "node:test";
import assert from "node:assert/strict";
import { collectProviderStream } from "../../../supabase/functions/sumaf-ai-gateway/provider-stream.mjs";
import { readInferenceStream } from "../src/lib/inference-stream.mjs";

function chunkedResponse(chunks, contentType = "text/event-stream") {
  const encoder = new TextEncoder();
  let index = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(chunks[index++]));
    }
  }), { headers: { "content-type": contentType } });
}

const frame = payload => "data: " + JSON.stringify(payload) + "\r\n\r\n";

test("provider SSE emits text deltas and reconstructs fragmented tool calls", async () => {
  const emitted = [];
  const upstream = chunkedResponse([
    ": keepalive\r\n\r\n",
    frame({ id: "completion-1", model: "test-model", choices: [{ index: 0, delta: { role: "assistant", content: "مر" } }] }),
    frame({ choices: [{ index: 0, delta: { content: "حباً", tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "web_", arguments: '{"query":' } }] } }] }),
    frame({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: "search", arguments: '"SUMAF AI"}' } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }),
    "data: [DONE]\r\n\r\n"
  ]);
  const response = await collectProviderStream(upstream, event => emitted.push(event));
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.choices[0].message.content, "مرحباً");
  assert.equal(payload.choices[0].message.tool_calls[0].function.name, "web_search");
  assert.equal(payload.choices[0].message.tool_calls[0].function.arguments, '{"query":"SUMAF AI"}');
  assert.deepEqual(emitted.filter(event => event.type === "token").map(event => event.text), ["مر", "حباً"]);
  assert.equal(emitted.some(event => "reasoning" in event), false);
  assert.equal(payload.usage.total_tokens, 7);
});

test("provider JSON fallback is preserved without pretending tokens streamed", async () => {
  const fallback = new Response(JSON.stringify({ choices: [{ message: { content: "complete" } }] }), {
    headers: { "content-type": "application/json" }
  });
  const expected = await fallback.clone().text();
  const emitted = [];
  const response = await collectProviderStream(fallback, event => emitted.push(event));
  assert.equal(await response.text(), expected);
  assert.deepEqual(emitted, []);
});

test("empty provider SSE fails closed instead of returning a false successful completion", async () => {
  const response = await collectProviderStream(chunkedResponse(["data: [DONE]\n\n"]), () => {});
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { choices: [] });
});

test("provider parser accepts CR-only delimiters and preserves split UTF-8 text", async () => {
  const emitted = [];
  const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"مرحبا"}}]}\r\rdata: [DONE]\r\r');
  const chunks = Array.from(bytes, byte => new Uint8Array([byte]));
  const response = await collectProviderStream(new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    }
  }), { headers: { "content-type": "Text/Event-Stream; charset=utf-8" } }), event => emitted.push(event));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, "مرحبا");
  assert.deepEqual(emitted.filter(event => event.type === "token").map(event => event.text), ["مرحبا"]);
});

test("browser SSE parser forwards incremental lifecycle events and returns the final reply", async () => {
  const events = [];
  const response = chunkedResponse([
    'data: {"type":"status","stage":"request_received"}\r\n\r',
    '\ndata: {"type":"token","text":"Hello "}\r\n\r\n',
    'data: {"type":"tool_start","tool_name":"web_search","round":1}\r\n\r\n',
    'data: {"type":"tool_result","tool_name":"web_search","status":"succeeded","latency_ms":12,"round":1}\r\n\r\n',
    'data: {"type":"token","text":"world"}\r\n\r\n',
    'data: {"type":"done","data":{"ok":true,"trace_id":"trace-1"},"reply":"Hello world"}\r\n\r\n'
  ]);
  const result = await readInferenceStream(response, event => events.push(event), payload => payload.message || "stream failed");
  assert.equal(result.reply, "Hello world");
  assert.equal(result.trace_id, "trace-1");
  assert.deepEqual(events.map(event => event.type), ["status", "token", "tool_start", "tool_result", "token", "done"]);
  assert.deepEqual(events.filter(event => event.type === "token").map(event => event.text), ["Hello ", "world"]);
});

test("browser parser accepts CR-only delimiters and rejects malformed or post-completion events", async () => {
  const events = [];
  const response = chunkedResponse([
    'data: {"type":"status","stage":"request_received"}\r',
    '\rdata: {"type":"done","reply":"تم"}\r\r'
  ]);
  const result = await readInferenceStream(response, event => events.push(event), payload => payload.message || "stream failed");
  assert.equal(result.reply, "تم");
  assert.deepEqual(events.map(event => event.type), ["status", "done"]);

  const malformed = chunkedResponse(["data: {bad-json}\n\n"]);
  await assert.rejects(readInferenceStream(malformed, () => {}, () => "stream failed"), /بصيغة غير صالحة/);

  const afterDone = chunkedResponse([
    frame({ type: "done", reply: "done" }),
    frame({ type: "token", text: "late" })
  ]);
  await assert.rejects(readInferenceStream(afterDone, () => {}, () => "stream failed"), /بعد اكتمال الاستجابة/);
});

test("browser SSE parser surfaces gateway errors and rejects streams without done", async () => {
  const errorResponse = chunkedResponse([frame({ type: "error", error: { code: "UPSTREAM_DOWN", message: "upstream unavailable" } })]);
  await assert.rejects(
    readInferenceStream(errorResponse, () => {}, payload => payload.message),
    /upstream unavailable/
  );
  const incompleteResponse = chunkedResponse([frame({ type: "status", stage: "request_received" })]);
  await assert.rejects(
    readInferenceStream(incompleteResponse, () => {}, () => "stream failed"),
    /دون حدث اكتمال صالح/
  );
});
