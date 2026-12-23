# SUMAF AI Termux Worker

This worker runs on Android inside Termux and polls the SUMAF AI gateway over outbound HTTPS.

## Current execution scope

The worker accepts only fixed, allowlisted read-only handlers:

- `static_code_review`: static source checks; never runs submitted code.
- `static_data_profile`: CSV/JSON profiling.
- `static_analysis`: structural text analysis.
- `pwd`: reports the worker's fixed working directory.
- `node_version`, `python_version`, `git_version`: runs fixed version arguments using `subprocess.run` with argument arrays and no shell.

It does not accept arbitrary shell strings, arbitrary executable paths, user-supplied arguments, file writes, network commands, or submitted-code execution.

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
