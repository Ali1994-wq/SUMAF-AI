# Multi-file application and game builder

## Project types

The project creation flow stores `project_type` and seeds a starter workspace:

- React/Vite web application
- feature-oriented large React application
- 2D Canvas game
- 3D Three.js game
- Godot 2D game
- Flutter mobile application

All starter files are stored in `sumaf_ai.project_files` and can be edited in the Monaco workspace.

## Chat-driven generation

When a selected project receives an explicit build/create request, SUMAF AI routes the request to a structured project-generation prompt. The model returns JSON containing up to 12 complete files (80 KiB aggregate, 16 KiB per file). Paths and extensions are validated; environment files, credentials, private keys, path traversal and oversized outputs are rejected. Existing files are updated and new files are inserted under the current workspace/project.

Large projects are generated incrementally: request one feature or module at a time, review the saved files, then ask for the next module. The generator does not execute generated code.

## Execution boundary

This feature creates and saves source files; it does not claim that a build or test passed. Running games, installing dependencies, executing tests, building APKs, or shipping large applications still requires a trusted isolated runtime. The current Firecracker/E2B host is not provisioned, so terminal execution remains disabled.
