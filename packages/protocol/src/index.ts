/** Versioned, language-neutral contracts for SUMAF AI components. */
export const PROTOCOL_VERSION = "1.0" as const;

export type TaskKind = "question" | "repository_analysis" | "code_review" | "code_change" | "test" | "build" | "deployment";
export type TaskState = "created" | "queued" | "claimed" | "running" | "awaiting_approval" | "completed" | "failed" | "cancelled";
export type Capability = "project.read" | "project.write" | "terminal.execute" | "git.read" | "git.write" | "network.access" | "secret.read" | "artifact.publish" | "deployment.execute";

export interface TaskRequest {
  protocolVersion: typeof PROTOCOL_VERSION;
  taskId: string;
  workspaceId: string;
  projectId: string | null;
  kind: TaskKind;
  input: Record<string, unknown>;
  requestedCapabilities: Capability[];
  traceId: string;
  idempotencyKey: string;
}

export interface TaskEvent<T = Record<string, unknown>> {
  protocolVersion: typeof PROTOCOL_VERSION;
  eventId: string;
  taskId: string;
  traceId: string;
  sequence: number;
  type: "task.created" | "task.progress" | "approval.required" | "patch.proposed" | "execution.output" | "artifact.created" | "task.completed" | "task.failed";
  occurredAt: string;
  data: T;
}

export interface ApprovalRequest {
  approvalId: string;
  taskId: string;
  proposalDigest: string;
  action: string;
  scope: Record<string, unknown>;
  policyVersion: string;
  expiresAt: string;
}

export interface RuntimeLease {
  leaseId: string;
  deviceId: string;
  workspaceId: string;
  projectId: string | null;
  taskId: string;
  capabilities: Capability[];
  issuedAt: string;
  expiresAt: string;
  traceId: string;
}

export type IsolationBackend = "gvisor" | "firecracker";

export interface ExecutionLimits {
  cpuMillis: number;
  memoryMiB: number;
  timeoutSeconds: number;
  pids: number;
  diskMiB: number;
}

export interface ExecutionSpec {
  taskId: string;
  workspaceId: string;
  projectId: string | null;
  payloadDigest: string;
  commandId: string;
  args: string[];
  limits: ExecutionLimits;
  networkHosts: string[];
  requestedCapabilities: Capability[];
}

export interface RuntimeAttestation {
  runtimeId: string;
  backend: IsolationBackend;
  hostOS: "linux";
  issuedAt: string;
  expiresAt: string;
  noAmbientSecrets: true;
  ephemeralWorkspace: true;
  readOnlyHostRoot: true;
  networkDefaultDeny: true;
  signature: string;
  keyId: string;
}

export interface ExecutionLease {
  leaseId: string;
  taskId: string;
  workspaceId: string;
  payloadDigest: string;
  capabilities: Capability[];
  issuedAt: string;
  expiresAt: string;
}

export interface SignedExecutionLease extends ExecutionLease {
  keyId: string;
  signature: string;
}

export interface RuntimeResult {
  taskId: string;
  executionId: string;
  status: "succeeded" | "failed" | "rejected" | "timed_out";
  exitCode: number | null;
  summary: string;
  artifacts: Array<{ name: string; mediaType: string; digest: string }>;
  traceId: string;
}

export interface ProtocolError {
  protocolVersion: typeof PROTOCOL_VERSION;
  error: { code: string; message: string; retryable: boolean; traceId: string };
}
