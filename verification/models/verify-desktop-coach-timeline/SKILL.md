---
name: verify-desktop-coach-timeline
description: Formally verifies the desktop Coach timeline in SQLite (ADR-0093) with TLC, against the live TypeScript code. It covers the startup move and Try again, Delete history, live turns, proactive card posts, resolves and answers, background compaction and its memory flush watermark, all interleaved and crashed. Use when changing packages/coach/src/coach-timeline/ (wiring, delete-history, importer, import-plan, cards, sqlite-conversation-store, context-port, conversation-router), packages/kernel/src/coach-timeline/repository.ts, packages/engine/src/agent/ (compaction-job, compaction-scheduler, memory-flush, continuous-conversation, chat-memory-flusher, session-lock, coach-agent flushHandled), proactive card start-up and callers (proactive-cards/wiring, sync-problem, ride-debrief), ride debriefs in plan-calendar-operations.ts and plan-calendar-review.ts, the ledger_append tool in packages/engine/src/sport/memory-tools.ts, or the timeline start in packages/coach/src/composition.ts.
---

# Verify the desktop Coach timeline

ADR-0093 ("The desktop keeps one continuous conversation with the coach") moves the desktop chat into one SQLite timeline. Many writers reach it between awaits: the startup move, Try again, Delete history, live turns, proactive cards and their receipts, and background compaction. The daemon can also die at any step. This skill checks every order of those steps in two small TLA+ models. Each model is tied to the code by flags that `scripts/facts.ts` reads from the live source.

The tool is TLC (`tla2tools` 1.7.4), because the question is whether async steps can happen in a bad order. `check.ts` downloads TLC and checks its SHA-256. It needs only Java 11+ and Node 24.

Read every result with the pstack `/statechart` skill. For a broken rule it shows TLC's shortest path in plain words. For a passing model it draws how the timeline moves between states. Give it the model's `.tla`, a config and the model's `view.ts`.

Both models are larger than the chart budget of `/statechart`, so it draws only the paths to broken rules. The committed `.cfg` lists only the holding rules. To read the open findings, copy it to a scratch folder and add the rule names under `INVARIANTS`. `/statechart` checks rules only up to a state bound after the first break, so `check.ts` remains the authority on which rules hold.

- **Sync commit:** `6330ca8ee`
- **Models:**
  - `timeline-writers` ([CoachTimelineWriters.tla](model/timeline-writers/CoachTimelineWriters.tla)): the startup move and Try again (`runImport`), Delete history (`deleteConversationHistory`, `finishUnfinishedErasure`), a live turn, card post, resolve, Ride as planned and compact Not now, compaction, and one restart.
  - `flush-watermark` ([FlushWatermark.tla](model/flush-watermark/FlushWatermark.tla)): `coach_context_state.flushed_through_seq` through `flushThrough`, aborts by a new message, provider errors, the daily maintenance budget, Delete history and a daemon kill, from the two layouts the move leaves behind.

## When to run

Run it before and after any change to a file listed in [Covered code](#covered-code). To see whether one did, run `git log 6330ca8ee..HEAD -- <file>`, or just run the check: it exits 3 (STALE) when a covered function changed since the sync commit.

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
| `BREAKS (finding TL-n …)` | A known finding below. | Nothing, unless your change meant to fix it. |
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
| `flush-watermark` | `NoDoubleFlush` | (4) No flush writes memory again for turns an earlier flush wrote for, after an abort, a provider error, a Try again after live turns, or a live turn. | `FailedFlushAfterWriteAdvancesWatermark`, `FlushWindowSkipsLegacyFlushed`, `DesktopTurnsSkipInRamFlusher` |

`cards.post` has two callers: the proactive card sources, and the plan-calendar RPCs that post ride debriefs (`createRideDebriefs` in `plan-calendar-operations.ts`). The RPCs run right after a failed move, so `CardPostWaitsForMove` alone guards post. `cards.resolve` has one caller, the sync-problem source, which starts only after the move, and resolve needs a posted card. So `CardResolveWaitsForMove`, `CardSourcesStartAfterMove` and `ResolveNeedsPostedCard` back each other up. Breaking one or two of them leaves the rule holding, so the check breaks all three together. That proves the three matter together, not each one alone.

### Open findings at `6330ca8ee`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `TL-1` | `timeline-writers` | `ErasureFinishesBeforeCardWrite`, `NoOrphanReceipt`, `CompactionPausedWhileErasing` | When a Delete history step throws after the erasure row is written, `lockPausingWriters` releases card writes and compaction while the erase is unfinished. |
| `TL-2` | `timeline-writers` | `NoOrphanReceipt` | An older-than Delete history erases a card posted before the cut-off and keeps its receipt from after it. |
| `TL-3` | `flush-watermark` | `NoDoubleFlushAcrossRestart` | A daemon kill after a flush's first memory write, but before `runMemoryFlush` returns, makes the next job flush the same turns again. |
| `TL-4` | `flush-watermark` | `NoSkippedTurn` | Delete history raises `flushed_through_seq` past the move's flush-pending segment, so that segment is never flushed. |

These rules also have code guards. With the finding's fix applied, the check breaks each guard and sees the rule fail: `PauseHoldsCardWrites`, `PauseWaitsForRunningCardWrites`, `ResolveNeedsPostedCard`, `PauseStopsCompaction`, `PauseWaitsForRunningCompaction`, `FlushFailureWithoutWriteKeepsWatermark`, `ExhaustedBudgetKeepsWatermark`, `FlushWindowStartsAtWatermark`. `NoDoubleFlushAcrossRestart` has no guard in the code.

**TL-1.** Delete history writes the erasure row (`recordErasure`), then runs the planning, attachment and daily-note cleanups and `deleteLegacyDesktopFiles`, then the erase transaction. If one of those steps throws (for example `rmSync` failing on a locked file), `deleteConversationHistory` rejects. `lockPausingWriters`' `.finally` then calls `compaction.turnEnded()` and `cardWrites.release()`. The erasure stays unfinished until the next start or Try again. Counterexample for `NoOrphanReceipt`:

1. The move is done. A sync-problem card is posted (`cards.post`).
2. The athlete confirms Delete everything. The erasure row is written with `through_seq` at that card.
3. A cleanup throws, and the RPC rejects. Card writes resume.
4. The card source resolves the card. Its receipt is written after `through_seq`.
5. The daemon restarts. `start()` runs `finishUnfinishedErasure`, which erases the card (seq at or below `through_seq`) and keeps the receipt.

Try again opens the same window: `finishUnfinishedErasure` throws inside `runImport`, and the same `.finally` resumes the writers. If the athlete taps Delete again instead of restarting, the new erasure covers the receipt too. So the orphan stays only when the old erasure is finished by a restart or by Try again. The same window lets a compaction job flush, to memory, turns that are waiting to be erased (`CompactionPausedWhileErasing`). That adds little harm, since earlier flushes may already hold that text. A throwaway test of the real `openCoachTimeline` reproduced the orphan. A planning cleanup threw during Delete everything, which left the erasure with `through_seq` 23. Ride as planned then wrote the receipt at seq 24. The next `start()` erased the card and kept the receipt.

**TL-2.** `cutBeforeSplitDecisions` moves the cut-off earlier only to keep a decision whole. A card is split the same way: posted before the cut-off day, then resolved or answered after it, as with a sync-problem card that stays open across that day. `older-than-90-days` erases the card and keeps the `card-resolved` entry with its `model_json`. The coach still reads the answer, but the chat never shows it, because the renderer draws a receipt only through its card. A throwaway test of the real `openCoachTimeline` reproduced it: the card at seq 23 was erased and its receipt at seq 24 was kept.

**TL-3.** `flushThrough` advances the watermark only after `runMemoryFlush` returns, or in its `catch` when something was written. The `memory_write` and `ledger_append` tools write earlier, and the flush can make more model calls after that. A normal quit is safe: `timeline.stop()` aborts the job and waits, and the `catch` advances. A hard kill (crash, force quit, power loss) between the first write and the return leaves the watermark behind. The next job then flushes the same turns again and can append their dated ledger lines twice (`appendEvent` drops only exact duplicates). ADR-0093 names exactly this duplication as the reason to advance after any write. Moving the watermark at the first write closes the window, but the flush's later writes can then be lost on a kill. The code already accepts that loss on its error path. In the model, one step stands for the flush's first write and marks the whole window as written, so the fixed variant proves only that the window is not flushed twice. Found in the model only.

**TL-4.** When the move finds a `.flush-pending.*` reset, it sets `flushed_through_seq` just before that segment, which lies below `origin_seq`, so the first compaction job flushes it. That job runs only when the tail outgrows its budget, so the wait can be days. A Delete history in that time that keeps the segment, such as an older-than one that erases nothing, still calls `repository.erase`. That sets `flushed_through_seq` to at least `origin_seq - 1`. The segment survives, but no flush will ever read it, so its facts never reach memory. ADR-0093 states both rules ("raised to at least `origin_seq − 1`" in Delete history, and the flush-pending watermark for the move) and does not reconcile them. A throwaway test of the real repository reproduced it: an erase that deleted nothing moved the watermark from 0 to 2 while the segment's entry at seq 1 remained.

## When a change is intended

1. Read the changed code against the steps of the model it touches. Each action's comment names the function it mirrors.
2. If the behavior changed, change the `.tla`, then the flags in `scripts/facts.ts`, then the committed `.cfg` values. A finding flag reads `false` while the code still has the finding's shape. When that shape is gone, the flag reads `true` and the check stops with a `PROBLEM` until the `.cfg` agrees. A rewording flips it too, so first reproduce the finding against the real code. Set the flag to `TRUE` in the `.cfg` only when the reproduction no longer fails. Then the cause in `breaksWhen` stops firing.
3. Run the check until it reports no `PROBLEM`. Then run `--confirm`.
4. Move the sync commit in this file (the line at the top and the findings heading) to the commit that `--confirm` printed. Do this only after you have confirmed that the models describe the code at that commit. Update the findings table.

## Covered code

`scripts/facts.ts` (`COVERED`) lists every fingerprinted function. These are the files:

- `packages/coach/src/coach-timeline/`: `wiring.ts` (`createWriteHold`, `writeOnceMoved`, `isMigrated`, `cards`, `lockPausingWriters`, `runImport`, `start`, `stop`), `delete-history.ts`, `importer.ts` (`importCoachTimeline`, `migrationStateOf`, `writePlan`), `import-plan.ts` (`flushedThroughIndex`), `cards.ts` (`resolve`, `answer`), `sqlite-conversation-store.ts` (`insert`), `context-port.ts`, `conversation-router.ts` (`loadUnflushedResetArchive`)
- `packages/kernel/src/coach-timeline/repository.ts` (`recordErasure`, `readPendingErasure`, `erase`, `advanceFlushWatermark`), `packages/kernel-node/src/sqlite/database.ts` (`transaction`)
- `packages/engine/src/agent/`: `compaction-scheduler.ts`, `compaction-job.ts` (`chargedFlush`, `flushThrough`, `runCompactionJob`), `memory-flush.ts` (`createFlushMemoryWriteTool`, `flushTools`), `continuous-conversation.ts` (`flush`), `chat-memory-flusher.ts`, `coach-agent.ts` (`flushHandled`), `session-lock.ts`; `packages/engine/src/sport/memory-tools.ts` (`createLedgerAppendTool`)
- `packages/coach/src/composition.ts` (`onMigrated`, `await timeline.start()`), `packages/coach/src/proactive-cards/wiring.ts` (`queue`, `start`), `proactive-cards/sync-problem.ts`, `proactive-cards/ride-debrief.ts` (`posted`), `packages/coach/src/plan-calendar-operations.ts` (`createRideDebriefs`), `plan-calendar-review.ts` (`verdictKept`)

## Scope and bounds

- **One step is the code between two awaits.** A `repository.transaction` is one step, because `openSqliteStorage` queues every other statement behind an open transaction.
- **`timeline-writers`:**
  - Timeline: at most 5 entries (one block of migrated history, one live turn, one card, its receipt, and one Not now receipt), two days (before and after a narrower cut-off), one Delete history, one restart.
  - Abstractions: compaction is one flush step and one commit step. The chat queue check and the erase cleanups are one step that can throw.
- **`flush-watermark`:**
  - Bounds: at most 6 entries, two live turns, one Delete history, one daemon kill.
  - Starting layouts: a first move with a flush-pending segment, and a Try again after a live turn.
  - Abstraction: a job may start whenever the tail has new model entries.
- **A pass covers these models at these bounds.** It does not cover the whole system.
- **Not covered:**
  - which entries the import gives `model_json`;
  - search and FTS rows;
  - attachment and planning cleanup contents;
  - episode chaining beyond the watermark;
  - summary and digest content;
  - other chats (Telegram, CLI) and their in-RAM flusher;
  - decision writers (decision requested and settled entries). TL-1's window may let them land mid-erase as well; that is not checked;
  - the renderer.
- **Liveness, not checked:** if `finishUnfinishedErasure` throws at startup, `timeline.start()` rejects and the daemon stays down until the next launch. `importCoachTimeline` does the same when reading or parsing the legacy transcript throws, because that happens before its `try`.

To bring this skill back in line after changes that did not recheck it, use `/maintain-formal-verification-skill`.
