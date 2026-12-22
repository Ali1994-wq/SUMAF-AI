# Security Policy

SUMAF AI coordinates tools and execution environments. The security boundary is the runtime isolation layer, not the web UI or agent prompt.

## Reporting
Do not publish exploitable vulnerabilities in public issues. Until a dedicated security contact is configured, contact the repository owner privately through GitHub Security Advisories.

## Required safeguards
- Never commit API keys, access tokens, private keys, session cookies, or production credentials.
- Treat repository contents, tool output, web pages, and model output as untrusted input.
- Enforce authorization and policy on the server/runtime side; UI checks are not security controls.
- Use explicit command, filesystem, and network allowlists.
- Require approval for writes outside a disposable workspace, secret access, network access, and deployments.
- Run untrusted code only inside a disposable, resource-limited sandbox with no ambient credentials.
- Keep audit events for approvals, commands, network grants, and execution results.
- Android Termux, PRoot, a normal shell, and a browser iframe are not secure sandboxes.
