# Contributing

## Requirements
- Node.js 22 or newer
- pnpm 9
- Git

## Workflow
1. Open an issue describing the problem or proposed change.
2. Create a focused branch.
3. Update protocol schemas whenever changing a component boundary.
4. Add tests for validation, authorization, state transitions, and failure paths.
5. Run `pnpm install`, `pnpm typecheck`, and `pnpm test`.
6. Open a pull request describing behavior, security impact, and test evidence.

## Design constraints
- Never commit credentials or private customer data.
- Do not bypass policy checks in UI or agent code.
- New runtime capabilities must be default-deny and documented with a risk class.
- Never claim sandbox isolation without adversarial tests on the target host.
