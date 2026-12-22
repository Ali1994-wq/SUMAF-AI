# SUMAF AI Policy Engine

A dependency-free authorization decision module for trusted SUMAF AI services and runtime adapters.

## Security model

- **Default deny:** unknown actions and missing capabilities are denied.
- **Capability checks:** each registered action maps to one explicit capability.
- **Human approval:** project writes, Git writes, network requests, publishing, deployments, terminal execution and secret reads require an approval identifier present in trusted context.
- **Isolation gate:** terminal execution is denied unless the trusted runtime reports a verified isolation backend.
- **Path scope:** project paths must be relative and cannot traverse above the project root.
- **Network scope:** requests must use HTTP(S) and match an exact host or an explicitly configured \`*.example.com\` subdomain pattern.
- **Secret scope:** secret reads require a separate server-side grant in addition to capability and approval.

## API

\`\`\`js
import { evaluatePolicy } from "@sumaf-ai/policy";

const decision = evaluatePolicy(
  { action: "project.write", path: "src/app.ts", approvalId: "approval-123" },
  {
    grantedCapabilities: ["project.write"],
    approvedActions: ["approval-123"]
  }
);
\`\`\`

A decision is one of \`allow\`, \`deny\`, or \`require_approval\`. Callers must treat every result other than \`allow\` as non-executable.

## Enforcement boundary

This package returns decisions; it does not execute commands or access files or networks. A runtime must independently enforce the decision. Path checks are lexical: the runtime must resolve symlinks and verify the final real path remains inside the project root. Approval records must be loaded from trusted server-side state and bound to the task, actor, action, scope, proposal digest and expiry. Never trust approval IDs or sandbox claims supplied by the browser or model.
