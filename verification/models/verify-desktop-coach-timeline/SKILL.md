---
name: verify-desktop-coach-timeline
description: Formally verifies the desktop Coach timeline in SQLite (ADR-0093) with TLC, against the live TypeScript code. It covers the startup move and Try again, Delete history, live turns, proactive card posts, resolves and answers, background compaction and its memory flush watermark, all interleaved and crashed. Use when changing packages/coach/src/coach-timeline/ (wiring, delete-history, importer, import-plan, cards, sqlite-conversation-store, context-port, conversation-router), packages/kernel/src/coach-timeline/repository.ts, packages/engine/src/agent/ (compaction-job, compaction-scheduler, episode-summary's summarizeEpisode, memory-flush, continuous-conversation, chat-memory-flusher, session-lock, coach-agent flushHandled), proactive card start-up and callers (proactive-cards/wiring, sync-problem, ride-debrief), ride debriefs in plan-calendar-operations.ts and plan-calendar-review.ts, the ledger_append tool in packages/engine/src/sport/memory-tools.ts, or the timeline start in packages/coach/src/composition.ts.
---

# Verify the desktop Coach timeline

ADR-0093 ("The desktop keeps one continuous conversation with the coach") moves the desktop chat into one SQLite timeline. Many writers reach it between awaits: the startup move, Try again, Delete history, live turns, proactive cards and their receipts, and background compaction. The daemon can also die at any step. This skill checks every order of those steps in two small TLA+ models. Each model is tied to the code by flags that `scripts/facts.ts` reads from the live source.

The tool is TLC (`tla2tools` 1.7.4), because the question is whether async steps can happen in a bad order. `check.ts` downloads TLC and checks its SHA-256. It needs only Java 11+ and Node 24.

Read every result with the pstack `/statechart` skill. For a broken rule it shows TLC's shortest path in plain words. For a passing model it draws how the timeline moves between states. Give it the model's `.tla`, a config and the model's `view.ts`.

Both models are larger than the chart budget of `/statechart`, so it draws only the paths to broken rules. The committed `.cfg` lists every rule, since all of them hold. To read a fixed finding's old counterexample, copy the `.cfg` to a scratch folder and set that finding's flag to `FALSE`. `/statechart` checks rules only up to a state bound after the first break, so `check.ts` remains the authority on which rules hold.

- **Sync commit:** `9a189d2b1`
- **Models:**
  - `timeline-writers` ([CoachTimelineWriters.tla](model/timeline-writers/CoachTimelineWriters.tla)): the startup move and Try again (`runImport`), Delete history (`deleteConversationHistory`, `finishUnfinishedErasure`), a live turn, card post, resolve, Ride as planned and compact Not now, compaction, and one restart.
  - `flush-watermark` ([FlushWatermark.tla](model/flush-watermark/FlushWatermark.tla)): `coach_context_state.flushed_through_seq` through `flushEachPart` and `flushThrough`, with several parts of the chat waiting for their flush, a stretch that needs more than one job, aborts by a new message, provider errors, the daily maintenance budget, a new day, a change of the coach, Delete history and a daemon kill, from the two layouts the move leaves behind.

## When to run

Run it before and after any change to a file listed in [Covered code](#covered-code). To see whether one did, run `git log 9a189d2b1..HEAD -- <file>`, or just run the check: it exits 3 (STALE) when a covered function changed since the sync commit.

## Run

```bash
node verification/models/verify-desktop-coach-timeline/scripts/check.ts
```

- `--model timeline-writers` or `--model flush-watermark`: one model.
- `--trace <Rule>`: the shortest counterexample, with the fields each step changes.
- `--confirm`: check everything, then record the fingerprints and sync commit in `references/coverage.json`.

A full run takes about a minute. Exit codes: `0` everything agrees, `1` a problem (see below), `2` no Java or TLC, `3` STALE. A problem wins over a changed fingerprint: a run with both exits `1` and lists the changed functions after the problems. A lost anchor exits `3` at once, before any problem is checked.

## Read the result

| Output | Meaning | What to do |
| --- | --- | --- |
| `holds` | The rule holds in every order the model allows. | Nothing. |
| `BREAKS (finding …)` | A known open finding. There are none now. | Nothing, unless your change meant to fix it. |
| `BREAKS (REGRESSION: …)` and `PROBLEM` | A guard the code had is gone. | A real bug: restore the guard, or show why the rule no longer matters. |
| `holds (UNEXPECTED …)` | A finding's cause is still in the code, but the rule held. | The model no longer matches the code. Fix the model. |
| `BREAKS (UNEXPECTED: no known cause)` | A rule broke with every code guard in place. | Run `--trace`. If each step is real code, it is a new finding. If a step cannot happen in the code, fix the model. |
| `PROBLEM: <flag> now reads true, so the code no longer has the shape of finding TL-n` | The code a finding's flag reads changed. A fix flips the flag, and so can a rewording. (`reads false … again` is the reverse: a recorded fix is gone.) | Reproduce the finding against the real code, as its section below describes. If it is gone, follow [When a change is intended](#when-a-change-is-intended). If it is still there, fix the reader in `scripts/facts.ts`. |
| `STALE` | A covered function changed since the sync commit, or an anchor is gone. | Re-read the change against the model (below). |

To tell a real bug from a modeling error, walk the `--trace` steps against the code. Each step names a function in the code, and each step is the code between two awaits. If every step can happen in that order, it is a real bug. If one cannot, the model is wrong.

## Rules

### Holding (regression guards)

| Model | Rule | What it guarantees | Code guards (each break is caught) |
| --- | --- | --- | --- |
| `timeline-writers` | `CardsNeverStartContextBeforeMove` | (1) No card, receipt or Not now writes the first `coach_context_state` row before the move is done. | `CardAnswerWaitsForMove`; `CardPostWaitsForMove`; `CardResolveWaitsForMove` with `CardSourcesStartAfterMove` and `ResolveNeedsPostedCard` |
| `timeline-writers` | `LiveTurnsWaitForStartupMove` | (1) No live turn writes the first row before the first startup move attempt ends. | `OperationsPublishedAfterStartupMove` |
| `timeline-writers` | `ErasureFinishesBeforeImport` | (2) An unfinished Delete history finishes before any import, at startup and on Try again. | `ImportFinishesErasureFirst`, `LeftoverLegacyFilesMeanUnfinishedErasure` |
| `timeline-writers` | `ErasureKeepsLaterEntries` | (3) An erasure, even one finished after a restart, never deletes an entry written after its erasure row. | `ErasureBoundedBySeq` |
| `timeline-writers` | `ErasureFinishesBeforeCardWrite` | (5) While a recorded Delete history has not finished, no card or receipt is written. | `FailedEraseKeepsWritersPaused`, `PauseHoldsCardWrites`, `PauseWaitsForRunningCardWrites` |
| `timeline-writers` | `NoOrphanReceipt` | (6) Delete history never leaves a `card-resolved` receipt whose card is gone. | `EraseKeepsCardsWithReceipts`, `FailedEraseKeepsWritersPaused`, `ResolveNeedsPostedCard`, `PauseHoldsCardWrites`, `PauseWaitsForRunningCardWrites` |
| `timeline-writers` | `CompactionPausedWhileErasing` | (7) Compaction never flushes or summarizes entries an unfinished Delete history covers. | `FailedEraseKeepsWritersPaused`, `PauseStopsCompaction`, `PauseWaitsForRunningCompaction` |
| `flush-watermark` | `NoDoubleFlush` | (4) No flush writes memory again for turns an earlier flush wrote for, after an abort, a provider error, a Try again after live turns (also once Delete history moves `origin_seq`), or a live turn. | `FailedFlushAfterWriteAdvancesWatermark` with `WatermarkMovesAtFirstWrite`, `FlushWindowSkipsLegacyFlushed`, `DesktopTurnsSkipInRamFlusher`, `LegacyFlushedAnchoredOnLiveEntry` |
| `flush-watermark` | `NoDoubleFlushAcrossRestart` | (8) A daemon kill during a flush never makes the next flush write memory again for turns it already wrote for. | `WatermarkMovesAtFirstWrite`, `LegacyFlushedAnchoredOnLiveEntry` |
| `flush-watermark` | `NoSkippedTurn` | (9) `flushed_through_seq` never passes an entry that still needs a flush. A flush that starts with too few model calls for all its steps does not count. | `EraseKeepsUnflushedWindow`, `FlushFailureWithoutWriteKeepsWatermark`, `ExhaustedBudgetKeepsWatermark`, `SaveWithTooFewCallsWaits`, `FlushWindowStartsAtWatermark`, `OldestPartFlushesFirst`, `FirstWriteMovesWatermarkToPartEnd`, `StoppedPartHoldsNewerParts` |
| `flush-watermark` | `NoFlushSharedByParts` | (10) No flush reads entries of two parts of the chat while an episode still shows the border between them. | `EachPartHasItsOwnFlush` |
| `flush-watermark` | `SummaryKeepsItsCalls` | (11) A job that flushed after an older part of the same stretch was flushed still has every model call that its summary can use. That job or an earlier one of the same day, coach and daemon run flushed the older part. | `FurtherFlushKeepsSummaryCalls`, `LaterJobKeepsSummaryCalls`, `BrokenOffFlushIsRemembered` |
| `flush-watermark` | `NoFlushHeldBackWithoutCatchUp` | (12) The first flush of a job waits with calls for all its steps left only when an earlier job of the same day, coach and daemon run flushed an older part of the same stretch. | `OnlyOlderPartsAreRemembered`, `OlderPartMemoryNamesItsStretch`, `NewDayForgetsOlderPart`, `NewCoachForgetsOlderPart` |

`cards.post` has two callers: the proactive card sources, and the plan-calendar RPCs that post ride debriefs (`createRideDebriefs` in `plan-calendar-operations.ts`). The RPCs run right after a failed move, so `CardPostWaitsForMove` alone guards post. `cards.resolve` has one caller, the sync-problem source, which starts only after the move, and resolve needs a posted card. So `CardResolveWaitsForMove`, `CardSourcesStartAfterMove` and `ResolveNeedsPostedCard` back each other up. Breaking one or two of them leaves the rule holding, so the check breaks all three together. That proves the three matter together, not each one alone. `FailedFlushAfterWriteAdvancesWatermark` and `WatermarkMovesAtFirstWrite` pair up for `NoDoubleFlush`: once the watermark moves at the first write, the `catch` advance is a second line of defence.

### Fixed findings

The four findings below broke rules (5) to (9) at `6330ca8ee`. Each now has a code guard that the check reads, so reverting a fix reports `BREAKS (REGRESSION: …)`.

| ID | Rule | What broke | Fix |
| --- | --- | --- | --- |
| `TL-1` | `ErasureFinishesBeforeCardWrite`, `NoOrphanReceipt`, `CompactionPausedWhileErasing` | A Delete history step that threw after the erasure row released card writes and compaction while the erase was unfinished. | `lockPausingWriters` checks `unfinishedErasure` inside the lock. While one is left, it keeps its pause and retries `runImport` with backoff; the next call that finds nothing unfinished releases every kept pause. A held write is refused when the timeline stops. |
| `TL-2` | `NoOrphanReceipt` | An older-than Delete history erased a card posted before the cut-off and kept its receipt from after it. | `cutBeforeSplitPairs` also moves the cut-off back to the card of every `card-resolved` receipt it keeps. |
| `TL-3` | `NoDoubleFlushAcrossRestart` | A kill after a flush's first memory write, before `runMemoryFlush` returned, made the next job flush the same turns again. | `memory_write` and `ledger_append` await a `beforeWrite` that advances the watermark to the cut before they write. A kill later in that flush can lose its remaining writes, the loss the error path already accepts. |
| `TL-4` | `NoSkippedTurn`, `NoDoubleFlush`, `NoDoubleFlushAcrossRestart` | Delete history raised `flushed_through_seq` to `origin_seq - 1` past the move's surviving flush-pending segment, or past a Try again's legacy current segment. Keeping the watermark down alone made the next flush reread history the legacy chat had flushed, because the legacy-flushed filter was anchored on `origin_seq`, which Delete history moves. | `erase` raises the watermark only to just below the first kept entry in (`flushed_through_seq`, `origin_seq`) that a flush reads (`EraseKeepsUnflushedWindow`). `readLegacyFlushedThroughSeq` anchors the filter on the newest migrated legacy boundary above the first live entry, which Delete history does not move (`LegacyFlushedAnchoredOnLiveEntry`). |

## When a change is intended

1. Read the changed code against the steps of the model it touches. Each action's comment names the function it mirrors.
2. If the behavior changed, change the `.tla`, then the flags in `scripts/facts.ts`, then the committed `.cfg` values. A finding flag reads `false` while the code still has the finding's shape. When that shape is gone, the flag reads `true` and the check stops with a `PROBLEM` until the `.cfg` agrees. A rewording flips it too, so first reproduce the finding against the real code. Set the flag to `TRUE` in the `.cfg` only when the reproduction no longer fails. Then the cause in `breaksWhen` stops firing.
3. Run the check until it reports no `PROBLEM`. Then run `--confirm`.
4. Move the sync commit in this file (the line at the top and the `git log` example) to the commit that `--confirm` printed. Do this only after you have confirmed that the models describe the code at that commit. Update the rule and findings tables.

## Covered code

`scripts/facts.ts` (`COVERED`) lists every fingerprinted function. These are the files:

- `packages/coach/src/coach-timeline/`: `wiring.ts` (`createWriteHold`, `writeOnceMoved`, `isMigrated`, `cards`, `resumeWriters`, `lockPausingWriters`, `runImport`, `start`, `stop`), `delete-history.ts` (`cutBeforeSplitPairs` and the erase steps), `importer.ts` (`importCoachTimeline`, `migrationStateOf`, `writePlan`), `import-plan.ts` (`flushedThroughIndex`), `cards.ts` (`resolve`, `answer`), `sqlite-conversation-store.ts` (`insert`), `context-port.ts`, `conversation-router.ts` (`loadUnflushedResetArchive`)
- `packages/kernel/src/coach-timeline/repository.ts` (`recordErasure`, `readPendingErasure`, `erase`, `advanceFlushWatermark`, `readLegacyFlushedThroughSeq`), `packages/kernel-node/src/sqlite/database.ts` (`transaction`)
- `packages/engine/src/agent/`: `compaction-scheduler.ts`, `compaction-job.ts` (`chargedFlush`, `flushThrough`, `flushEachPart`, `runCompactionJob`), `episode-summary.ts` (`EPISODE_SUMMARY_MAX_CALLS`, `summarizeEpisode`), `memory-flush.ts` (`createFlushMemoryWriteTool`, `flushTools`), `continuous-conversation.ts` (`flush`), `chat-memory-flusher.ts`, `coach-agent.ts` (`flushHandled`), `session-lock.ts`; `packages/engine/src/sport/memory-tools.ts` (`createLedgerAppendTool`)
- `packages/coach/src/composition.ts` (`onMigrated`, `await timeline.start()`), `packages/coach/src/proactive-cards/wiring.ts` (`queue`, `start`), `proactive-cards/sync-problem.ts`, `proactive-cards/ride-debrief.ts` (`createRideDebriefs`), `packages/coach/src/plan-calendar-operations.ts` (`createRideDebriefs`), `plan-calendar-review.ts` (`verdictKept`)

## Scope and bounds

- **One step is the code between two awaits.** A `repository.transaction` is one step, because `openSqliteStorage` queues every other statement behind an open transaction.
- **`timeline-writers`:**
  - Timeline: at most 5 entries (one block of migrated history, one live turn, one card, its receipt, and one Not now receipt), two days (before and after a narrower cut-off), one Delete history, one restart.
  - Abstractions: compaction is one flush step and one commit step. The chat queue check and the erase cleanups are one step that can throw.
- **`flush-watermark`:**
  - Bounds: at most 6 entries, two live turns, one Delete history, one daemon kill.
  - Starting layouts: a first move with a flush-pending segment, a Try again after a live turn, and a Try again after a first live turn stopped before any reply (no model text). Live turns commit with model text or stopped before any reply.
  - Assumption: migrated history is older than every live entry, so an older-than Delete history that erases a live entry also erases all migrated history. A clock set backwards between the last legacy turn and the first live one breaks it, and so do legacy turns the old app wrote after a downgrade that Try again then moves. Either can make a later flush reread history the legacy chat flushed.
  - Abstractions: a job may start whenever the tail has new model entries. The calls of a day are counted in units: a whole flush (5 calls) is two, a whole summary (2 calls) is one, and a day (12 calls) is five. Flushes and the summary take from the same count. The exact limits are in `packages/engine/tests/compaction-job.test.ts`: 5 calls for the first flush of a job, 7 for a further one, and 7 for the first one of a later job when an older part of its stretch was flushed.
  - A stretch is the part of the chat after the newest episode, named by the `firstSeq` of the range. The scheduler keeps one such name in memory only, so a daemon kill loses it. The next job may then leave the summary fewer calls, and rule (11) says so.
  - Rule (11) counts the calls when the summary starts. A summary that is stopped after every part was flushed has used calls of its own, and the next job may have fewer left.
  - Not in this model: the limit of 16 episodes that `context-port.ts` reads. Older parts are then flushed together, and a test in the same file covers it.
- **A pass covers these models at these bounds.** It does not cover the whole system.
- **Not covered:**
  - which entries the import gives `model_json`;
  - search and FTS rows;
  - attachment and planning cleanup contents;
  - episode chaining beyond the watermark;
  - summary and digest content;
  - other chats (CLI) and their in-RAM flusher;
  - decision writers (decision requested and settled entries). TL-1's window may let them land mid-erase as well; that is not checked;
  - the renderer.
- **Liveness, not checked:** if `finishUnfinishedErasure` throws at startup, `timeline.start()` rejects and the daemon stays down until the next launch. `importCoachTimeline` does the same when reading or parsing the legacy transcript throws, because that happens before its `try`. While an erase keeps failing, card writes and compaction stay paused; the backoff retry, Try again, or the next launch ends the pause.

To bring this skill back in line after changes that did not recheck it, use `/maintain-formal-verification-skill`.
