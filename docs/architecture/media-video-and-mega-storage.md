# Media generation and MEGA storage

## Video generation

SUMAF AI exposes an authenticated Edge Function at `sumaf-ai-media`.

- Text-to-video provider: Runway Dev, model `kling_4_flash`.
- Endpoint: `POST /v1/text_to_video`; task status: `GET /v1/tasks/{id}`.
- Output URLs are temporary. The media function downloads a successful output and stores it in the private Supabase bucket `sumaf-ai-media`.
- The browser receives a short-lived signed URL only after workspace membership and job ownership are verified.
- User confirmation is required for every paid generation.
- The current estimate is USD 0.094 per output second at 720p. This is a provider estimate, not a SUMAF subscription charge.
- `RUNWAYML_API_SECRET` must be set as a Supabase Edge Function secret before the provider can be used. The deployed function deliberately reports `providerConfigured:false` while that secret is absent.

The API enforces a 3–20 second duration, a bounded prompt, fixed model, fixed output ratios, and a 200 MiB result ceiling. It does not expose a user-controlled URL or arbitrary provider endpoint.

## MEGA Cloud

SUMAF AI uses the official MEGAcmd scriptable client through `@sumaf-ai/storage`.

- Supported operations: account status, list, create folder, upload, download.
- All remote paths are confined to `/SUMAF-AI`.
- Local paths are confined to the configured project workspace.
- Commands are invoked as fixed executable names with argument arrays and `shell:false`.
- No delete, share, arbitrary command, password, master key, or session token is exposed to the AI or stored in Supabase.
- Authentication occurs out-of-band in MEGAcmd's own login prompt.

The database stores only connection metadata. The current Android/Termux deployment does not host MEGAcmd and no trusted desktop/Linux storage agent is attached, so the connection remains `pending_local_auth`; it is not represented as connected.

## No new infrastructure

This stage does not create a new Linux host, Firecracker host, or paid cloud resource. Video generation remains unavailable until the user configures their own Runway API secret and credits.
