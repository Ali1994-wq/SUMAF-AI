import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const gatewayUrl = (import.meta.env.VITE_GATEWAY_URL as string | undefined)?.replace(/\/$/, "");

export const configurationReady = Boolean(supabaseUrl && supabaseAnonKey && gatewayUrl);
export const supabase: SupabaseClient | null = configurationReady
  ? createClient(supabaseUrl!, supabaseAnonKey!, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

export type Workspace = { id: string; name: string; slug: string; membership?: { role: string; capabilities: string[] } };
export type Project = { id: string; workspace_id: string; name: string };
export type ProjectIntelligence = {
  repository: { fullName: string; branch: string; defaultBranch: string };
  summary: { fileCount: number; extensionCounts: Record<string, number>; entryPoints: string[]; manifests: string[]; hasReadme: boolean };
  dependencies: Record<string, unknown>;
  contextFiles: Array<{ path: string; content: string }>;
  limits: { filesIncluded: number; bytesIncluded: number; maxFiles: number; maxBytes: number };
};
export type AgentPlan = {
  plan: { summary: string; steps: string[]; changes: Array<{ path: string; rationale: string; unifiedDiff: string }>; risks: string[]; tests: string[] };
  proposalDigest: string;
  task: { id: string; state: string; approval_id?: string | null };
  requiresApproval: boolean;
  executionStarted: false;
};

export async function gateway<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  if (!gatewayUrl) throw new Error("VITE_GATEWAY_URL is not configured");
  const response = await fetch(gatewayUrl + path, {
    ...init,
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      ...(init.headers || {})
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || "Gateway request failed (" + response.status + ")");
  return payload as T;
}

export async function loadWorkspaces(token: string) {
  const result = await gateway<{ workspaces: Workspace[] }>("/api/v1/workspaces", token);
  return result.workspaces;
}

export async function loadProjects(client: SupabaseClient, workspaceId: string) {
  const { data, error } = await client.from("sumaf_projects")
    .select("id,workspace_id,name").eq("workspace_id", workspaceId).order("created_at", { ascending: true });
  if (error) throw error;
  return (data || []) as Project[];
}
