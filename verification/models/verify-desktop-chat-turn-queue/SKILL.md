---
name: verify-desktop-chat-turn-queue
description: Formally verifies Desktop Chat turn streaming, renderer queue drain/recovery locks, and daemon ChatQueueStore authority against the live TypeScript implementation using TLC. Use when modifying chat/controller.ts turn or queue methods, turn-state.ts queue reducers, packages/engine/src/index.ts queue authority, rpc-server.ts invocationKey, ChatQueueStore reconciliation, or the coach-timeline history erase (delete-history.ts, wiring.ts queue reads).
---

# Verify Desktop Chat Turn & Queue

Models the implicit state machines governing Desktop Chat turn lifecycle, queued message draining, stop/interrupt recovery, and daemon queue serialization against live TypeScript code.

- **Sync commit:** `57b97da77`
- **Models:**
  - `renderer-turn-queue` ([RendererTurnQueue.tla](model/renderer-turn-queue/RendererTurnQueue.tla)) — renderer turn status, `activeTask` `finally` window, `canDrainState`, `retryInterrupted`, `discardRetry`, and `queue-snapshot` revision monotonicity.
  - `daemon-queue-authority` ([DaemonQueueAuthority.tla](model/daemon-queue-authority/DaemonQueueAuthority.tla)) — daemon `withQueueAuthority`, `getChatQueue` and history-erase reconciliation vs live `runQueue` claims, the window between a claim and the turn taking the session lock, `enqueueChatMessage` attachment acceptance atomicity, decision gating, and `discardQueuedTurn`.

## Run

```bash
node verification/models/verify-desktop-chat-turn-queue/scripts/check.ts
```

Optional flags:

- `--model renderer-turn-queue` or `--model daemon-queue-authority` — run one model.
- `--trace <RuleName>` — print the shortest TLC counterexample for a rule.
- `--confirm` — re-verify all models, witnesses, and broken variants, and update `references/coverage.json`.

## Rules

### Holding (regression guards)

| Model | Rule | What it guarantees |
| --- | --- | --- |
| `renderer-turn-queue` | `AutoDrainNeverRunsRestoredSlashCommand` | Restored slash commands at queue head never auto-drain after restart. |
| `renderer-turn-queue` | `StaleQueueSnapshotNeverRewindsState` | Out-of-order older queue snapshots do not rewind `queueRevision` during streaming. |
| `daemon-queue-authority` | `PendingDecisionPreventsNewQueueClaim` | Daemon `runQueue` awaits `getDecision()` and never claims or retries queued messages while a coach decision is pending. |
| `daemon-queue-authority` | `DiscardNeverRacesActiveClaim` | `discardQueuedTurn` serializes under `withQueueAuthority` so it never races an active `runQueue`. |

### Open findings (re-verified at `f54e3aa6a`)

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `TQ-1` | `renderer-turn-queue` | `RetryInterruptedRespectsLocksAndRecoveryClaim` | `controller.ts` `retryInterrupted()` omits `decisionBlocksWork()`, `queueMutationCount > 0`, and omits `state.retryRequired != null` in its deferred `currentTask.then()` callback. |
| `TQ-2` | `renderer-turn-queue` | `AtMostOneActiveTurnTaskAtATime` | `runQueuedCommand()`, `retryQueuedTurn()`, and `continueDecision()` check `state.status` but not `activeTask !== undefined`, allowing a second turn to overlap `finally { await refreshTrainingContext() }` and overwrite `activeTask` / `activeStopRequest`. |
| `TQ-3` | `renderer-turn-queue` | `DiscardRetryRespectsModalAndDecisionLocks` | `controller.ts` `discardRetry()` omits `decisionBlocksWork()` and `planCreationFlow.blocksWork()`. |
| `TQ-4` | `daemon-queue-authority` | `GetChatQueueNeverCorruptsLiveClaim` | `packages/engine/src/index.ts` `getChatQueue()` bypasses `withQueueAuthority` and `queueRuns` (and `rpc-server.ts` gives queue RPCs `invocationKey = undefined`), so a concurrent `getChatQueue` calls `ChatQueueStore.reconcile()` and rewrites a live in-flight claim to `retry-required` on disk. |
| `TQ-5` | `daemon-queue-authority` | `EnqueueNeverExposesUnacceptedAttachmentsToClaim` | `enqueueChatMessage()` writes to `ChatQueueStore` before awaiting `acceptQueuedMessage()` without holding `withQueueAuthority`, allowing `runQueue` to claim the item before attachment acceptance completes or rolls back. |
| `TQ-6` | `daemon-queue-authority` | `GetChatQueueNeverCorruptsLiveClaim` | `coach-timeline/wiring.ts` `queuedMessages()` (and `removeChatQueueIfEmpty()`) read the queue through `ConversationStore.getChatQueue()`, which runs `ChatQueueStore.reconcile()`, outside `withQueueAuthority`. `deleteConversationHistory()` skips that read only while a turn holds the session lock, so a claim that `runQueue` made but has not yet started is rewritten to `retry-required` before the erase returns `busy`. The gap is real when the claimed message carries an activity file not yet imported (`prepareQueuedTurn()` → `ensureImported()` parses it in a `node:worker_threads` worker and imports it into the archive), or when `runtime.runExclusive()` waits for the store lane; the erase RPC itself takes no store lane. Latent in the current UI: the Settings erase button is disabled while `conversationTurnBusy()` sees a running turn, a queued message, or a retry, so only a caller that skips that gate reaches it. Introduced by `d0bda492d` (#1426). |

## Scope & Bounds

- Models a single desktop chat (`DESKTOP_CHAT_ID = "desktop"`), bounded queue revision `{0, 1}`, and single head item / claim per chat.
- Excludes WebSocket frame parsing, LLM token streaming limits, and multi-item ordinary batching order.
- `runQueue` reads the decision with `await getDecision()` after `snapshot()` (async since #1426). The model keeps the check and the claim as one step: the claim follows the awaited read with no further await, and no path outside `runQueue` turns a non-blocking decision into a blocking one (a new decision needs a turn, and continuation turns only run while a decision already blocks). The `PendingDecisionPreventsNewQueueClaim` fact checks the `await` and that the refusal precedes `claimChatQueue` / `retryChatQueueClaim`.
- `reconcile()` now takes terminal turn ids from the sqlite timeline (`terminalTurnIds` override, #1426). Checked at `f54e3aa6a`: the set is the same as the old `TranscriptStore.getTerminalTurnIds()` (completed turns and decision requests, not interrupted turns), both in memory on append and after `refresh()` (`readTerminalTurnIds()` selects `kind IN ('turn', 'decision-requested')`). The model treats "turn is terminal" abstractly and does not cover how that set is refreshed after an erase.
- To visualize user flows or bug traces from these specs, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep models, code facts, and `references/coverage.json` in sync.
