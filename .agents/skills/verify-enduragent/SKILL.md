---
name: verify-enduragent
description: Verify affected Enduragent desktop behavior through isolated fixtures and existing executors. Use for desktop verification or UI QA of Chat, Setup, Settings connections, shell lifecycle, Calendar, and Activity review.
---

# Verify Enduragent

Verify only mapped, affected desktop behavior. Read repository instructions and [`references/features/README.md`](references/features/README.md), then read the selected feature page.

## Rules

- Preserve executor ownership; Playwright, Vitest, CDP, and manual checks are siblings.
- Never drive the operator's profile, athlete home, credentials, or production data.
- Keep desktop verification hidden with `ENDURAGENT_ACCEPTANCE_HIDDEN=1` and run Playwright with `--workers=1`; never disable hidden mode or request a visible window in a test or harness.
- Rebuild dependencies, renderer, and desktop before Electron integration tests.
- Run deterministic citations before live flows.
- Treat the fixture's `finally` cleanup as mandatory; never kill processes by name.
- Report `passed`, `failed`, `blocked`, or `verified-unreachable`, with a concrete prerequisite for the last status.

## Prepare

```bash
pnpm --filter '@enduragent/desktop^...' build
pnpm --filter @enduragent/desktop-renderer build
pnpm --filter @enduragent/desktop build
```

If a build fails, stop with the failed command. Do not drive stale `dist/` or `out/` output.

## Doctor

```bash
pnpm exec tsx .agents/skills/verify-enduragent/scripts/doctor.ts
```

Require `DOCTOR: ready to drive` and exit code `0` before the first Electron drive. Doctor checks Node, macOS, Electron, `apps/desktop/out` entry outputs (`main/index.js`, `main/daemon-utility.js`, `preload/index.cjs`, `renderer/index.html`) freshness against desktop and renderer source, and loopback on `127.0.0.1`. It reports leftover `/tmp/eap-*` and `/tmp/enduragent-e2e-*` directories without deleting them.

## Verify

Follow the exact commands and proof requirements on the selected feature page. For Playwright, retain its failure screenshot, trace, and log under `apps/desktop/test-results/e2e/`; a passing run is supported by its visible-state assertions and command result.

Treat proofs from the `first-run` and `ready` profiles as renderer-only: both run against a scripted engine RPC backend and do not prove engine side effects. Calendar and Activity review specs driven through `calendar-app.ts` run real local SQLite planning/calendar operations behind `launchDesktopFixture` with fakes at the intervals.icu and LLM boundaries. `desktop-app.ts` boots the real unpackaged main process and daemon utility over an isolated empty home, and does not prove packaged installs or live external services.

Run frozen scenario-catalog checks from the repository root with `pnpm --filter @enduragent/desktop check:verification-catalog`. `pnpm --filter @enduragent/desktop exec vitest run tests/windows-parity-scenarios.test.ts` fails because those citations are repository-relative.

Finish with `pnpm check:fixture-privacy`. Confirm the Electron fixture closed and report any retained evidence path. Upload only the PR before and after videos that `AGENTS.md` requires (recorded hidden against stubbed responses and synthetic data).
