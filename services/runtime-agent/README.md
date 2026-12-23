# Local Runtime Agent

The local runtime agent is a paired device connector, not a hostile-code sandbox.

The Termux executor foundation in `termux_executor.py` provides:
- project-relative file and directory operations with traversal and symlink-escape checks;
- bounded file reads/writes and protected credential/config paths;
- argv-only command execution (no implicit shell parsing);
- explicit approval gates for package installation, code execution, Git writes and network operations;
- bounded timeouts and stdout/stderr returned as structured results.

The runtime must receive the project root and approval state from trusted server-side task/lease records. Never accept either from model-generated free-form metadata without server validation. The Android app sandbox remains the outer permission boundary; this adapter is not equivalent to Firecracker/gVisor isolation.

The current deployed worker protocol still supports only fixed read-only command keys. This module is a tested local foundation and is not active in the production task queue until the gateway claim contract, database allowlist and worker integration are upgraded together.