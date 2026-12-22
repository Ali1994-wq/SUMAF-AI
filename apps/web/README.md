# SUMAF AI Web Workspace

The first interactive Code Workspace includes:
- Supabase email/password sign-in using the public anon key.
- Workspace and project selection with membership-scoped data.
- Public GitHub repository connection through the authenticated Gateway.
- Repository intelligence and a bounded file explorer.
- Read-only Monaco source editor.
- Agent planning requests with a review-only Monaco Diff Editor.
- Proposal digest and explicit awaiting-approval state display.

## Local development

1. Copy `.env.example` to `.env.local`.
2. Set:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_GATEWAY_URL` (the base URL of the deployed SUMAF Gateway)
3. Install dependencies from the monorepo root and run:

```bash
pnpm install
pnpm --filter @sumaf-ai/web dev
```

Build and test:

```bash
pnpm --filter @sumaf-ai/web build
pnpm --filter @sumaf-ai/web test
```

## Security boundary

Only the Supabase public anon key is allowed in browser configuration. Never use a service-role key, OpenRouter key, GitHub personal access token, or runtime credential in Vite environment variables. The browser sends the user's Supabase access token to the Gateway. Monaco source and diff views are read-only. This workspace does not apply patches, commit, push, execute commands, or deploy code.

## Current limitations

- The Gateway must be deployed and its database migrations applied before live use.
- The connected GitHub adapter currently supports public repositories only.
- Existing projects must already exist in the selected workspace.
- Approval decisions are not yet exposed in this UI.
- No patch application or runtime execution is implemented.
