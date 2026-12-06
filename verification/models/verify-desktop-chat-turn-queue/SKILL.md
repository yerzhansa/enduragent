---
name: verify-desktop-chat-turn-queue
description: Formally verifies Desktop Chat turn streaming, renderer queue drain/recovery locks, daemon ChatQueueStore authority, and the chat queue across Delete history against the live TypeScript implementation using TLC. Use when modifying chat/controller.ts turn or queue methods, turn-state.ts queue reducers, packages/engine/src/index.ts queue authority, rpc-server.ts invocationKey, ChatQueueStore reconciliation, coach-timeline delete-history / wiring / conversation-router queue access, legacy-files.ts chatQueuePath(), or conversationTurnBusy().
---

# Verify Desktop Chat Turn & Queue

Models the implicit state machines governing Desktop Chat turn lifecycle, queued message draining, stop/interrupt recovery, and daemon queue serialization against live TypeScript code.

- **Sync commit:** `b2fe67568` (re-synced on 2026-12-06 for the CD-5 fix, which changed `historyErased()` but not when it runs the `history-erased` reducer; previous sync `6330ca8ee`, after ADR-0093)
- **Models:**
  - `renderer-turn-queue` ([RendererTurnQueue.tla](model/renderer-turn-queue/RendererTurnQueue.tla)) — renderer turn status, `activeTask` `finally` window, `canDrainState`, `retryInterrupted`, `discardRetry`, and `queue-snapshot` revision monotonicity.
  - `daemon-queue-authority` ([DaemonQueueAuthority.tla](model/daemon-queue-authority/DaemonQueueAuthority.tla)) — daemon `withQueueAuthority`, `getChatQueue` reconciliation vs live `runQueue` claims, `enqueueChatMessage` attachment acceptance atomicity, decision gating, `discardQueuedTurn`, and the Delete history BUSY check (`deleteConversationHistory` → `queuedMessages()` → `getChatQueue()`). `runQueue` is split into phases: claimed before the session lock (`pre`), inside `agent.chat` (`locked`), and after `turn-completed` but before `completeChatQueueClaim` (`post`). `reconcile()` completes a claim whose turn is terminal and turns a non-terminal `claimed` claim into `retry-required`.
  - `queue-revision-reset` ([QueueRevisionAfterErase.tla](model/queue-revision-reset/QueueRevisionAfterErase.tla)) — the daemon queue revision across Delete everything (`removeChatQueueIfEmpty` deletes the queue file, and a missing file reads as revision 0) against the renderer's `queue-snapshot` stale-revision filter and `historyErased()`.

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
| `daemon-queue-authority` | `PendingDecisionPreventsNewQueueClaim` | Daemon `runQueue` never claims or retries queued messages while a coach decision is pending. |
| `daemon-queue-authority` | `DiscardNeverRacesActiveClaim` | `discardQueuedTurn` serializes under `withQueueAuthority` so it never races an active `runQueue`. |

### Open findings at `b2fe67568`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `TQ-1` | `renderer-turn-queue` | `RetryInterruptedRespectsLocksAndRecoveryClaim` | `controller.ts` `retryInterrupted()` omits `decisionBlocksWork()`, `queueMutationCount > 0`, and omits `state.retryRequired != null` in its deferred `currentTask.then()` callback. |
| `TQ-2` | `renderer-turn-queue` | `AtMostOneActiveTurnTaskAtATime` | `runQueuedCommand()`, `retryQueuedTurn()`, and `continueDecision()` check `state.status` but not `activeTask !== undefined`, allowing a second turn to overlap `finally { await refreshTrainingContext() }` and overwrite `activeTask` / `activeStopRequest`. |
| `TQ-3` | `renderer-turn-queue` | `DiscardRetryRespectsModalAndDecisionLocks` | `controller.ts` `discardRetry()` omits `decisionBlocksWork()` and `planCreationFlow.blocksWork()`. |
| `TQ-4` | `daemon-queue-authority` | `GetChatQueueNeverCorruptsLiveClaim` | `packages/engine/src/index.ts` `getChatQueue()` bypasses `withQueueAuthority` and `queueRuns` (and `rpc-server.ts` gives queue RPCs `invocationKey = undefined`), so a concurrent `getChatQueue` calls `ChatQueueStore.reconcile()` and rewrites a live in-flight claim on disk: to `retry-required` before the reply, or completed early once the turn is terminal. |
| `TQ-5` | `daemon-queue-authority` | `EnqueueNeverExposesUnacceptedAttachmentsToClaim` | `enqueueChatMessage()` writes to `ChatQueueStore` before awaiting `acceptQueuedMessage()` without holding `withQueueAuthority`, allowing `runQueue` to claim the item before attachment acceptance completes or rolls back. |
| `TQ-6` | `daemon-queue-authority` | `EraseHistoryNeverCorruptsLiveClaim` | Introduced by `d0bda492d` (#1426). `deleteConversationHistory()` takes only the session lock, and its BUSY check `queuedMessages()` calls `getChatQueue()`, which runs `ChatQueueStore.reconcile()` outside `withQueueAuthority`. Before the reply (claimed, attachments still being prepared, session lock not yet taken) the live claim turns `retry-required` and the erase returns BUSY. After the reply (`turn-completed` recorded, lock released, `completeChatQueueClaim` not yet run) the claim is completed early, the erase deletes the history and the queue file, and `runQueue` then throws "The queue claim changed before completion." followed by "...before recovery.". Latent in the shipped app: Settings disables Delete history (row button and dialog confirm) while `conversationTurnBusy()` is true (chat not idle, queued items, or a retry claim), and the renderer stays non-idle until `resumeChatQueue` returns after `completeChatQueueClaim`. The daemon still accepts the erase from any client at any time. |
| `TQ-7` | `queue-revision-reset` | `AcceptedMessageAlwaysReachesRenderer` | Introduced by `d0bda492d` (#1426). Delete everything removes the queue file, so the daemon revision restarts at 0, but `historyErased()` never refreshes the queue. The next `enqueueChatMessage` acknowledgement (revision 1) is older than the renderer's `queueRevision`, so the `queue-snapshot` reducer drops it: the message leaves the composer and does not show as queued, and nothing drains it, because only the renderer drains the queue (`resumeChatQueue`). It stays hidden and unsent until the app restarts (a queue re-read after the send, such as on reconnect or Coach Decision Retry, hits the same revision filter and is dropped too; a re-read between the erase and the send would read revision 0, which the reducer accepts while idle, and avoid the bug), or until later messages (one revision each) bring the daemon revision back up to the renderer's old one (about three revisions per message sent before the erase). |

### How the erase readers recognize a fix

- `EraseHistoryLeavesLiveQueueClaimAlone` turns TRUE if `lockPausingWriters` or `deleteConversationHistory` uses the queue authority (`queueAuthority` / `queueRuns`), or if `queuedMessages` stops reading through a reconciling `getChatQueue()`. A fix of another shape (for example a queue-run check inside the lock) needs a new reader.
- `RendererResyncsQueueAfterErase` turns TRUE if `historyErased()` calls `refreshQueue` / `getChatQueue`, or if the `history-erased` reducer resets `queueRevision`. `EraseKeepsQueueRevision` turns TRUE if the erase stops deleting the queue file or a missing file stops reading as revision 0.

## Scope & Bounds

- `renderer-turn-queue` models a single desktop chat (`DESKTOP_CHAT_ID = "desktop"`), bounded queue revision `{0, 1}`, and single head item / claim per chat. `queue-revision-reset` bounds the daemon and renderer revisions to `0..6` (two full send/drain cycles), which is enough to put the renderer ahead of a reset daemon.
- `daemon-queue-authority` models one queued item and one claim. The erase is one atomic step outside the `locked` phase, because `turnRunning()` returns BUSY while the session lock is held and `withLock` waits for it. The interrupted-turn path (`requireChatQueueRetry` after `interrupted`) is not modeled.
- Not covered since ADR-0093: the BUSY check `turnRunning()` runs before `withLock`, so it is a check-then-act; the model relies on `withLock` (session lock) instead. Compaction and card-write pauses inside `lockPausingWriters` are not modeled.
- Excludes WebSocket frame parsing, LLM token streaming limits, and multi-item ordinary batching order.
- To visualize user flows or bug traces from these specs, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep models, code facts, and `references/coverage.json` in sync.
