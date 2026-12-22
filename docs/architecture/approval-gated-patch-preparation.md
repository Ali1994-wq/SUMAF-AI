# Approval-Gated Patch Preparation

SUMAF AI separates authorization from execution.

## Flow

1. The Agent Planner persists a proposal and creates a pending approval bound to the task payload digest.
2. Only a workspace owner or admin can approve or reject it.
3. The decision endpoint records the decision through the database transaction and audit/event records. Approval alone does not execute work.
4. After approval, `POST /api/v1/approvals/{approvalId}/prepare-patch` reloads the latest bounded public GitHub snapshot.
5. The patch engine applies each unified diff in memory with zero fuzz, verifies project-relative paths and exact source context, and returns source/result SHA-256 digests.
6. If the branch changed and patch context no longer matches, preparation fails closed.

## Current guarantees

- No arbitrary filesystem paths.
- No new-file, delete-file, rename, or binary patch operations.
- Maximum 30 changed files, 50 KB total patch data, 100 KB per output file, and 1 MB input snapshot.
- Each patch must target exactly one existing file in the bounded snapshot.
- A digest is returned for the prepared patch set.
- Approval state is required before preparation.
- No GitHub write, local workspace write, shell command, test, build, or deployment is performed.

## Deliberate limitation

This stage prepares validated content in memory only. Persisting a working tree, applying changes to a sandbox, and creating Git branches/commits require the separate isolated runtime and write-back provider stages. The UI labels prepared content accordingly and keeps the editor read-only.
