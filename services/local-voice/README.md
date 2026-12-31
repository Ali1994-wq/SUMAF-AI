# SUMAF AI Local Voice Engine

Local, open-source speaker enrollment and recognition companion service. Audio is processed in this service and is not forwarded to a cloud API. It stores only encrypted speaker embeddings; uploaded raw audio is discarded after each request.

## Run

1. Copy `.env.example` to `.env`; generate a Fernet key and a long random service token using the commands shown there.
2. Build and run: `docker build -t sumaf-local-voice .` then `docker run --env-file .env -p 127.0.0.1:8788:8788 -v sumaf-voice-data:/data sumaf-local-voice`.
3. Set `VOICE_CORS_ORIGINS` to the exact SUMAF AI origin (`https://sumaf-ai.vercel.app`) plus any local development origin you use. Restart the service after changing this setting. CORS only permits browser access; it does not make the local engine remotely reachable.\n4. Keep the port bound to loopback or a private VPN. Never expose it publicly. Keep both environment secrets private and back them up securely.
5. First startup downloads the open-source Resemblyzer model weights. Subsequent inference runs locally. No provider API key is used.

## API

Every `/v1/*` request requires `Authorization: Bearer $VOICE_SERVICE_TOKEN` and `X-SUMAF-User-ID: <authenticated-user-uuid>`.

- `GET /health`
- `GET /v1/speakers`
- `POST /v1/speakers` multipart: `name`, `speaker_type` (`owner` or `person`), `consent=true`, and 1-8 audio files in `samples`.
- `POST /v1/identify` multipart audio file field `audio`.
- `POST /v1/diarize` multipart audio file field `audio`.
- `DELETE /v1/speakers/{id}`

Each user ID is isolated in the local database. Only one owner voice is allowed per user. Repeated owner enrollment is idempotent: the API returns the already stored owner fingerprint and does not replace or delete it. Replacing an owner fingerprint is a separate, explicit delete-then-enroll operation. Consent is mandatory for each enrolled speaker.

## Limits and safety

This first engine uses Resemblyzer embeddings with window-based clustering for diarization. It is an experimental local baseline, not a forensic identity system. Short speech, noise, overlap, illness, microphone changes and similar voices can cause errors. It must not be used alone for authentication, access control, financial approval or other high-impact decisions. Use explicit consent for every person, and delete their template on request.

The local model is downloaded at first startup, so the first initialization requires network access. The service itself does not send audio or embeddings to an external provider. Model weights and dependencies retain their respective licenses; review them before commercial redistribution.
