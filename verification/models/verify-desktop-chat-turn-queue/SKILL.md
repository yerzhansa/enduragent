---
name: verify-desktop-chat-turn-queue
description: Formally verifies Desktop Chat turn streaming, split boot readiness (canType vs canDrain), renderer queue drain/recovery locks, daemon ChatQueueStore authority, and the chat queue across Delete history against the live TypeScript implementation using TLC. Use when modifying chat/controller.ts turn/queue/boot methods, boot.ts readiness wiring, onboarding-slice.ts canType/setupReady, QueuedMessages.tsx, Notice.tsx, Transcript.tsx, turn-state.ts queue reducers, packages/engine/src/index.ts queue authority, rpc-server.ts invocationKey, ChatQueueStore reconciliation, coach-timeline delete-history / wiring / conversation-router queue access, legacy-files.ts chatQueuePath(), or conversationTurnBusy().
---

# Verify Desktop Chat Turn & Queue

Models the implicit state machines governing Desktop Chat turn lifecycle, queued message draining, stop/interrupt recovery, and daemon queue serialization against live TypeScript code.

- **Sync commit:** `14305b9d5` (re-synced on 2026-12-09 for ADR-0095 Slice 1 `68b8693a9`, PR #1489 `c14b8dfe5` queued Remove without AI, and Slice 1 readiness gate fixes `14305b9d5`; prior sync `90ac6fb26` on 2026-12-07 for CD-5 / #1460; TQ-6 and TQ-7 fixed on 2026-12-06 at `c9794eb56` and re-synced at `a2f6b53d9`; previous sync `6330ca8ee`, after ADR-0093)
- **Models:**
  - `renderer-turn-queue` ([RendererTurnQueue.tla](model/renderer-turn-queue/RendererTurnQueue.tla)) — split boot readiness (`canType` vs `canDrain`), queue probe lifecycle (`idle`/`loading`/`loaded`/`failed`), `boot.ts` readiness subscriptions (`setupReady -> resume()`, `canType -> start()`) and `enduragent-lifecycle` `"ready"` recovery, `QueuedMessages.tsx` Remove (`canType`) vs Run (`setupReady`), `Notice.tsx` / `Transcript.tsx` Retry (`setupReady`) vs Discard (`canType`), renderer turn status, `activeTask` `finally` window, `canDrainState`, `retryInterrupted`, `discardRetry`, and `queue-snapshot` revision monotonicity.
  - `daemon-queue-authority` ([DaemonQueueAuthority.tla](model/daemon-queue-authority/DaemonQueueAuthority.tla)) — daemon `withQueueAuthority`, `getChatQueue` reconciliation vs live `runQueue` claims, `enqueueChatMessage` attachment acceptance atomicity, decision gating, `discardQueuedTurn`, and the Delete history BUSY check (`deleteConversationHistory` → `queuedMessages()` → `getChatQueue()`, a plain read since the TQ-6 fix; the engine's `snapshot()` reconciles through `reconcileChatQueue()`). `runQueue` is split into phases: claimed before the session lock (`pre`), inside `agent.chat` (`locked`), and after `turn-completed` but before `completeChatQueueClaim` (`post`). `reconcile()` completes a claim whose turn is terminal and turns a non-terminal `claimed` claim into `retry-required`.
  - `queue-revision-reset` ([QueueRevisionAfterErase.tla](model/queue-revision-reset/QueueRevisionAfterErase.tla)) — the daemon queue revision across Delete everything (`removeChatQueueIfEmpty` deletes the queue file, and a missing file reads as revision 0) against the renderer's `queue-snapshot` stale-revision filter and `historyErased()`, whose `history-erased` reducer forgets `queueRevision` since the TQ-7 fix.

## Run

```bash
node verification/models/verify-desktop-chat-turn-queue/scripts/check.ts
```

Optional flags:

- `--model renderer-turn-queue`, `--model daemon-queue-authority`, or `--model queue-revision-reset` — run one model.
- `--trace <RuleName>` — print the shortest TLC counterexample for a rule.
- `--confirm` — re-verify all models, witnesses, and broken variants, and update `references/coverage.json`.

## Rules

### Holding (regression guards)

| Model | Rule | What it guarantees |
| --- | --- | --- |
| `renderer-turn-queue` | `AutoDrainNeverRunsRestoredSlashCommand` | Restored slash commands at queue head never auto-drain after restart. |
| `renderer-turn-queue` | `StaleQueueSnapshotNeverRewindsState` | Out-of-order older queue snapshots do not rewind `queueRevision` during streaming. |
| `renderer-turn-queue` | `NeverDrainsOrCallsModelWithoutCanDrain` | Auto-drain, manual queued command/retry runs, and interrupted-turn retries never start a model turn while `canDrain` (`setupReady`) is false. |
| `renderer-turn-queue` | `QueuedMessagesRemovableWithoutAi` | Once language setup finishes (`canType`), boot/`enduragent-lifecycle` loads the queue and the athlete can submit and remove queued messages without an AI provider (`canDrain = FALSE`). |
| `renderer-turn-queue` | `EnabledRetryMessageButtonNeverSilentlyDrops` | `Notice.tsx` `RetryBar` and `Transcript.tsx` `FailedAthleteLine` disable Retry on `!canDrain` (`setupReady`) while Discard stays gated on `canType`, so an enabled Retry click is never silently dropped. |
| `renderer-turn-queue` | `SetupReadyImpliesCanType` | `onboarding-slice.ts` `setupReady(state)` never becomes true while `canType(state)` (`languageDone`) is false. |
| `daemon-queue-authority` | `PendingDecisionPreventsNewQueueClaim` | Daemon `runQueue` never claims or retries queued messages while a coach decision is pending. |
| `daemon-queue-authority` | `DiscardNeverRacesActiveClaim` | `discardQueuedTurn` serializes under `withQueueAuthority` so it never races an active `runQueue`. |
| `daemon-queue-authority` | `EraseHistoryNeverCorruptsLiveClaim` | Delete history never reconciles a live `runQueue` claim: its BUSY check reads the queue without `ChatQueueStore.reconcile()`, and returns BUSY while the claimed item is still queued. |
| `queue-revision-reset` | `AcceptedMessageAlwaysReachesRenderer` | The first message after Delete everything shows as queued and is sent: the `history-erased` reducer drops `queueRevision`, so the revision-1 enqueue acknowledgement is accepted. |

### Changed on purpose at `c9794eb56`

- `DaemonQueueAuthority.tla` `EraseHistory` with `EraseHistoryLeavesLiveQueueClaimAlone = TRUE`. Old: the step was disabled while `activeRunInFlight` and otherwise reconciled the claim (`claimStatus' = ReconciledClaim`), and `WitnessCleanErase` meant "an erase that settles a crashed run's claim". New: the step requires an empty queue (`queueItem = "none"`, `claimStatus = "none"`) and leaves the claim alone, and `WitnessCleanErase` means "an erase after `getChatQueue` settled a crashed run's claim". Evidence: `conversation-store.ts` `getChatQueue()` now only returns `queueStore().get(chatId)`, and a claimed item stays in `items` until `completeChatQueueClaim`, so `deleteConversationHistory()` returns BUSY (a stutter step) whenever a claim exists. The `FALSE` branch and the `EraseHistoryNeverCorruptsLiveClaim` invariant are unchanged.

### Fixed at `c9794eb56`

- `TQ-6` (`EraseHistoryNeverCorruptsLiveClaim`): `conversation-store.ts` `getChatQueue()` reconciled the queue, so the Delete history BUSY check (`wiring.ts` `queuedMessages`) rewrote a live run's claim outside `withQueueAuthority`. `getChatQueue()` is now a plain read, the store gained `reconcileChatQueue()` on the engine's `ChatStorePort`, and the engine's `snapshot()` (the `getChatQueue` RPC and every queue operation) reconciles through it, so crash recovery is unchanged and `TQ-4` stays open. No coach-timeline file changed. Red then green: "refuses and leaves the claim alone while the reply is still on its way" and "refuses and leaves the claim for its run to complete once the reply is saved" in `packages/coach/tests/delete-history-live-queue-claim.test.ts` (real coach timeline and conversation store), and "reads the queue without settling a claim a running turn still owns" in `packages/core/tests/chat-queue-store.test.ts`.
- `TQ-7` (`AcceptedMessageAlwaysReachesRenderer`): the `history-erased` reducer in `turn-state.ts` now drops `queueRevision` first, whatever the chat status, and still clears the transcript only for an idle chat. After Delete everything the queue file is gone and the old revision belongs to a dead queue; after an older-than erase the file stays and revisions keep counting up, so dropping it only lifts the stale filter for the next snapshot. Settings offers Delete only when the chat is not busy, so a non-idle state here means it changed during the erase call; `historyErased()` runs it before its first `await`. The next queue snapshot is accepted whatever its revision, so the revision-1 acknowledgement after Delete everything shows the message as queued, and `drain()` sends it once the chat is idle (an interrupted chat first waits for Retry or Discard). A `refreshQueue()` re-read was left out on purpose: its revision-0 snapshot could arrive after the acknowledgement and hide the message again. Red then green: "sends the first message after Delete everything restarts the daemon queue revision" in `apps/desktop-renderer/tests/chat-hydration-controller.test.ts` and "forgets the queue revision after Delete history so a restarted queue is accepted" and "forgets the queue revision after Delete everything while the last turn shows as interrupted" in `apps/desktop-renderer/tests/turn-state.test.ts`; end to end, the Delete everything flow in `apps/desktop/tests/e2e/coach-delete-history.spec.ts` now sends a message afterwards and waits for the coach's reply.

### Open findings at `14305b9d5`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `TQ-1` | `renderer-turn-queue` | `RetryInterruptedRespectsLocksAndRecoveryClaim` | `controller.ts` `retryInterrupted()` omits `decisionBlocksWork()`, `queueMutationCount > 0`, and omits `state.retryRequired != null` in its deferred `currentTask.then()` callback. |
| `TQ-2` | `renderer-turn-queue` | `AtMostOneActiveTurnTaskAtATime` | `runQueuedCommand()`, `retryQueuedTurn()`, and `continueDecision()` check `state.status` but not `activeTask !== undefined`, allowing a second turn to overlap `finally { await refreshTrainingContext() }` and overwrite `activeTask` / `activeStopRequest`. |
| `TQ-3` | `renderer-turn-queue` | `DiscardRetryRespectsModalAndDecisionLocks` | `controller.ts` `discardRetry()` omits `decisionBlocksWork()` and `planCreationFlow.blocksWork()`. |
| `TQ-4` | `daemon-queue-authority` | `GetChatQueueNeverCorruptsLiveClaim` | `packages/engine/src/index.ts` `getChatQueue()` bypasses `withQueueAuthority` and `queueRuns` (and `rpc-server.ts` gives queue RPCs `invocationKey = undefined`), so a concurrent `getChatQueue` calls `ChatQueueStore.reconcile()` and rewrites a live in-flight claim on disk: to `retry-required` before the reply, or completed early once the turn is terminal. |
| `TQ-5` | `daemon-queue-authority` | `EnqueueNeverExposesUnacceptedAttachmentsToClaim` | `enqueueChatMessage()` writes to `ChatQueueStore` before awaiting `acceptQueuedMessage()` without holding `withQueueAuthority`, allowing `runQueue` to claim the item before attachment acceptance completes or rolls back. |

### How the erase readers recognize the fix

- `EraseHistoryLeavesLiveQueueClaimAlone` is TRUE when `lockPausingWriters` or `deleteConversationHistory` uses the queue authority (`queueAuthority` / `queueRuns`), or when all of these hold: `deleteConversationHistory` calls `deps.queuedMessages()`, `wiring.ts` `queuedMessages` calls `getChatQueue()` with no `reconcile`, `conversation-store.ts` `getChatQueue()` has no `reconcile` and returns `this.queueStore().get(chatId)`, and the engine's `snapshot()` calls `queuePort("reconcileChatQueue")`.
- `RendererResyncsQueueAfterErase` is TRUE when `historyErased()` calls `reduceChatState(state, { type: "history-erased" })` before its first `await`, and the `case "history-erased": {` block destructures `const { queueRevision: _x, ...kept } = state;` with no `return` before it, and afterwards never spreads `state`, returns `state`, or mentions `queueRevision`. The model has no renderer status, so this reader is what shows the drop happens on every path, including an interrupted or failed last turn. `EraseKeepsQueueRevision` turns TRUE if the erase stops deleting the queue file or a missing file stops reading as revision 0.
- Both rules are regression guards now: a reader that turns FALSE fails `check.ts` as a regression.

## Scope & Bounds

- `renderer-turn-queue` models a single desktop chat (`DESKTOP_CHAT_ID = "desktop"`), split boot readiness booleans (`canType`, `canDrain`), a 4-state queue boot probe (`idle`/`loading`/`loaded`/`failed`), bounded queue revision `{0, 1}`, and single head item / claim per chat. `queue-revision-reset` bounds the daemon and renderer revisions to `0..6` (two full send/drain cycles), which is enough to put the renderer ahead of a reset daemon.
- `daemon-queue-authority` models one queued item and one claim. The erase is one atomic step outside the `locked` phase, because `turnRunning()` returns BUSY while the session lock is held and `withLock` waits for it. The interrupted-turn path (`requireChatQueueRetry` after `interrupted`) is not modeled.
- Not covered: the other boot probes besides `bootProbes.queue` (timeline hydration, attachments, plan-creation load) in `renderer-turn-queue`; the BUSY check `turnRunning()` running before `withLock` (check-then-act; model relies on `withLock`); compaction and card-write pauses inside `lockPausingWriters`.
- Excludes WebSocket frame parsing, LLM token streaming limits, and multi-item ordinary batching order.
- To visualize user flows or bug traces from these specs, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep models, code facts, and `references/coverage.json` in sync.
