---
name: verify-desktop-chat-turn-queue
description: Formally verifies Desktop Chat turn streaming, renderer queue drain/recovery locks, and daemon ChatQueueStore authority against the live TypeScript implementation using TLC. Use when modifying chat/controller.ts turn or queue methods, turn-state.ts queue reducers, packages/engine/src/index.ts queue authority, rpc-server.ts invocationKey, or ChatQueueStore reconciliation.
---

# Verify Desktop Chat Turn & Queue

Models the implicit state machines governing Desktop Chat turn lifecycle, queued message draining, stop/interrupt recovery, and daemon queue serialization against live TypeScript code.

- **Sync commit:** `57b97da77`
- **Models:**
  - `renderer-turn-queue` ([RendererTurnQueue.tla](model/renderer-turn-queue/RendererTurnQueue.tla)) — renderer turn status, `activeTask` `finally` window, `canDrainState`, `retryInterrupted`, `discardRetry`, and `queue-snapshot` revision monotonicity.
  - `daemon-queue-authority` ([DaemonQueueAuthority.tla](model/daemon-queue-authority/DaemonQueueAuthority.tla)) — daemon `withQueueAuthority`, `getChatQueue` reconciliation vs live `runQueue` claims, `enqueueChatMessage` attachment acceptance atomicity, decision gating, and `discardQueuedTurn`.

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
| `daemon-queue-authority` | `PendingDecisionPreventsNewQueueClaim` | Daemon `runQueue` never claims or retries queued messages while a coach decision is pending. |
| `daemon-queue-authority` | `DiscardNeverRacesActiveClaim` | `discardQueuedTurn` serializes under `withQueueAuthority` so it never races an active `runQueue`. |

### Open findings at `57b97da77`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `TQ-1` | `renderer-turn-queue` | `RetryInterruptedRespectsLocksAndRecoveryClaim` | `controller.ts` `retryInterrupted()` omits `decisionBlocksWork()`, `queueMutationCount > 0`, and omits `state.retryRequired != null` in its deferred `currentTask.then()` callback. |
| `TQ-2` | `renderer-turn-queue` | `AtMostOneActiveTurnTaskAtATime` | `runQueuedCommand()`, `retryQueuedTurn()`, and `continueDecision()` check `state.status` but not `activeTask !== undefined`, allowing a second turn to overlap `finally { await refreshTrainingContext() }` and overwrite `activeTask` / `activeStopRequest`. |
| `TQ-3` | `renderer-turn-queue` | `DiscardRetryRespectsModalAndDecisionLocks` | `controller.ts` `discardRetry()` omits `decisionBlocksWork()` and `planCreationFlow.blocksWork()`. |
| `TQ-4` | `daemon-queue-authority` | `GetChatQueueNeverCorruptsLiveClaim` | `packages/engine/src/index.ts` `getChatQueue()` bypasses `withQueueAuthority` and `queueRuns` (and `rpc-server.ts` gives queue RPCs `invocationKey = undefined`), so a concurrent `getChatQueue` calls `ChatQueueStore.reconcile()` and rewrites a live in-flight claim to `retry-required` on disk. |
| `TQ-5` | `daemon-queue-authority` | `EnqueueNeverExposesUnacceptedAttachmentsToClaim` | `enqueueChatMessage()` writes to `ChatQueueStore` before awaiting `acceptQueuedMessage()` without holding `withQueueAuthority`, allowing `runQueue` to claim the item before attachment acceptance completes or rolls back. |

## Scope & Bounds

- Models a single desktop chat (`DESKTOP_CHAT_ID = "desktop"`), bounded queue revision `{0, 1}`, and single head item / claim per chat.
- Excludes WebSocket frame parsing, LLM token streaming limits, and multi-item ordinary batching order.
- To visualize user flows or bug traces from these specs, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep models, code facts, and `references/coverage.json` in sync.
