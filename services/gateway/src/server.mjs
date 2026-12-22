import { serve } from "@hono/node-server";
import { createClient } from "@supabase/supabase-js";
import { createGateway } from "./app.mjs";
import { createOpenRouterAgentModel } from "./openrouter.mjs";
import { createGitHubReadProvider } from "./github-read-provider.mjs";
import { createWebSearchProvider } from "./web-search-provider.mjs";

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
for (const name of required) {
  if (!process.env[name]) throw new Error("Missing required environment variable: " + name);
}

const authClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});
const port = Number(process.env.PORT || 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port.");

const agentModel = createOpenRouterAgentModel({ apiKey: process.env.OPENROUTER_API_KEY, model: process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini" });
const gitProvider = createGitHubReadProvider();
const webSearchProvider = createWebSearchProvider();
const app = createGateway({ authClient, db, agentModel, gitProvider, webSearchProvider });
serve({ fetch: app.fetch, port, hostname: process.env.HOST || "0.0.0.0" }, (info) => {
  console.log("SUMAF AI Gateway listening on " + info.address + ":" + info.port);
});
