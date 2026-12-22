# Local Runtime Agent

The local runtime agent is a paired device connector, not a sandbox.

Planned responsibilities: device identity and pairing; short-lived lease validation; heartbeat and capability negotiation; project-scoped file operations; policy-gated command requests; structured output and artifact upload; safe reconnect.

Android/Termux support must remain restricted. Do not enable arbitrary untrusted code execution until a genuine isolation backend is installed and tested.
