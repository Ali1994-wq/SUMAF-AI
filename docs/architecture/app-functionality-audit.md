# SUMAF AI application action and data map

This document records which visible application actions have real side effects and which remain deliberately disabled.

## Authenticated application actions

| UI action | Real behavior | Data/service |
|---|---|---|
| Sign in / sign out | Supabase password authentication and session termination | Supabase Auth |
| Select workspace | Loads the user's active workspace records | `sumaf_ai.workspaces` |
| Select project | Loads project metadata and saved files | `sumaf_ai.projects`, `sumaf_ai.project_files` |
| Create project | Inserts a project scoped to the selected workspace | `sumaf_ai.projects` |
| Connect public GitHub repository | Reads repository metadata/tree and saves the source reference | GitHub API, `sumaf_ai.projects` |
| Refresh repository | Re-reads the public GitHub snapshot and merges saved local files | GitHub API, `sumaf_ai.project_files` |
| Select file / edit | Changes the editor's current in-memory document | Web client state |
| Save file | Inserts or updates the selected project file | `sumaf_ai.project_files` |
| Attach text files | Validates and inserts/updates selected files | `sumaf_ai.project_files` |
| Send chat message | Persists user message, calls authenticated inference Gateway, persists assistant response and usage | `sumaf_ai.conversations`, `sumaf_ai.conversation_messages`, Gateway |
| New chat | Starts a new conversation on the next submitted message | `sumaf_ai.conversations` |
| HTML preview | Renders the selected HTML in a restricted iframe; no server execution | Browser sandbox |
| Create APK | Uploads a ZIP archive to the authenticated build API and creates a database build job | `sumaf_ai.android_build_jobs`, private Storage bucket |
| Build status | Restores latest job and polls its server-side status | Android Build Edge Function, `sumaf_ai.android_build_jobs` |
| Download APK | Obtains a short-lived signed URL for the requesting user and downloads in the current browser tab | Private Storage bucket |

## Deliberately unavailable until a trusted runtime exists

- Terminal execution is disabled. It must not be presented as working before an isolated runtime and command policy are connected.
- APK jobs remain queued until an authenticated runner claims them. The Edge Function health response exposes `runnerConfigured` for operations checks.
- No arbitrary command input, release signing key, Git push, or deployment action is exposed by this UI.
- APK builds initially target debug APKs only. Release signing and Play Store AAB output are separate features.

## APK pipeline

1. The browser uploads a ZIP archive (maximum 48 MiB) to the authenticated Edge Function.
2. The function verifies the user session, active membership, and project/workspace relationship.
3. The archive is stored in the private `sumaf-ai-android-builds` bucket.
4. A scoped row is created in `sumaf_ai.android_build_jobs`.
5. A future Linux/Firecracker runner claims one queued job through the atomic database RPC, receives short-lived source-download and artifact-upload credentials, and builds in an isolated VM.
6. The runner reports the result; the Edge Function validates the artifact path and APK ZIP signature before marking the job successful.
7. The authenticated user receives a short-lived signed download URL.

## Activation blockers

The queue, database schema, private bucket, Edge Function, browser upload, status polling and download client are implemented. The dedicated Linux/KVM E2B Embed host, Android/Flutter SDK template, runner token, trusted host attestation and runner process are not provisioned. The API therefore fails closed and jobs stay queued until those dependencies are installed and tested.
