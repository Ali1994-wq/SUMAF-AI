/**
 * Reassembles an OpenAI-compatible SSE chat completion and forwards only
 * user-visible text deltas plus operational lifecycle events.
 */
export async function collectProviderStream(upstream, emit) {
  if (!upstream.ok || !upstream.headers.get("content-type")?.includes("text/event-stream")) {
    return upstream;
  }
  const reader = upstream.body?.getReader();
  if (!reader) {
    return new Response(JSON.stringify({ choices: [] }), {
      status: 502,
      headers: { "Content-Type": "application/json" }
    });
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines = [];
  let streamed = false;
  const completion = {
    id: "",
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: "",
    choices: [{ index: 0, message: { role: "assistant", content: "", tool_calls: [] }, finish_reason: null }],
    usage: {}
  };

  const dispatch = () => {
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n");
    dataLines = [];
    if (!raw || raw === "[DONE]") return;
    let chunk;
    try {
      chunk = JSON.parse(raw);
    } catch {
      throw new Error("PROVIDER_STREAM_INVALID_EVENT");
    }
    if (!chunk || typeof chunk !== "object") throw new Error("PROVIDER_STREAM_INVALID_EVENT");
    streamed = true;
    if (chunk.id) completion.id = chunk.id;
    if (chunk.model) completion.model = chunk.model;
    if (chunk.usage && typeof chunk.usage === "object") completion.usage = chunk.usage;

    for (const choice of chunk.choices || []) {
      const delta = choice?.delta || {};
      const message = completion.choices[0].message;
      if (typeof delta.content === "string" && delta.content) {
        message.content += delta.content;
        emit({ type: "token", text: delta.content });
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const part of delta.tool_calls) {
          const index = Number.isInteger(part?.index) && part.index >= 0 ? part.index : 0;
          while (message.tool_calls.length <= index) {
            message.tool_calls.push({ id: "", type: "function", function: { name: "", arguments: "" } });
          }
          const target = message.tool_calls[index];
          if (part.id) target.id = part.id;
          if (part.type) target.type = part.type;
          if (typeof part.function?.name === "string") target.function.name += part.function.name;
          if (typeof part.function?.arguments === "string") target.function.arguments += part.function.arguments;
        }
      }
      if (choice?.finish_reason != null) completion.choices[0].finish_reason = choice.finish_reason;
    }
  };

  const consumeLine = (line) => {
    if (line === "") {
      dispatch();
      return;
    }
    if (line.startsWith(":")) return;
    if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) consumeLine(line);
    }
    buffer += decoder.decode();
    if (buffer) consumeLine(buffer);
    dispatch();
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }

  if (!streamed) {
    return new Response(JSON.stringify({ choices: [] }), {
      status: 502,
      headers: { "Content-Type": "application/json" }
    });
  }
  emit({ type: "status", stage: "model_response_received" });
  return new Response(JSON.stringify(completion), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
}
