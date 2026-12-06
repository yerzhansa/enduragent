---
name: verify-npm-cli-lifecycle
description: Formally verify the npm CLI binary lifecycle, crash breadcrumbs, terminal REPL line serialization, Reference sync Scheduler, session-lock shutdown drain, memory flush / reset archive durability, Codex OAuth multi-process refresh, and Intervals.icu credential health and rate-limit guards with TLC TLA+ models. Use before or after changing packages/core/src/run-binary.ts, packages/core/src/process-guard.ts, packages/core/src/reference/sync/scheduler.ts, packages/core/src/reference/runtime.ts, packages/core/src/intervals-rate-limit.ts, packages/core/src/intervals-credential-health.ts, packages/core/src/auth/profiles.ts, packages/core/src/agent/conversation-store.ts, packages/engine/src/agent/session-lock.ts, packages/engine/src/agent/memory-flush.ts, packages/engine/src/agent/chat-memory-flusher.ts, or packages/engine/src/agent/coach-agent.ts.
---

# Verify npm CLI Lifecycle & Auth/Network Guards

This skill formally verifies the npm CLI runtime and Intervals/OAuth guards against live TypeScript code using **TLC (TLA+ model checker, `tla2tools@1.7.4`)**. Code facts are extracted directly from the live TypeScript AST/blocks (comments stripped) in `scripts/facts.ts` and fed into two bounded TLA+ models, along with reachability witnesses, `breakWith` mutant proofs, and `fixedWith` proofs for any open finding. Findings `CLI-1`..`CLI-7` are fixed, so all nine rules are regression guards: a broken guard exits `1`.

Always read every TLC result with the **`/statechart`** skill. When an invariant breaks, `/statechart` shows the shortest counterexample path in plain words; when a check passes, `/statechart` draws how the system moves between states.

## Coverage & Sync Record

**Last confirmed sync commit:** `7619b98c5`

| Model | Scope | Covered Files & Functions |
| --- | --- | --- |
| `model/cli-runtime/CliReplSchedulerMemory.tla` | CLI boot/exit crash breadcrumbs, terminal REPL line concurrency, `Scheduler` failed-boot delay and re-entrant `start()`, `drainSessionLocks()` chained flush drain, memory flush (`pendingFlushMessages` vs `.reset` `.flush-pending` disk archive, pre-compaction `lastFlushMessageCount`, `recoverIntent`), and crash handler re-entrancy latch | `packages/core/src/run-binary.ts` (`runBinaryWithLanguage` boot/close/REPL); `packages/core/src/process-guard.ts` (`installCrashHandlers`, `logBootLine`, `markCleanShutdown`); `packages/core/src/reference/sync/scheduler.ts` (`Scheduler.start`, `stop`, `scheduleNext`); `packages/core/src/reference/runtime.ts` (`bootstrapReference`); `packages/engine/src/agent/session-lock.ts` (`withSessionLock`, `drainSessionLocks`); `packages/engine/src/agent/chat-memory-flusher.ts` (`flushNewMessages`, `markTurnPersisted`, `queueFlush`, `recoverResetArchive`); `packages/engine/src/agent/coach-agent.ts` (`settle`, recovery and turn-persisted calls into the flusher, pre-compaction flush, `resetSession`); `packages/engine/src/agent/memory-flush.ts` (`archiveMessagesAfter`); `packages/core/src/agent/conversation-store.ts` (`resetConversation`, `finishReset`, `recoverIntent`) |
| `model/auth-network/OAuthIntervalsGuards.tla` | Two-process Codex OAuth token rotation and reauth confirmation, Intervals.icu 403 health probe vs newer 401 race, and Intervals.icu 429 `Retry-After` monotonic backoff and short-circuit guard | `packages/core/src/auth/profiles.ts` (`refreshWithReauthConfirmation`, `getFreshToken`, `getFreshTokenExclusive`); `packages/core/src/intervals-credential-health.ts` (`markRejected`, `applyProbe`, `confirmForbidden`, `trackIntervalsCredentialHealth`); `packages/core/src/intervals-rate-limit.ts` (`respectIntervalsRetryAfter`) |

## One-command run

Run all models, code-fact checks, open-finding counterexamples, fixed-variant proofs, witnesses, and broken-variant mutants:

```sh
node verification/models/verify-npm-cli-lifecycle/scripts/check.ts
```

Focused invocations:

```sh
node verification/models/verify-npm-cli-lifecycle/scripts/check.ts --model cli-runtime
node verification/models/verify-npm-cli-lifecycle/scripts/check.ts --model auth-network
node verification/models/verify-npm-cli-lifecycle/scripts/check.ts --trace CleanCliExitClearsCrashBreadcrumb
```

Exit codes:
- `0`: every holding rule passes, every open finding breaks for its documented cause and holds when fixed, every witness and broken mutant fails, `.cfg` matches live code, and fingerprints match `references/coverage.json`.
- `1`: a regression on a holding guard, unexpected hold/break, broken witness or mutant, `.cfg` drift, or TLC error.
- `2`: Java 11+ or TLC `1.7.4` is unavailable (set `JAVA` or `TLA2TOOLS` to override auto-discovery).
- `3`: covered code changed since sync commit `7619b98c5` (re-audit models against the changed functions, then run `--confirm`).

## Properties checked (plain English)

| Rule | Model | Status at `7619b98c5` | Plain-English Promise | Harm if Broken |
| --- | --- | --- | --- | --- |
| `CleanCliExitClearsCrashBreadcrumb` | `cli-runtime` | **Holds (Guard, fixed `CLI-1`)** | Exiting the CLI REPL cleanly (`/quit`, `/exit`, or EOF `rl.close()`) deletes `last-run.json` via `markCleanShutdown`. | Next boot falsely logs `previous_run_unclean`, masking real crashes. |
| `ReplSerializesInputLines` | `cli-runtime` | **Holds (Guard, fixed `CLI-2`)** | While a CLI REPL line is executing (`engine.chat` or workout approval), a second input line cannot start concurrently. | Multi-line paste or typing ahead races approval prompts, `engine.chat`, `rl.question`, and `rl.prompt()`. |
| `SchedulerWaitsAfterFailedBootAndNoDuplicateLoops` | `cli-runtime` | **Holds (Guard, fixed `CLI-3`)** | After a failed initial `bootstrapReference` sync, `Scheduler` waits `intervalMs` instead of `0 ms`, and calling `start()` during an in-flight tick never spawns a second concurrent loop. | Failed cold start immediately slams `runSync` at `0 ms`, and re-entrant `start()` leaks a second timer loop `stop()` cannot cancel. |
| `RefreshReauthUsesFreshDiskToken` | `auth-network` | **Holds (Guard, fixed `CLI-4`)** | When Process 2 hits `reauth` because Process 1 already rotated the OAuth token on disk, `refreshWithReauthConfirmation` adopts the fresh disk token instead of re-rotating it. | Process 2 consumes Process 1's new single-use refresh token, triggering cascading `RefreshTokenReusedError` failures across processes. |
| `StaleResetNeverDropsUnflushedArchive` | `cli-runtime` | **Holds (Guard, fixed `CLI-5`)** | Neither in-RAM `pendingFlushMessages` nor a `.reset` `.flush-pending` disk archive is discarded without flushing (including across `recoverIntent`), and a failed pre-compaction turn never over-advances `lastFlushMessageCount` past persisted history. | Coaching memories from reset or compacted sessions are silently lost and later persisted turns are skipped. |
| `HealthProbeCannotClearNewer401` | `auth-network` | **Holds (Guard, fixed `CLI-6`)** | An earlier `403` health probe resolving `2xx` cannot clear a newer `401` credential rejection, and a concurrent shorter `429 Retry-After` cannot shrink an active longer backoff window. | Stale probes mask OAuth revocation for 10 minutes, and shorter `429` responses let callers resume hammering a rate-limited account early. |
| `ShutdownDrainsChainedSessionFlush` | `cli-runtime` | **Holds (Guard, fixed `CLI-7`)** | `drainSessionLocks()` during CLI shutdown waits for any `queueFlush` chained onto `locks` by an in-flight turn before settling and calling `process.exit(0)`. | Exiting mid-turn resolves the single-shot lock snapshot early and kills an in-flight memory flush on `process.exit(0)`. |
| `CrashHandlerReentrancyLatch` | `cli-runtime` | **Holds (Guard)** | A nested throw or second fatal event inside `uncaughtException`/`unhandledRejection` never re-enters `onDeath` twice. | Crash handler loops last-gasp logging and breadcrumb writes instead of exiting. |
| `RateLimitBlockShortCircuitsCalls` | `auth-network` | **Holds (Guard)** | While `blockedUntil` is active in `respectIntervalsRetryAfter`, subsequent requests fail fast with a synthetic `429` without hitting `baseFetch`. | Requests keep hitting intervals.icu during an active `Retry-After` window and extend bans. |

## Telling a real bug from a modeling error

When `check.ts` reports a failing invariant or regression:

1. Inspect the counterexample trace with **`/statechart`** (and `--trace <Rule>` if you want variable diffs per step).
2. Open the exact file and block named in `scripts/facts.ts` and the TLA+ action comment for each step of the trace.
3. Verify whether the live TypeScript code permits that exact sequence (confirm with a focused Vitest test in `packages/core` or `packages/engine`):
   - **If the real code exhibits the failure:** it is a **real bug**. Fix the product code, add a Vitest regression test, update the model's `.cfg` and remove `finding` from `breaksWhen` in `scripts/facts.ts` so the rule becomes a permanent holding regression guard.
   - **If the real code already blocks one of the steps:** it is a **modeling error** (or a stale regex extractor in `scripts/facts.ts`). Tighten the fact extractor or TLA+ action guard to match the real code—never weaken an invariant to make TLC pass.

## Updating the verification & advancing the sync commit

When covered code changes intentionally (or when bringing the skill back in line with `/maintain-formal-verification-skill`):

1. Re-read every function flagged as `STALE` by `check.ts` against its TLA+ actions and fact extractors in `scripts/facts.ts`.
2. Update the `.tla` model, `.cfg` constants, `view.ts` labels, and `scripts/facts.ts` extractors if needed. When a newly documented open finding is fixed in product code, remove its `finding` field from `breaksWhen` so future regressions exit `1`, and update its row in the table above.
3. Commit the covered product changes, then run:
   ```sh
   node verification/models/verify-npm-cli-lifecycle/scripts/check.ts --confirm
   ```
4. Update **Last confirmed sync commit** above **only after** confirming every model accurately describes the code at the new commit, then re-run `node verification/models/verify-npm-cli-lifecycle/scripts/check.ts` and verify exit code `0`.

## Scope, bounds, and exclusions

- **Bounds checked:**
  - `CliReplSchedulerMemory` (**1,577** distinct states on current code at `7619b98c5`, where every finding is fixed; **2,793** before the `CLI-1`, `CLI-2`, `CLI-3`, `CLI-5` and `CLI-7` fixes): 1 full CLI lifecycle (`boot -> repl -> closing/crashing -> exited/crashed -> rebooted`), up to 2 REPL input lines, 1 scheduled tick + 1 re-entrant `start()` attempt, 1 turn lock `P1` + 1 chained `queueFlush` `P2`, 1 RAM-vs-disk recovery flush cycle, 1 pre-compaction turn failure, and 1 interrupted explicit-reset intent.
  - `OAuthIntervalsGuards` (**1,078** distinct states on current code at `7619b98c5`, where every finding is fixed; **1,408** before the `CLI-4` and `CLI-6` fixes): 2 concurrent OS processes (`p1`, `p2`) competing over token generations `1..3` on `auth-profiles.json`, 1 in-flight `403` probe racing 1 newer `401`, and 2 concurrent requests returning `429` with long vs short `Retry-After` windows plus 1 subsequent call during backoff.
- **Not covered by these models:** Telegram bot mode (`makeBotShutdown` / `startNpmTelegramPolling`), LLM tool execution/streaming retries inside `CoachAgent`, cryptographic hashing or file-permission modes (`0o600`), wall-clock timer jitter, Windows-specific private path errors, and multi-chat concurrent session-lock contention beyond 1 chat ID.
