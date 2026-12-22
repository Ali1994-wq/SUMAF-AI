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
  task: { id: string; state: string; approval_id?: string | null; payload_digest?: string };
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

export type Approval = {
  id: string;
  task_id: string;
  proposal_digest: string;
  action: string;
  scope: Record<string, unknown>;
  status: "pending" | "approved" | "rejected" | "expired";
  expires_at: string;
  created_at: string;
  task: { id: string; project_id: string | null; kind: string; state: string; input: { goal?: string; plan?: AgentPlan["plan"]; proposalDigest?: string } } | null;
};

export type PreparedPatch = {
  approvalId: string;
  taskId: string;
  repository: { fullName: string; branch: string };
  preparedPatch: { status: "prepared"; patchDigest: string; files: Array<{ path: string; sourceDigest: string; resultDigest: string; content: string }>; writesPerformed: false; executionStarted: false };
  persistence: "not_connected";
  message: string;
};

export async function loadApprovals(token: string, workspaceId: string) {
  const result = await gateway<{ approvals: Approval[] }>("/api/v1/approvals?workspaceId=" + encodeURIComponent(workspaceId), token);
  return result.approvals;
}

export async function decideApproval(token: string, approvalId: string, decision: "approved" | "rejected", proposalDigest: string) {
  return gateway<{ approval: { id: string; status: string; taskState: string }; executionStarted: false }>(
    "/api/v1/approvals/" + encodeURIComponent(approvalId) + "/decision", token,
    { method: "POST", body: JSON.stringify({ decision, proposalDigest }) }
  );
}

export async function prepareApprovedPatch(token: string, approvalId: string) {
  return gateway<PreparedPatch>("/api/v1/approvals/" + encodeURIComponent(approvalId) + "/prepare-patch", token, { method: "POST", body: "{}" });
}
