import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { evaluatePolicy } from "@sumaf-ai/policy";
import { isWorkspaceAdmin, needsHumanApproval, parseBearer, taskPayloadDigest } from "./domain.mjs";
import { createAgentPlan } from "./agent-orchestrator.mjs";
import { buildProjectIntelligence } from "./project-intelligence.mjs";
import { preparePatchSet } from "./patch-engine.mjs";

const schemaPath = new URL("../../../packages/protocol/schemas/task-request.schema.json", import.meta.url);
const taskSchema = JSON.parse(readFileSync(fileURLToPath(schemaPath), "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validateTask = ajv.compile(taskSchema);

function responseError(c, status, code, message) {
  return c.json({ error: { code, message, traceId: c.get("traceId") || null } }, status);
}

function safeError(error) {
  return typeof error?.message === "string" ? error.message : "Unexpected service error";
}

export function createGateway({ authClient, db, agentModel = null, gitProvider = null, webSearchProvider = null, clock = () => new Date(), eventPollMs = 1000 }) {
  const app = new Hono();

  app.use("*", async (c, next) => {
    c.set("traceId", c.req.header("x-trace-id") || randomUUID());
    c.header("x-trace-id", c.get("traceId"));
    await next();
  });

  app.get("/health", (c) => c.json({ status: "ok", service: "sumaf-ai-gateway", apiVersion: "v1" }));

  app.post("/api/v1/workspaces", async (c) => {
    let body;
    try { body = await c.req.json(); } catch { return responseError(c, 400, "INVALID_JSON", "Request body must be valid JSON."); }
    if (!body || typeof body.name !== "string" || typeof body.slug !== "string" ||
        body.name.trim().length < 1 || body.name.trim().length > 120 ||
        !/^[a-z0-9][a-z0-9-]{1,62}$/.test(body.slug)) {
      return responseError(c, 400, "INVALID_WORKSPACE", "A workspace name and lowercase URL-safe slug are required.");
    }
    try {
      const { data, error } = await db.rpc("sumaf_create_workspace", {
        p_user_id: c.get("user").id,
        p_name: body.name.trim(),
        p_slug: body.slug
      });
      if (error) {
        if (error.code === "23505") return responseError(c, 409, "WORKSPACE_SLUG_TAKEN", "That workspace slug is already in use.");
        throw error;
      }
      return c.json({ workspace: data }, 201);
    } catch (error) {
      console.error("create_workspace_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 500, "GATEWAY_ERROR", "The workspace could not be created.");
    }
  });

  app.get("/api/v1/workspaces", async (c) => {
    try {
      const { data: memberships, error: membershipError } = await db.from("sumaf_memberships")
        .select("workspace_id,role,capabilities,status")
        .eq("user_id", c.get("user").id)
        .eq("status", "active");
      if (membershipError) throw membershipError;
      const ids = (memberships || []).map((item) => item.workspace_id);
      if (!ids.length) return c.json({ workspaces: [] });
      const { data: workspaces, error } = await db.from("sumaf_workspaces")
        .select("id,name,slug,created_at").in("id", ids).order("created_at", { ascending: true });
      if (error) throw error;
      const byId = new Map((memberships || []).map((item) => [item.workspace_id, item]));
      return c.json({ workspaces: (workspaces || []).map((workspace) => ({
        ...workspace, membership: byId.get(workspace.id)
      })) });
    } catch (error) {
      console.error("list_workspaces_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 500, "GATEWAY_ERROR", "Workspaces could not be loaded.");
    }
  });

  app.use("/api/v1/*", async (c, next) => {
    const token = parseBearer(c.req.header("authorization"));
    if (!token) return responseError(c, 401, "AUTH_REQUIRED", "A valid bearer token is required.");
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data?.user?.id) return responseError(c, 401, "INVALID_SESSION", "The access token is invalid or expired.");
    c.set("user", data.user);
    await next();
  });

  async function membership(c, workspaceId) {
    const { data, error } = await db.from("sumaf_memberships")
      .select("role,capabilities,status")
      .eq("workspace_id", workspaceId)
      .eq("user_id", c.get("user").id)
      .maybeSingle();
    if (error) throw error;
    if (!data || data.status !== "active") return null;
    return data;
  }

  app.post("/api/v1/search", async (c) => {
    let body;
    try { body = await c.req.json(); } catch { return responseError(c, 400, "INVALID_JSON", "Request body must be valid JSON."); }
    if (!body || typeof body.workspaceId !== "string" || typeof body.query !== "string") {
      return responseError(c, 400, "INVALID_SEARCH_REQUEST", "workspaceId and query are required.");
    }
    if (!webSearchProvider) return responseError(c, 503, "WEB_SEARCH_UNAVAILABLE", "Web search provider is not configured.");
    try {
      const member = await membership(c, body.workspaceId);
      if (!member) return responseError(c, 403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
      const result = await webSearchProvider.search({ query: body.query, limit: body.limit });
      return c.json({ search: result, traceId: c.get("traceId") });
    } catch (error) {
      const code = error?.message || "";
      if (code === "INVALID_SEARCH_QUERY") return responseError(c, 400, code, "Search query must contain 1–500 characters.");
      console.error("web_search_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 502, "WEB_SEARCH_FAILED", "External search is temporarily unavailable.");
    }
  });

  app.put("/api/v1/projects/:projectId/git-source", async (c) => {
    let body;
    try { body = await c.req.json(); } catch { return responseError(c, 400, "INVALID_JSON", "Request body must be valid JSON."); }
    if (!body || typeof body.workspaceId !== "string" ||
        typeof body.owner !== "string" || typeof body.repository !== "string" ||
        (body.branch !== undefined && body.branch !== null && typeof body.branch !== "string")) {
      return responseError(c, 400, "INVALID_GIT_SOURCE", "workspaceId, owner and repository are required.");
    }
    if (!gitProvider) return responseError(c, 503, "GIT_PROVIDER_UNAVAILABLE", "Git provider is not configured.");
    try {
      const member = await membership(c, body.workspaceId);
      if (!member) return responseError(c, 403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
      const granted = Array.isArray(member.capabilities) ? member.capabilities : [];
      if (!granted.includes("git.read")) return responseError(c, 403, "CAPABILITY_NOT_GRANTED", "git.read capability is required.");
      const projectId = c.req.param("projectId");
      const { data: project, error: projectError } = await db.from("sumaf_projects")
        .select("id,workspace_id").eq("id", projectId).eq("workspace_id", body.workspaceId).maybeSingle();
      if (projectError) throw projectError;
      if (!project) return responseError(c, 404, "PROJECT_NOT_FOUND", "Project was not found in this workspace.");
      const snapshot = await gitProvider.inspectRepository({ owner: body.owner, repo: body.repository, branch: body.branch });
      const { data, error } = await db.from("sumaf_project_git_sources").upsert({
        workspace_id: body.workspaceId,
        project_id: projectId,
        provider: "github",
        owner: snapshot.repository.owner,
        repository: snapshot.repository.name,
        branch: snapshot.repository.branch,
        connected_by: c.get("user").id,
        status: "active",
        updated_at: clock().toISOString()
      }, { onConflict: "project_id" }).select("id,provider,owner,repository,branch,status,updated_at").single();
      if (error) throw error;
      return c.json({ source: data, repository: snapshot.repository, scan: snapshot.limits }, 201);
    } catch (error) {
      const code = error?.message || "";
      if (code.startsWith("INVALID_GITHUB_") || code === "PRIVATE_REPOSITORY_UNSUPPORTED" || code === "GITHUB_TREE_TOO_LARGE") {
        return responseError(c, 400, code, "The repository could not be connected with the supplied settings.");
      }
      if (code === "GITHUB_REPOSITORY_NOT_FOUND") return responseError(c, 404, code, "GitHub repository was not found or is not publicly readable.");
      if (code === "GITHUB_RATE_LIMITED_OR_FORBIDDEN") return responseError(c, 429, code, "GitHub rate limit or access restriction reached.");
      console.error("connect_git_source_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 502, "GIT_PROVIDER_ERROR", "GitHub repository connection failed.");
    }
  });

  app.get("/api/v1/projects/:projectId/intelligence", async (c) => {
    const workspaceId = c.req.query("workspaceId");
    if (!workspaceId) return responseError(c, 400, "WORKSPACE_REQUIRED", "workspaceId query parameter is required.");
    if (!gitProvider) return responseError(c, 503, "GIT_PROVIDER_UNAVAILABLE", "Git provider is not configured.");
    try {
      const member = await membership(c, workspaceId);
      if (!member) return responseError(c, 403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
      const granted = Array.isArray(member.capabilities) ? member.capabilities : [];
      if (!granted.includes("git.read")) return responseError(c, 403, "CAPABILITY_NOT_GRANTED", "git.read capability is required.");
      const projectId = c.req.param("projectId");
      const { data: source, error: sourceError } = await db.from("sumaf_project_git_sources")
        .select("owner,repository,branch,status").eq("project_id", projectId)
        .eq("workspace_id", workspaceId).maybeSingle();
      if (sourceError) throw sourceError;
      if (!source || source.status !== "active") return responseError(c, 404, "GIT_SOURCE_NOT_FOUND", "No active Git source is connected to this project.");
      const snapshot = await gitProvider.inspectRepository({ owner: source.owner, repo: source.repository, branch: source.branch });
      return c.json({ intelligence: buildProjectIntelligence(snapshot) });
    } catch (error) {
      const code = error?.message || "";
      if (code === "GITHUB_REPOSITORY_NOT_FOUND") return responseError(c, 404, code, "Connected GitHub repository is no longer readable.");
      if (code === "GITHUB_RATE_LIMITED_OR_FORBIDDEN") return responseError(c, 429, code, "GitHub rate limit or access restriction reached.");
      console.error("project_intelligence_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 502, "PROJECT_INTELLIGENCE_FAILED", "Project intelligence could not be generated.");
    }
  });

  app.post("/api/v1/tasks", async (c) => {
    let body;
    try { body = await c.req.json(); } catch { return responseError(c, 400, "INVALID_JSON", "Request body must be valid JSON."); }
    if (!validateTask(body)) return c.json({
      error: { code: "INVALID_TASK", message: "Task request does not match the protocol schema.", details: validateTask.errors, traceId: c.get("traceId") }
    }, 400);

    try {
      const member = await membership(c, body.workspaceId);
      if (!member) return responseError(c, 403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
      const granted = Array.isArray(member.capabilities) ? member.capabilities : [];
      const missing = body.requestedCapabilities.filter((capability) => !granted.includes(capability));
      if (missing.length) return c.json({
        error: { code: "CAPABILITY_NOT_GRANTED", message: "One or more requested capabilities are not granted.", missing, traceId: c.get("traceId") }
      }, 403);

      // Policy evaluation is performed server-side. This request is only a task proposal;
      // it never invokes a shell, tool, or runtime.
      for (const capability of body.requestedCapabilities) {
        const action = capability === "network.access" ? "network.request" : capability;
        const decision = evaluatePolicy({ action, path: body.input.path || "__task_scope__", url: body.input.url }, {
          grantedCapabilities: granted,
          allowedNetworkHosts: [],
          sandboxMode: false,
          secretAccessGranted: false
        });
        if (decision.effect === "deny" && decision.code !== "ISOLATION_REQUIRED" &&
            decision.code !== "NETWORK_HOST_NOT_ALLOWED" && decision.code !== "SECRET_GRANT_REQUIRED") {
          return responseError(c, 403, decision.code, decision.reason);
        }
      }

      const elevated = needsHumanApproval(body.requestedCapabilities);
      const digest = taskPayloadDigest(body);
      const { data, error } = await db.rpc("sumaf_create_task", {
        p_user_id: c.get("user").id,
        p_workspace_id: body.workspaceId,
        p_task: body,
        p_payload_digest: digest,
        p_initial_state: elevated ? "awaiting_approval" : "queued",
        p_requires_approval: elevated,
        p_trace_id: c.get("traceId")
      });
      if (error) {
        if (error.message?.includes("IDEMPOTENCY_CONFLICT")) return responseError(c, 409, "IDEMPOTENCY_CONFLICT", "The idempotency key was already used with a different task payload.");
        throw error;
      }
      const result = Array.isArray(data) ? data[0] : data;
      return c.json({ task: result, accepted: true, executionStarted: false }, 202);
    } catch (error) {
      console.error("create_task_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 500, "GATEWAY_ERROR", "The task could not be persisted.");
    }
  });

  app.get("/api/v1/tasks", async (c) => {
    const workspaceId = c.req.query("workspaceId");
    if (!workspaceId) return responseError(c, 400, "WORKSPACE_REQUIRED", "workspaceId query parameter is required.");
    try {
      if (!await membership(c, workspaceId)) return responseError(c, 403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
      let query = db.from("sumaf_tasks").select("id,workspace_id,project_id,kind,state,requested_capabilities,trace_id,created_at,updated_at,approval_id").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(50);
      if (c.req.query("projectId")) query = query.eq("project_id", c.req.query("projectId"));
      if (c.req.query("cursor")) query = query.lt("created_at", c.req.query("cursor"));
      const { data, error } = await query;
      if (error) throw error;
      return c.json({ tasks: data || [], nextCursor: data?.length === 50 ? data[data.length - 1].created_at : null });
    } catch (error) {
      console.error("list_tasks_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 500, "GATEWAY_ERROR", "Tasks could not be loaded.");
    }
  });

  app.get("/api/v1/tasks/:taskId/events", async (c) => {
    const taskId = c.req.param("taskId");
    const after = Number(c.req.query("afterSequence") || c.req.header("last-event-id") || 0);
    if (!Number.isSafeInteger(after) || after < 0) return responseError(c, 400, "INVALID_SEQUENCE", "afterSequence must be a non-negative integer.");
    try {
      const { data: task, error: taskError } = await db.from("sumaf_tasks").select("id,workspace_id").eq("id", taskId).maybeSingle();
      if (taskError) throw taskError;
      if (!task || !await membership(c, task.workspace_id)) return responseError(c, 404, "TASK_NOT_FOUND", "Task was not found.");
      return streamSSE(c, async (stream) => {
        let sequence = after;
        const deadline = Date.now() + 25000;
        while (Date.now() < deadline) {
          const { data, error } = await db.from("sumaf_task_events").select("sequence,event_type,data,occurred_at").eq("task_id", taskId).gt("sequence", sequence).order("sequence", { ascending: true }).limit(100);
          if (error) {
            await stream.writeSSE({ event: "gateway.error", data: JSON.stringify({ code: "EVENT_READ_FAILED" }) });
            break;
          }
          for (const event of data || []) {
            await stream.writeSSE({
              id: String(event.sequence),
              event: event.event_type,
              data: JSON.stringify({ sequence: event.sequence, occurredAt: event.occurred_at, data: event.data })
            });
            sequence = event.sequence;
          }
          if (data?.length) continue;
          await stream.writeSSE({ event: "heartbeat", data: JSON.stringify({ at: clock().toISOString() }) });
          await new Promise((resolve) => setTimeout(resolve, eventPollMs));
        }
      });
    } catch (error) {
      console.error("stream_events_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 500, "GATEWAY_ERROR", "Task events could not be streamed.");
    }
  });

  app.get("/api/v1/approvals", async (c) => {
    const workspaceId = c.req.query("workspaceId");
    if (!workspaceId) return responseError(c, 400, "WORKSPACE_REQUIRED", "workspaceId query parameter is required.");
    try {
      const member = await membership(c, workspaceId);
      if (!member || !isWorkspaceAdmin(member.role)) return responseError(c, 403, "APPROVAL_FORBIDDEN", "Workspace owner or admin role is required.");
      const { data, error } = await db.from("sumaf_approvals")
        .select("id,task_id,proposal_digest,action,scope,status,requested_by,expires_at,created_at")
        .eq("workspace_id", workspaceId)
        .in("status", ["pending", "approved", "rejected"])
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      const taskIds = (data || []).map((item) => item.task_id);
      let taskMap = new Map();
      if (taskIds.length) {
        const { data: tasks, error: taskError } = await db.from("sumaf_tasks")
          .select("id,project_id,kind,state,input,created_at")
          .in("id", taskIds).eq("workspace_id", workspaceId);
        if (taskError) throw taskError;
        taskMap = new Map((tasks || []).map((task) => [task.id, task]));
      }
      return c.json({ approvals: (data || []).map((item) => ({ ...item, task: taskMap.get(item.task_id) || null })) });
    } catch (error) {
      console.error("list_approvals_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 500, "GATEWAY_ERROR", "Approvals could not be loaded.");
    }
  });

  app.post("/api/v1/approvals/:approvalId/decision", async (c) => {
    let body;
    try { body = await c.req.json(); } catch { return responseError(c, 400, "INVALID_JSON", "Request body must be valid JSON."); }
    if (!body || !["approved", "rejected"].includes(body.decision) || !/^[a-f0-9]{64}$/.test(body.proposalDigest || "")) {
      return responseError(c, 400, "INVALID_DECISION", "decision and a SHA-256 proposalDigest are required.");
    }
    try {
      const { data: approval, error: approvalError } = await db.from("sumaf_approvals")
        .select("id,workspace_id,task_id,proposal_digest,status,expires_at")
        .eq("id", c.req.param("approvalId")).maybeSingle();
      if (approvalError) throw approvalError;
      if (!approval) return responseError(c, 404, "APPROVAL_NOT_FOUND", "Approval was not found.");
      const member = await membership(c, approval.workspace_id);
      if (!member || !isWorkspaceAdmin(member.role)) return responseError(c, 403, "APPROVAL_FORBIDDEN", "Workspace owner or admin role is required.");
      if (approval.proposal_digest !== body.proposalDigest) return responseError(c, 409, "PROPOSAL_DIGEST_MISMATCH", "The proposal changed after the approval was created.");
      if (approval.status !== "pending" || new Date(approval.expires_at) <= clock()) return responseError(c, 409, "APPROVAL_EXPIRED_OR_DECIDED", "The approval is no longer pending or has expired.");

      const { data, error } = await db.rpc("sumaf_decide_approval", {
        p_approval_id: approval.id,
        p_user_id: c.get("user").id,
        p_decision: body.decision,
        p_proposal_digest: body.proposalDigest,
        p_trace_id: c.get("traceId")
      });
      if (error) {
        if (error.message?.includes("APPROVAL_CONFLICT")) return responseError(c, 409, "APPROVAL_CONFLICT", "Approval state changed; reload before retrying.");
        throw error;
      }
      return c.json({ approval: data, executionStarted: false });
    } catch (error) {
      console.error("decide_approval_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 500, "GATEWAY_ERROR", "The approval decision could not be saved.");
    }
  });


  app.post("/api/v1/approvals/:approvalId/prepare-patch", async (c) => {
    try {
      const { data: approval, error: approvalError } = await db.from("sumaf_approvals")
        .select("id,workspace_id,task_id,proposal_digest,status,expires_at")
        .eq("id", c.req.param("approvalId")).maybeSingle();
      if (approvalError) throw approvalError;
      if (!approval) return responseError(c, 404, "APPROVAL_NOT_FOUND", "Approval was not found.");
      const member = await membership(c, approval.workspace_id);
      if (!member || !isWorkspaceAdmin(member.role)) return responseError(c, 403, "APPROVAL_FORBIDDEN", "Workspace owner or admin role is required.");
      if (approval.status !== "approved") return responseError(c, 409, "APPROVAL_NOT_GRANTED", "The proposal must be approved before patch preparation.");
      const { data: task, error: taskError } = await db.from("sumaf_tasks")
        .select("id,workspace_id,project_id,kind,input,state")
        .eq("id", approval.task_id).eq("workspace_id", approval.workspace_id).maybeSingle();
      if (taskError) throw taskError;
      if (!task || task.kind !== "code_change" || !task.project_id || !Array.isArray(task.input?.plan?.changes)) {
        return responseError(c, 409, "PATCH_SOURCE_UNAVAILABLE", "The approved task does not contain a project-bound code proposal.");
      }
      const { data: source, error: sourceError } = await db.from("sumaf_project_git_sources")
        .select("owner,repository,branch,status").eq("project_id", task.project_id)
        .eq("workspace_id", approval.workspace_id).maybeSingle();
      if (sourceError) throw sourceError;
      if (!source || source.status !== "active" || !gitProvider) {
        return responseError(c, 503, "GIT_SOURCE_UNAVAILABLE", "An active GitHub source is required to prepare this patch.");
      }
      const snapshot = await gitProvider.inspectRepository({ owner: source.owner, repo: source.repository, branch: source.branch });
      const prepared = preparePatchSet({ snapshotFiles: snapshot.files, changes: task.input.plan.changes });
      return c.json({
        approvalId: approval.id,
        taskId: task.id,
        repository: snapshot.repository,
        preparedPatch: prepared,
        persistence: "not_connected",
        message: "Patch validated against the latest bounded repository snapshot. No repository files were written."
      });
    } catch (error) {
      const code = typeof error?.message === "string" ? error.message : "";
      if (["INVALID_PATCH_SET","INVALID_SNAPSHOT_FILE","UNSAFE_SNAPSHOT_PATH","PATCH_FILE_TOO_LARGE",
        "PATCH_SNAPSHOT_TOO_LARGE","INVALID_PATCH","UNSAFE_PATCH_PATH","PATCH_TOO_LARGE",
        "PATCH_TARGET_NOT_IN_SNAPSHOT","PATCH_MUST_TARGET_ONE_FILE","PATCH_PATH_MISMATCH",
        "PATCH_OPERATION_NOT_SUPPORTED","PATCH_CONTEXT_MISMATCH","PATCH_RESULT_TOO_LARGE"].includes(code)) {
        return responseError(c, 409, code, "The approved patch could not be applied cleanly to the current repository snapshot.");
      }
      console.error("prepare_patch_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 500, "PATCH_PREPARATION_FAILED", "Patch preparation failed.");
    }
  });

  app.post("/api/v1/agents/plan", async (c) => {
    let body;
    try { body = await c.req.json(); } catch { return responseError(c, 400, "INVALID_JSON", "Request body must be valid JSON."); }
    if (!body || typeof body.workspaceId !== "string" || typeof body.goal !== "string" ||
        typeof body.idempotencyKey !== "string" || body.idempotencyKey.length < 16 || body.idempotencyKey.length > 256 ||
        (body.projectId !== null && body.projectId !== undefined && typeof body.projectId !== "string")) {
      return responseError(c, 400, "INVALID_AGENT_REQUEST", "workspaceId, goal and an idempotencyKey of 16-256 characters are required.");
    }
    const model = agentModel;
    if (!model) return responseError(c, 503, "AGENT_MODEL_UNAVAILABLE", "The agent model provider is not configured.");
    try {
      const member = await membership(c, body.workspaceId);
      if (!member) return responseError(c, 403, "WORKSPACE_FORBIDDEN", "Active workspace membership is required.");
      const granted = Array.isArray(member.capabilities) ? member.capabilities : [];
      if (!granted.includes("project.read")) return responseError(c, 403, "CAPABILITY_NOT_GRANTED", "project.read capability is required.");
      if (body.projectId) {
        const { data: project, error: projectError } = await db.from("sumaf_projects")
          .select("id,workspace_id").eq("id", body.projectId).eq("workspace_id", body.workspaceId).maybeSingle();
        if (projectError) throw projectError;
        if (!project) return responseError(c, 404, "PROJECT_NOT_FOUND", "The project does not exist in this workspace.");
      }
      let contextFiles = body.contextFiles || [];
      let repositoryIntelligence = null;
      if (body.projectId && contextFiles.length === 0) {
        const { data: source, error: sourceError } = await db.from("sumaf_project_git_sources")
          .select("owner,repository,branch,status").eq("project_id", body.projectId)
          .eq("workspace_id", body.workspaceId).maybeSingle();
        if (sourceError) throw sourceError;
        if (source?.status === "active") {
          if (!gitProvider) return responseError(c, 503, "GIT_PROVIDER_UNAVAILABLE", "Git provider is not configured.");
          const snapshot = await gitProvider.inspectRepository({ owner: source.owner, repo: source.repository, branch: source.branch });
          repositoryIntelligence = buildProjectIntelligence(snapshot);
          contextFiles = repositoryIntelligence.contextFiles;
        }
      }
      const proposal = await createAgentPlan({ model, goal: body.goal, contextFiles });
      const hasChanges = proposal.plan.changes.length > 0;
      if (hasChanges && !granted.includes("project.write")) {
        return responseError(c, 403, "CAPABILITY_NOT_GRANTED", "The proposed changes require project.write capability.");
      }
      const task = {
        taskId: randomUUID(),
        projectId: body.projectId || null,
        kind: hasChanges ? "code_change" : "repository_analysis",
        input: {
          goal: body.goal.trim(),
          plan: proposal.plan,
          proposalDigest: proposal.proposalDigest,
          contextFileCount: proposal.contextFileCount,
          repository: repositoryIntelligence?.repository || null,
          projectSummary: repositoryIntelligence?.summary || null,
          dependencies: repositoryIntelligence?.dependencies || null
        },
        requestedCapabilities: hasChanges ? ["project.read", "project.write"] : ["project.read"],
        idempotencyKey: body.idempotencyKey
      };
      const digest = taskPayloadDigest(task);
      const { data, error } = await db.rpc("sumaf_create_task", {
        p_user_id: c.get("user").id,
        p_workspace_id: body.workspaceId,
        p_task: task,
        p_payload_digest: digest,
        p_initial_state: hasChanges ? "awaiting_approval" : "queued",
        p_requires_approval: hasChanges,
        p_trace_id: c.get("traceId")
      });
      if (error) {
        if (error.message?.includes("IDEMPOTENCY_CONFLICT")) return responseError(c, 409, "IDEMPOTENCY_CONFLICT", "The idempotency key was already used with a different plan.");
        throw error;
      }
      const persisted = Array.isArray(data) ? data[0] : data;
      return c.json({
        plan: proposal.plan,
        proposalDigest: proposal.proposalDigest,
        task: persisted,
        requiresApproval: hasChanges,
        executionStarted: false
      }, 202);
    } catch (error) {
      const code = typeof error?.message === "string" ? error.message : "";
      if (["INVALID_GOAL", "INVALID_CONTEXT_FILES", "INVALID_CONTEXT_FILE", "UNSAFE_CONTEXT_PATH",
           "DUPLICATE_CONTEXT_PATH", "CONTEXT_TOO_LARGE", "INVALID_MODEL_PLAN", "INVALID_MODEL_CHANGE",
           "UNSAFE_MODEL_CHANGE_PATH", "PATCH_TOO_LARGE"].includes(code)) {
        return responseError(c, 400, code, "The agent request or generated proposal failed validation.");
      }
      console.error("agent_plan_failed", { traceId: c.get("traceId"), message: safeError(error) });
      return responseError(c, 502, "AGENT_PLANNING_FAILED", "The agent could not produce a valid plan.");
    }
  });

  app.notFound((c) => responseError(c, 404, "NOT_FOUND", "Route not found."));
  app.onError((error, c) => {
    console.error("unhandled_gateway_error", { traceId: c.get("traceId"), message: safeError(error) });
    return responseError(c, 500, "INTERNAL_ERROR", "An unexpected gateway error occurred.");
  });
  return app;
}
