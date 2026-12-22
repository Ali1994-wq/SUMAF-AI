# Project Intelligence and GitHub Read Integration

SUMAF AI can attach a public GitHub repository to a project and build a bounded project snapshot for the agent planner.

## API

### Connect a repository

`PUT /api/v1/projects/{projectId}/git-source`

Bearer authentication is required. The caller must be an active workspace member with `git.read`.

Request:

```json
{
  "workspaceId": "workspace UUID",
  "owner": "octocat",
  "repository": "hello-world",
  "branch": "main"
}
```

Only public GitHub repositories are supported by this adapter. Private repositories are rejected until a per-user or GitHub App installation-token adapter is implemented. No GitHub token is stored in the database.

### Inspect project intelligence

`GET /api/v1/projects/{projectId}/intelligence?workspaceId={workspaceId}`

Returns repository metadata, file/extension counts, detected entry points, dependency manifests, selected dependency lists, a README excerpt, and bounded context files.

### Use repository context in planning

When `POST /api/v1/agents/plan` includes a connected `projectId` and omits `contextFiles`, the Gateway reads the connected repository and supplies the selected context to the planner.

## Safety and limits

- GitHub API host is fixed; callers cannot supply arbitrary URLs.
- Owner and repository identifiers are strictly validated.
- Only public repositories are accepted.
- Git integration is read-only: no branch creation, commit, push, or write token.
- Repository content is untrusted input and must never be treated as system instructions.
- Tree limit: 5,000 entries; selected files: 20; total selected content: 100 KB; individual file: 20 KB.
- Environment files, common secrets/credentials directories, binary assets, dependency directories, and build outputs are excluded.
- File paths are validated before they are passed to the agent planner.
- Rate-limit and provider failures are returned as explicit API errors.

## Current limitations

This is a bounded first-pass index, not a persistent semantic/vector index. It does not yet support private repositories, GitHub webhooks, incremental indexing, commit diffs, branch write-back, or local Git remotes. Project intelligence is fetched on demand. The Gateway must be deployed with the new migration applied before these routes can be used.
