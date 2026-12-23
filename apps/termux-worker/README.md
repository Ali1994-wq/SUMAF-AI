# SUMAF AI Termux Worker

This worker runs on Android inside Termux and polls the SUMAF AI gateway over outbound HTTPS.

## Project execution contract

- Every local project task carries a server-validated `project_id`; the model never supplies an absolute filesystem root.
- The worker materializes the project file snapshot into its fixed local directory: `workspaces/<project_id>/`.
- Project file operations use relative paths only. Reads, lists, writes and directory creation use the non-approval `plan_diff` path. Delete and move are approval-gated.
- Project commands use argv arrays, an executable allowlist, bounded output and timeouts. They never invoke a shell string. Every code/test/build/package command requires a server-side approved task lease.
- Changed files are returned with the completion payload and persisted to `sumaf_ai.project_files`; the database trigger refreshes the project file index.
- The worker accepts the approval flag only from the Gateway claim response, which derives it from the database approval record. It ignores any approval value inside task input.

## Protected paths and limits

The executor rejects traversal, symlink escapes, credential/config paths, `.env` files, private-key formats and dependency/cache directories. Project snapshots and returned changes are bounded to 200 files and 5 MiB total; individual files are limited to 1 MiB. Task leases expire and are validated again when results are submitted.

## Security boundary

This is a project-scoped workspace adapter, **not a hostile-code sandbox**. The worker process still runs as the Termux app user. Setting the command working directory, HOME and TMPDIR to the project workspace reduces accidental access, but a permitted program or project script can still access other files available to that Android app user. Code execution is approval-gated. Do not run untrusted project code unless you accept that boundary; strict isolation requires a separate OS user, container or VM with only the project directory mounted.

## Local setup

Keep a non-empty `worker.token` in this directory, outside source control, with permissions 0600. The worker uses the configured project gateway URL and a scoped opaque token. The database stores only the token hash.

From the repository root:

```bash
cd apps/termux-worker
python -m py_compile worker.py
python -m unittest discover -s . -p 'test_*.py'
bash start-worker.sh
bash worker-status.sh
bash stop-worker.sh
```

The scripts resolve paths relative to their own location. Start validates Python and the token, sets a restrictive umask, and verifies that a stored PID belongs to this worker before treating it as running. Stop also checks process ownership and never signals an unrelated process if a PID has been reused.

The worker is intended to remain running in Termux. Android battery management may suspend it; disable battery optimization for Termux if continuous polling is required.
