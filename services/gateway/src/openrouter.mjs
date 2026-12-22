const DEFAULT_MODEL = "openai/gpt-4o-mini";

export function createOpenRouterAgentModel({ apiKey, model = DEFAULT_MODEL, baseUrl = "https://openrouter.ai/api/v1" }) {
  if (!apiKey) return null;
  return {
    async generatePlan({ system, input }) {
      const response = await fetch(baseUrl + "/chat/completions", {
        method: "POST",
        headers: {
          authorization: "Bearer " + apiKey,
          "content-type": "application/json",
          "http-referer": "https://sumaf-ai.dev",
          "x-title": "SUMAF AI Agent Orchestrator"
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 6000,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: JSON.stringify(input) }
          ]
        }),
        signal: AbortSignal.timeout(45_000)
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error("LLM_PROVIDER_ERROR:" + response.status + ":" + detail.slice(0, 500));
      }
      const payload = await response.json();
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("LLM_EMPTY_RESPONSE");
      try { return JSON.parse(content); } catch { throw new Error("LLM_INVALID_JSON"); }
    }
  };
}
