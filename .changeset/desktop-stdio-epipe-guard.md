---
"@enduragent/desktop": patch
---

User-facing: Prevents Enduragent Desktop from showing an "Uncaught Exception: Error: write EPIPE" dialog when launched with closed stdout/stderr pipes.

Installs an early broken-pipe error guard (`EPIPE`, `EIO`, `ERR_STREAM_DESTROYED`) on `process.stdout` and `process.stderr` in `apps/desktop/src/main/index.ts`, adds an opt-in parent-stdin EOF exit guard (`ENDURAGENT_EXIT_ON_PARENT_STDIN_EOF=1`) for test fixtures, and ensures `launchDesktopFixture()` cleans up spawned Electron processes and scratch directories on exit, `SIGTERM`, `SIGINT`, `SIGKILL`, or Playwright test timeouts.
