export async function readInferenceStream(response, onEvent, resolveError) {
  if (!response.body) throw new Error("خدمة البث لم تُرجع محتوى قابلاً للقراءة.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines = [];
  let completed = null;

  const dispatch = () => {
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n");
    dataLines = [];
    if (!raw || raw === "[DONE]") return;
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      throw new Error("وصل حدث بث بصيغة غير صالحة.");
    }
    if (!event || typeof event !== "object" || typeof event.type !== "string") {
      throw new Error("وصل حدث بث دون نوع صالح.");
    }
    onEvent(event);
    if (event.type === "done") {
      completed = { ...(event.data || {}), reply: typeof event.reply === "string" ? event.reply : "" };
    }
    if (event.type === "error") {
      throw new Error(resolveError(event.error || {}));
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

  if (!completed) throw new Error("انتهى اتصال البث دون حدث اكتمال صالح.");
  return completed;
}
