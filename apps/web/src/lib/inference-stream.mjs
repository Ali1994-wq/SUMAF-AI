function takeSseLines(buffer, final = false) {
  const lines = [];
  let start = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    const character = buffer[index];
    if (character === "\n") {
      lines.push(buffer.slice(start, index));
      start = index + 1;
      continue;
    }
    if (character === "\r") {
      if (index + 1 === buffer.length && !final) break;
      lines.push(buffer.slice(start, index));
      if (buffer[index + 1] === "\n") index += 1;
      start = index + 1;
    }
  }
  return { lines, remainder: buffer.slice(start) };
}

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
    if (!event || typeof event !== "object" || Array.isArray(event) || typeof event.type !== "string") {
      throw new Error("وصل حدث بث دون نوع صالح.");
    }
    if (completed) throw new Error("وصل حدث بث بعد اكتمال الاستجابة.");
    if (event.type === "error") {
      throw new Error(resolveError(event.error || {}));
    }
    onEvent(event);
    if (event.type === "done") {
      completed = { ...(event.data || {}), reply: typeof event.reply === "string" ? event.reply : "" };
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
      const parsed = takeSseLines(buffer);
      buffer = parsed.remainder;
      for (const line of parsed.lines) consumeLine(line);
    }
    buffer += decoder.decode();
    const parsed = takeSseLines(buffer, true);
    for (const line of parsed.lines) consumeLine(line);
    if (parsed.remainder) consumeLine(parsed.remainder);
    dispatch();
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }

  if (!completed) throw new Error("انتهى اتصال البث دون حدث اكتمال صالح.");
  return completed;
}
