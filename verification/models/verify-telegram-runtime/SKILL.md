---
name: verify-telegram-runtime
description: Model-check the Telegram bot runtime — polling lifecycle, TelegramWorkLedger generations, chatBuffers coalescing, TelegramUpdateOffsetStore deduplication, wc:/cg:/lang: callbacks, /start, /sync, /update self-update, and makeBotShutdown — with TLC TLA+. Use before and after any change to packages/core/src/channels/telegram.ts, packages/core/src/channels/telegram-work-ledger.ts, packages/core/src/channels/telegram-update-offsets.ts, packages/core/src/channels/telegram-command-usage.ts, packages/core/src/channels/npm-telegram-host.ts, packages/core/src/updater.ts (selfUpdate), or packages/core/src/run-binary.ts (makeBotShutdown and Telegram mode boot).
---

# Verify Telegram bot runtime

This skill model-checks the Telegram bot runtime state machines against live TypeScript code using TLC TLA+: polling health and lifecycle, `TelegramWorkLedger` generation sealing and draining, `chatBuffers` coalescing and scope binding, `TelegramUpdateOffsetStore` replay deduplication, middleware ordering, `/start`, `/sync`, `/update` self-update, `wc:`/`cg:`/`lang:` callbacks, and `makeBotShutdown`.

Sync commit: `2d6f15d61`. Every model action, code fact, and function fingerprint in `references/coverage.json` was last confirmed at that commit.

## When to run it

Run the check before and after changing any file in the coverage table below. If covered functions changed since the sync commit without re-confirmation, the script exits `3` (`STALE`) and lists every changed anchor.

To check git history for covered files since the sync commit:

```bash
git log --oneline 2d6f15d61..HEAD -- packages/core/src/channels/telegram.ts packages/core/src/channels/telegram-work-ledger.ts packages/core/src/channels/telegram-update-offsets.ts packages/core/src/channels/telegram-command-usage.ts packages/core/src/channels/npm-telegram-host.ts packages/core/src/updater.ts packages/core/src/run-binary.ts
```

## Run

From the repository root:

```bash
node verification/models/verify-telegram-runtime/scripts/check.ts
```

Options:

- `--model <name>` runs one model (`polling-lifecycle` or `dispatch-coalescing`).
- `--trace <Rule>` runs one rule and prints every variable that changed on each step.
- `--confirm` records refreshed fingerprints and the sync commit in `references/coverage.json` after you verify the models still match committed code.

Requirements:

- Node 24+ and Java 11+. The script locates Java via `JAVA`, `JAVA_HOME`, `java` on `PATH`, or mise-installed JDKs.
- TLC 1.7.4 (`tla2tools-1.7.4.jar`), cached and SHA-256-verified in `~/.cache/enduragent-verify/` (override with `TLA2TOOLS`). First run downloads it automatically if missing.

What one run checks:

1. Extracts 17 boolean code facts across the two models from live TypeScript code via `scripts/facts.ts` (ignoring comments) and checks each committed `.cfg` matches them.
2. Runs TLC on `TypeOK` and every rule whose code facts say it holds.
3. Runs TLC on every rule with an active finding or regression and prints its shortest counterexample.
4. Runs TLC on the fixed variant for every open finding (confirming the root-cause fixes make all rules hold across all interleavings).
5. Runs every rule's reachability witness (must fail, proving no rule passes vacuously) and every rule's broken-flag mutants (must fail, proving each rule catches regressions).
6. Compares every covered function's normalized source fingerprint against `references/coverage.json`.

Exit codes: `0` when models, code facts, findings, witnesses, broken variants, and fingerprints agree; `1` on a regression, unexpected hold/break, cfg drift, or model error; `2` when Java or TLC is unavailable; `3` when covered code changed since the sync commit.

## The two models and their rules

Never weaken an invariant to make a run pass. Findings in current code stay reported as findings until the product code is fixed.

### 1. Polling lifecycle, ledger generations, `/update`, and shutdown (`model/polling-lifecycle/TelegramPollingLifecycle.tla`)

| Rule | Plain promise | Harm when broken | Status at `2d6f15d61` |
| --- | --- | --- | --- |
| `FailedSelfUpdateNeverStrandsBot` | `/update` requires `isPrimaryOperator`, notifies and recovers/exits cleanly if `release.install` fails after `stopPolling()`, and runs clean shutdown (`closeRuntime`/`markCleanShutdown`) before exiting on success. | Any allowlisted sender (or anyone in `open` policy) can trigger `npm install -g`; a failed install leaves the bot a silent dead zombie with polling stopped; a successful install exits via raw `process.exit(0)` without `closeRuntime` or `markCleanShutdown`. | **Holds (guard; `TG-1` fixed)** |
| `PollingSuccessRequiresOkResponse` | `onPollingSuccess` fires only when Telegram's `getUpdates` JSON response has `ok === true`, never on `{ ok: false }` API errors (`500`, `429`, `401`, `409`). | Telegram API errors resolve through grammY's transformer stack before `callApi` throws `GrammyError`, falsely firing `onPollingSuccess` on failing polls. | **Holds (guard; `TG-2` fixed)** |
| `StoppedBotAdmitsNoRemainingBatchUpdates` | Once `stop()` seals polling in NPM mode, remaining updates in grammY's in-memory batch are never admitted or recorded in `TelegramUpdateOffsetStore`. | Remaining updates in grammY's `handleUpdates` loop get persisted in `TelegramUpdateOffsetStore` before shutdown kills their turns, permanently dropping Telegram re-deliveries after restart. | **Holds (guard; `TG-4` fixed)** |
| `ShutdownBoundsInlineCommandsAndRunsCleanup` | `/start` and `/sync` never block shutdown ahead of the 10 s drain timeout, a failing `deps.stop()` still runs `closeRuntime()` and `modelCatalog.shutdown()`, and `snapshot.release()` never orphans `#current` from `#generations`. | Inline `/start` or `/sync` stalls shutdown ahead of the 10 s drain race; a throwing `deps.stop()` skips `closeRuntime()` and `modelCatalog.shutdown()`; and `release()` removes `#current` from `#generations`, blinding later captures. | **Holds (guard; `TG-5` fixed)** |
| `ConcurrentStopPreservesInFlightStop` | Concurrent `stop()` calls never mark `scope.stopped = true` while the first `bot.stop()` offset-ack request is still in flight. | A second `stopPolling()` sees `bot.isRunning() === false`, resolves immediately, and flips `scope.stopped = true` while the first `bot.stop()` is still in flight, letting `captureDrain()` run early. | **Holds (guard; `TG-6b` fixed)** |
| `SealedGenerationBlocksDirectSend` | Once the active generation is sealed, `trackDirectSend` rejects new direct sends with `TelegramDirectSendSealedError`. | Direct `sendMessage` calls after polling seals can leak outbound sends past `captureDrain()` or race with shutdown. | **Holds (guard)** |

### 2. Dispatch, `chatBuffers` coalescing, offsets, and callbacks (`model/dispatch-coalescing/TelegramDispatchCoalescing.tla`)

| Rule | Plain promise | Harm when broken | Status at `2d6f15d61` |
| --- | --- | --- | --- |
| `FlushedBufferStaysInOriginalGeneration` | `flushBufferedChat` runs `dispatch` inside `ledger.runInScope(buf.scope, ...)`, so `captureDrain()` waits for buffered turns from a sealed generation instead of leaking them into the next generation and resolving early. | When generation 1 seals and generation 2 starts before a gen-1 `chatBuffer` flushes, `flushBufferedChat` tracks the turn on `#current` (gen 2) instead of `buf.scope` (gen 1), so `captureDrain().wait()` resolves while the gen-1 turn is still running. | **Holds (guard; `TG-3` fixed)** |
| `DuplicateSlashNeverFlushesActiveBuffer` | `dispatchNewUpdates(offsets)` runs before slash-command `flushBufferedChat`, so a deduplicated/replayed slash update never flushes an active coalescing buffer. | A replayed slash update (`update_id <= lastUpdateId`) flushes the athlete's active `chatBuffer` before `offsets.shouldDispatch` drops the duplicate, splitting a coalesced message into two turns. | **Holds (guard; `TG-6` fixed)** |
| `InlineCommandsNeverStallUpdateLoop` | `/start` and `/sync` offload slow `resetSession` and `operations.sync` work via `dispatch()` instead of blocking grammY's sequential `handleUpdates` loop. | Slow memory flush in `/start` or network sync in `/sync` stalls all subsequent messages and callbacks behind the sequential update loop. | **Holds (guard; `TG-5b` fixed)** |
| `CallbackFailureNotifiesAthlete` | `wc:` and `cg:` callbacks inside `dispatch()` notify the athlete on error instead of failing silently, and `wc:` guards against double-taps before slow execution. | Errors in `approvals.resolve` or `confirmations.confirm`/`cancel` are swallowed by `dispatch()`'s log-only catch with no reply to the athlete, and `wc:` leaves its inline keyboard clickable during slow execution so double-taps fire duplicate dispatches. | **Holds (guard; `TG-7` fixed)** |
| `RecordedOffsetPreventsReplay` | An update whose `update_id <= lastUpdateId` (within the 7-day epoch window) is never dispatched twice. | Restarting mid-turn or receiving a Telegram re-delivery would re-run the same message or `/update` command twice. | **Holds (guard)** |

## Open findings at `2d6f15d61`

None. Every rule in both models holds on current code.

## Fixed findings

- **TG-1 (CRITICAL, `FailedSelfUpdateNeverStrandsBot`), fixed in `4eb77c61e`**: `bot.command("update")` in `packages/core/src/channels/telegram.ts` now refuses any sender other than `host.authorization.isPrimaryOperator`. Its detached `void stopPolling().then(() => captureDrain().wait()).then(() => release.install(info.latest))` chain now replies `telegram.update.failed` with the manual `npm install -g` command when the install fails, and in every case ends in `release.shutdown()`, which `packages/core/src/run-binary.ts` wires to `makeBotShutdown` (`closeRuntime()`, `markCleanShutdown()`, exit). `packages/core/src/updater.ts` `selfUpdate()` no longer calls `process.exit(0)`. The three `finding: "TG-1"` keys are gone from `scripts/facts.ts`, so a revert of any part fails this check as a regression.
- **TG-2 (CRITICAL, `PollingSuccessRequiresOkResponse`), fixed in `2d6f15d61`**: `createSecuredBot()`'s `getUpdates` transformer fires `onPollingSuccess` only when `result.ok` is true and fires `onPollingFailure` on a `{ ok: false }` envelope.
- **TG-3 (HIGH, `FlushedBufferStaysInOriginalGeneration`), fixed in `2d6f15d61`**: `flushBufferedChat()` runs `runTurn(...)` inside `ledger.runInScope(buf.scope, ...)`, so a turn buffered by a sealed generation stays in that generation's drain.
- **TG-4 (HIGH, `StoppedBotAdmitsNoRemainingBatchUpdates`), fixed in `2d6f15d61`**: the first middleware in `createSecuredBot()` returns without calling `next` when `ledger.currentScope().sealed`, so later updates in grammY's in-memory batch never reach `dispatchNewUpdates(offsets)` and Telegram delivers them again after restart.
- **TG-5 / TG-5b (HIGH, `ShutdownBoundsInlineCommandsAndRunsCleanup`, `InlineCommandsNeverStallUpdateLoop`), fixed in `2d6f15d61`**: `/start` and `/sync` run their slow work in `dispatch()`. `/start` claims its engine-start slot first, and the slot stays held until `resetSession`, `workoutApprovals.discard` and `confirmations.clear` finish; `wc:` and `cg:` taps queue behind that slot, so an old conversation's button cannot apply during the reset. `makeBotShutdown()` catches a `deps.stop()` failure in its own `try`, then still runs `stopTimer`, `closeReference`, `closePrepared` and `shutdownCatalog`, and marks a clean shutdown only when stop and drain succeeded. `capture().release()` skips `this.#current`.
- **TG-6 / TG-6b (MEDIUM, `DuplicateSlashNeverFlushesActiveBuffer`, `ConcurrentStopPreservesInFlightStop`), fixed in `2d6f15d61`**: `dispatchNewUpdates(offsets, host.usage)` is registered before the slash-command flush middleware. `stopPolling()` shares one in-flight stop through the `inFlightStop` latch, and `stopCurrentGeneration()` marks the generation stopped inside its tracked work after the stop operation resolves.
- **TG-7 (HIGH, `CallbackFailureNotifiesAthlete`), fixed in `2d6f15d61`**: `wc:` and `cg:` dispatches catch errors and reply with the generic apology. `wc:` ignores a second tap for a chat while `inFlightWorkoutChats` holds it, and keeps the keyboard when `approvals.resolve` fails so the athlete can retry.

The `finding` keys for TG-2 to TG-7 are gone from `scripts/facts.ts` and both `.cfg` files set every constant to `TRUE`, so a revert of any fix fails this check as a regression.

## Read a result with `/statechart`

Read every counterexample — and any passing flow diagram you want to inspect or share — with the pstack `/statechart` skill. Pass the model's `.tla`, `.cfg`, and `view.ts`:

- `model/polling-lifecycle/TelegramPollingLifecycle.tla`, `model/polling-lifecycle/TelegramPollingLifecycle.cfg`, `model/polling-lifecycle/view.ts`
- `model/dispatch-coalescing/TelegramDispatchCoalescing.tla`, `model/dispatch-coalescing/TelegramDispatchCoalescing.cfg`, `model/dispatch-coalescing/view.ts`

### Telling a real bug from a modeling error

1. Replay TLC's printed step list 1-to-1 against the real Telegram runtime in a Vitest test (each TLA+ step maps to one synchronous JS turn, timer firing, or promise settlement). If the test reproduces the violation, it is a real product bug.
2. If the replay cannot fail because of a real guard the model omitted, tighten the TLA+ action guard to match the code — never weaken an invariant or witness.
3. If `check.ts` reports a TLC execution error (e.g. `UNCHANGED` warning or syntax error), fix the `.tla` spec.

## Updating the verification after an intended code change

1. Run `node verification/models/verify-telegram-runtime/scripts/check.ts` before editing to see the current baseline.
2. Edit product code and run `check.ts` again. Touched functions appear under `STALE`; when you fix a finding, its fact in `scripts/facts.ts` flips and its rule moves from `BREAKS (finding ...)` to `holds`. Delete that cause's `finding` key in `scripts/facts.ts` so a later revert fails as a regression instead of passing as a known finding, update the committed `.cfg` to match the new code facts, and document the fix here.
3. If a fix uses a different code structure than `scripts/facts.ts` matches, update the fact extractor in `scripts/facts.ts` (reading live code only, never comments) and keep the model's `.cfg` constants synced with the printed code facts.
4. If the control flow changed, update the corresponding `.tla` action so every synchronous JS turn between `await`s remains one atomic TLA+ step.
5. Commit the covered product code first. Only after confirming every changed function matches its TLA+ model, run `node verification/models/verify-telegram-runtime/scripts/check.ts --confirm`, update the sync commit at the top of this file, and commit the updated skill files.
6. If covered code drifted across commits that did not recheck this skill, use `/maintain-formal-verification-skill` to bring the models, facts, and fingerprints back in line.

## Coverage record

Every model and its fingerprinted source anchors in `references/coverage.json`:

| Model | Covered code |
| --- | --- |
| `polling-lifecycle` | `packages/core/src/channels/telegram.ts` (`createSecuredBot`, `waitForSnapshot`, `captureDrain`, `stopPolling`, `dispatchNewUpdates` middleware, `/start`, `/sync`, `/update`, `void stopPolling()`, `sendMessage`); `packages/core/src/channels/telegram-work-ledger.ts` (`trackUpdate`, `trackDirectSend`, `startGeneration`, `stopCurrentGeneration`, `captureSealedGenerations`, `capture/release`); `packages/core/src/channels/telegram-update-offsets.ts` (`recordSelfUpdate`); `packages/core/src/channels/telegram-command-usage.ts` (`dispatchNewUpdates`); `packages/core/src/channels/npm-telegram-host.ts` (`createNpmTelegramHost`); `packages/core/src/updater.ts` (`selfUpdate`); `packages/core/src/run-binary.ts` (`makeBotShutdown`, Telegram mode boot) |
| `dispatch-coalescing` | `packages/core/src/channels/telegram.ts` (`dispatch`, `flushSnapshotBuffers`, `waitForSnapshot`, `captureDrain`, `runTurn`, `flushBufferedChat`, `bufferChatMessage`, slash-flush middleware, `dispatchNewUpdates` middleware, `/start`, `/sync`, `lang:`/`wc:`/`cg:` callbacks); `packages/core/src/channels/telegram-work-ledger.ts` (`startGeneration`, `captureSealedGenerations`); `packages/core/src/channels/telegram-update-offsets.ts` (`shouldDispatch`, `recordSelfUpdate`); `packages/core/src/channels/telegram-command-usage.ts` (`dispatchNewUpdates`) |

## Bounds, assumptions, and exclusions

Bounds checked by `scripts/check.ts` (full run finishes in ~24 s):

- `polling-lifecycle`: 2 generations (`gen \in {1, 2}`), 1 pending remaining in-memory batch update, 1 concurrent `stopPolling()` interleaving, 1 inline `/start` or `/sync` command, 1 `/update` or `makeBotShutdown` sequence (89 distinct states on current code `2d6f15d61`).
- `dispatch-coalescing`: 2 generations (`genStage \in {"gen1-open", "gen1-sealed", "gen2-open"}`), 1 chat coalescing buffer, `lastUpdateId \in {0, 1, 2}` within the 7-day epoch window (`UPDATE_ID_EPOCH_INACTIVITY_MS`), 1 inline `/start` or `/sync` command, 1 active `wc:` or `cg:` callback with double-tap interleaving (915 distinct states on current code `2d6f15d61`).

Assumptions:

- Each TLA+ action corresponds to one synchronous JS turn between `await`s, a single timer callback, or a single promise settlement.
- GrammY's `ApiClient.callApi` returns raw `{ ok: boolean }` envelopes through `bot.api.config.use` transformers before throwing `GrammyError`, and `Bot.handleUpdates` iterates sequentially over its in-memory `updates` array without re-checking `this.pollingRunning` between elements.
- `TelegramUpdateOffsetStore` replay protection is checked within the active 7-day epoch window (`UPDATE_ID_EPOCH_INACTIVITY_MS`); after 7 days of inactivity, `shouldDispatch` intentionally resets `lastUpdateId` to `0` to handle Telegram epoch resets.
- `npm-telegram-host.ts` supplies no `host.invocations` queue (desktop invocation serialization is out of scope for NPM mode).

Not covered by these models:

- Telegram HTML markdown conversion and chunking (`packages/core/src/channels/telegram-html.ts`: `markdownToTelegramHtml`, `chunkHtml`, `sendLongMessage`), typing heartbeats, and `resendCache` TTL eviction.
- Allowlist/pairing auth policy (`telegram-access.ts`, `allowed-senders.ts`, `operator-capture.ts`).
- Wall-clock durations (`CHAT_COALESCE_MS = 1_500`, `SHUTDOWN_DRAIN_TIMEOUT_MS = 10_000`, `UPDATE_ID_EPOCH_INACTIVITY_MS = 7 d`).
- Disk I/O failure fail-open behavior in `TelegramUpdateOffsetStore.shouldDispatch()` (intentionally fails open on corrupt/unwritable disk).
