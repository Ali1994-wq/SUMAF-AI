# SUMAF AI provider connection audit

Audit baseline: 2026-12-23  
Repository: `Ali1994-wq/SUMAF-AI`  
Production origin currently used by the web app: `https://sumaf-ai.vercel.app`

## Important distinction

SUMAF currently has two different connection concepts:

1. **Identity sign-in** through Supabase Auth (`signInWithOAuth` / `linkIdentity`). This authenticates a person to SUMAF. A linked identity is not proof that SUMAF has an API access token for that provider.
2. **Workspace integration** through `sumaf-ai-integrations`. This verifies a provider credential server-side and stores it in Vault, scoped to the authenticated user and workspace.

The current catalog mixes these concepts. Google/Microsoft sign-in must not be shown as a connected Drive/OneDrive API integration unless a valid provider access token with the requested resource scopes is obtained and verified.

## Security requirements for the unified Connect flow

- Use Authorization Code flow; use PKCE with S256 wherever supported.
- Generate cryptographically random, single-use `state` per attempt and bind it to the authenticated SUMAF user, workspace, provider, and browser session.
- Validate exact redirect URI, provider/issuer, state, expiry, and one-time consumption. Do not accept a caller-supplied callback URL or arbitrary post-auth redirect.
- Keep client secrets and token exchange server-side only. Never put secrets in Vite/`NEXT_PUBLIC_*` variables, browser storage, logs, or chat.
- Request minimum scopes. Persist access/refresh tokens only through the service-role Vault path and the existing workspace membership check.
- Store provider identity and granted scopes separately from SUMAF login identity.
- Refresh expiring tokens server-side; revoke/delete Vault material on disconnect.
- Fail closed if provider configuration is absent, scope is insufficient, callback state is invalid, or token exchange/verification fails.
- Use distinct provider callback routes (or an equivalently strict provider-bound callback handler) to mitigate authorization-server mix-up. Never reuse the Supabase Auth callback as an integration callback.

These requirements follow OAuth 2.0 Security Best Current Practice (RFC 9700): exact redirect URI matching, CSRF protection, PKCE S256, and mix-up defenses.

## Catalog inventory (32 entries)

| Catalog ID | Display name | Existing mode | Intended connection class | Registration/configuration status |
|---|---|---|---|---|
| `supabase` | Supabase | API credential | API token | API-token path; no SUMAF OAuth client registration required |
| `github` | GitHub | API credential | OAuth App or fine-grained PAT | OAuth client registration and callback required for browser Connect; PAT remains fallback |
| `google` | Google | Supabase Auth OAuth | Sign-in identity only | Existing Supabase Auth provider; not a Google API connection |
| `google_drive` | Google Drive | Supabase Auth OAuth | Google OAuth API grant | Requires Drive scope, offline/refresh-token handling, and integration callback/token storage |
| `mega` | MEGA Cloud | Device/local authentication | Local device session | Not a conventional OAuth integration; retain separate local-auth flow |
| `vercel` | Vercel | API credential | OAuth integration or access token | OAuth client registration required for full browser Connect; token path remains fallback |
| `cloudflare` | Cloudflare | API credential | OAuth client or API token | OAuth client registration required; API token remains supported |
| `gitlab` | GitLab | API credential | OAuth application or personal access token | OAuth application registration required; PAT remains fallback |
| `bitbucket` | Bitbucket | API credential | OAuth consumer or API token | OAuth consumer registration required; API-token fallback must follow Atlassian's current auth format |
| `figma` | Figma | API credential | OAuth app or personal access token | OAuth app registration required; personal-token fallback |
| `notion` | Notion | API credential | Public OAuth integration or internal integration token | Public integration registration required for user Connect; internal token is workspace-admin configured |
| `slack` | Slack | API credential | OAuth v2 app installation | Slack app registration, redirect URL, and granular bot/user scopes required |
| `discord` | Discord | API credential | OAuth2 authorization or bot token | OAuth2 application registration required; bot token is a distinct server/bot credential |
| `dropbox` | Dropbox | API credential | OAuth app | Dropbox app registration, redirect URL, and least-privilege scopes required |
| `linear` | Linear | API credential | OAuth application or API key | OAuth app registration required; API key remains fallback |
| `canva` | Canva | API credential | Canva Connect OAuth | Canva integration registration and approved scopes required |
| `airtable` | Airtable | API credential | OAuth integration or personal access token | OAuth integration registration required; PAT remains fallback |
| `asana` | Asana | API credential | OAuth app or personal access token | OAuth app registration required; PAT remains fallback |
| `jira` | Jira | API credential | Atlassian OAuth 2.0 (3LO) or API token | Atlassian developer app and 3LO configuration required; API token remains fallback |
| `stripe` | Stripe | API credential | Restricted API key or Connect OAuth (where applicable) | Do not assume generic OAuth; choose Connect model based on the intended Stripe account relationship |
| `openai` | OpenAI | API credential | API key | API-key product; do not model as consumer sign-in OAuth |
| `openrouter` | OpenRouter | API credential | API key | API-key product; retain verified API-key flow |
| `huggingface` | Hugging Face | API credential | User access token or OAuth (product-specific) | Token path supported; OAuth requires a separately registered application and verified supported grant |
| `slack_oidc` | Slack Sign-in | Supabase Auth OAuth | Sign-in identity only | Must remain distinct from Slack workspace installation/API access |
| `discord_oauth` | Discord Sign-in | Supabase Auth OAuth | Sign-in identity only | Must remain distinct from Discord bot/OAuth API authorization |
| `notion_oauth` | Notion Sign-in | Supabase Auth OAuth | Identity provider capability to verify | Do not equate identity linking with Notion workspace API authorization |
| `figma_oauth` | Figma Sign-in | Supabase Auth OAuth | Identity provider capability to verify | Do not equate identity linking with Figma API authorization |
| `microsoft` | Microsoft | Supabase Auth OAuth | Sign-in identity only | Existing Supabase Auth provider; not a Microsoft Graph resource connection |
| `onedrive` | OneDrive | Supabase Auth OAuth | Microsoft Graph OAuth API grant | Requires Graph scopes, refresh-token handling, integration callback, and token verification |
| `zoom` | Zoom | Supabase Auth OAuth | Zoom OAuth app | Zoom app registration, redirect URL, and minimum scopes required |
| `spotify` | Spotify | Supabase Auth OAuth | Spotify OAuth app | Spotify developer app and redirect URI required; review current app-mode restrictions |
| `twitch` | Twitch | Supabase Auth OAuth | Twitch OAuth app | Twitch developer application and exact redirect URI required |

## Current implementation findings

- The web app's `startOAuth` calls Supabase Auth and uses `window.location.origin` as its redirect. This is a sign-in/identity flow, not a generic provider API-token exchange.
- The integrations Edge Function currently accepts a fixed allowlist of API credentials, verifies them against provider APIs, and stores them through the workspace-scoped Vault function.
- The API credential verifier currently has no OAuth authorization-start, callback, token exchange, refresh, or revocation lifecycle.
- The existing integration allowlist and SQL provider constraint do not yet cover every catalog entry (notably MEGA and the identity-only catalog IDs). Do not widen these allowlists until each provider has a deliberate credential model.
- No provider Client ID/Client Secret has been created or registered by this audit. Registration requires authorized access to each provider's developer console and, in some cases, app review/verification.

## Callback URI decision

Do not publish provider callback URLs as active until the callback handler is implemented and deployed. The intended route pattern is:

`https://sumaf-ai.vercel.app/api/integrations/oauth/<provider>/callback`

The route is a design target only, not a live endpoint. Each provider console must be configured with the exact deployed URI for that provider. If the callback is implemented as a Supabase Edge Function instead, use that function's final deployed URL consistently; do not mix the two patterns.

## Delivery sequence

1. Confirm this provider inventory and each provider's current OAuth product/scopes against its official developer documentation.
2. Implement workspace-bound OAuth transactions, callback validation, code exchange, token refresh, and Vault persistence on the server.
3. Add provider-specific configuration records (Client ID is public metadata; Client Secret is server-only) without hardcoding any user email.
4. Update the UI so each catalog item explicitly offers the supported connection mode; identity-only entries cannot display API-connected status.
5. Register SUMAF AI separately in each provider developer console, then enter credentials into server-side secret configuration.
6. Run unit/security tests, provider sandbox tests, CI, and production callback smoke tests before marking any provider as connected.

**Status:** audit and design baseline only. No live OAuth callback, provider app registration, Client ID, Client Secret, or provider connection is claimed by this document.


## Phase 1 OAuth implementation scope

The first server implementation intentionally enables only the providers whose current authorization flow has been explicitly configured in code:

- Google Drive (Google OAuth; confidential web client)
- OneDrive (Microsoft identity platform; confidential web client)
- Slack (OAuth v2; PKCE must be enabled in the Slack app configuration; read-only channel scope)
- Dropbox (OAuth code + PKCE public-client flow)
- Zoom (OAuth code + PKCE public-client flow)
- Spotify (Authorization Code with PKCE)

GitHub remains on the existing fine-grained personal access token path in this phase because a generic GitHub OAuth App `repo` scope would grant broader write access than the read-first integration policy. Discord, Notion, Figma, Twitch, Vercel, and Cloudflare remain unimplemented until their provider-specific authorization model and scope policy are verified.

The new function expects server-side environment variables:
- `SUMAF_OAUTH_GOOGLE_DRIVE_CLIENT_ID` and `SUMAF_OAUTH_GOOGLE_DRIVE_CLIENT_SECRET`
- `SUMAF_OAUTH_ONEDRIVE_CLIENT_ID` and `SUMAF_OAUTH_ONEDRIVE_CLIENT_SECRET`
- `SUMAF_OAUTH_SLACK_CLIENT_ID` (Slack app must have PKCE enabled; no client secret is sent in the PKCE exchange)
- `SUMAF_OAUTH_DROPBOX_CLIENT_ID`
- `SUMAF_OAUTH_ZOOM_CLIENT_ID`
- `SUMAF_OAUTH_SPOTIFY_CLIENT_ID`

Callback URIs are provider-specific:
`https://<SUPABASE_PROJECT_REF>.supabase.co/functions/v1/sumaf-ai-oauth/callback/<provider>`

The Edge Function must be deployed with `verify_jwt=false` because the provider callback is an unauthenticated redirect; its `/start` route independently validates the caller's Supabase JWT and workspace membership, and callback requests must pass a one-time, expiring, provider-bound state transaction before token exchange. Set `SUMAF_APP_ORIGIN=https://sumaf-ai.vercel.app`. Do not deploy until all configured callback URLs have been registered exactly at their providers.


### Exact production redirect URIs

Register these exact HTTPS callback URLs in the corresponding provider developer consoles:

- Google Drive: `https://bafggqlzhykdjejvbcko.supabase.co/functions/v1/sumaf-ai-oauth/callback/google_drive`
- Microsoft OneDrive: `https://bafggqlzhykdjejvbcko.supabase.co/functions/v1/sumaf-ai-oauth/callback/onedrive`
- Slack: `https://bafggqlzhykdjejvbcko.supabase.co/functions/v1/sumaf-ai-oauth/callback/slack`
- Dropbox: `https://bafggqlzhykdjejvbcko.supabase.co/functions/v1/sumaf-ai-oauth/callback/dropbox`
- Zoom: `https://bafggqlzhykdjejvbcko.supabase.co/functions/v1/sumaf-ai-oauth/callback/zoom`
- Spotify: `https://bafggqlzhykdjejvbcko.supabase.co/functions/v1/sumaf-ai-oauth/callback/spotify`

For Slack, enable PKCE in the Slack app settings before testing. For Zoom, enable its public-client OAuth/PKCE option. Dropbox and Spotify use their PKCE authorization-code flow. Google and Microsoft use confidential web clients; their client secrets must remain Edge Function secrets.
