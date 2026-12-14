---
name: verify-chat-queue-file
description: Checks the desktop Chat queue file rules on the real ChatQueueStore with a fast-check model test, and that a message is never both waiting and in the history, and never lost, when the coach process stops after any step. Use when a change touches packages/core/src/agent/chat-queue-record.ts, packages/core/src/agent/chat-queue-store.ts, the queue calls in packages/coach/src/desktop-chat/ (actions.ts, sender.ts, start.ts, state.ts), or how a reply is saved in packages/coach/src/coach-timeline/sqlite-conversation-store.ts.
---

# Verify the desktop Chat queue file

The desktop Chat keeps waiting messages, Coach Question answers and the current reply's claim in one JSON file per chat (`chat-queues/<sha256>.json`). The reply itself is saved in SQLite. Two fast-check tests drive the real code:

- `packages/core/tests/fv-chat-queue-model.test.ts` drives the real `ChatQueueStore` (real files in a temp folder, real schema checks on every write) with the real record functions, in random orders, under the same guards that the coach process uses.
- `packages/coach/tests/fv-chat-crash.test.ts` drives the real sender, actions and startup (`createDesktopChat`) over a real SQLite file and the real queue file, stops the process after a random step, and opens both stores again from disk.

## The rules it checks

| Id | Rule, in plain words | Harm if broken |
| --- | --- | --- |
| I-Q1 | The file always passes its own schema: the claim is the head of the queue, ids are unique, a hold only exists with waiting items and no running claim. | The coach process cannot read the queue; every waiting message is stuck. |
| I-Q2 | A tapped option (a Coach Question answer) is never sent in the same reply as other messages. | The Coach answers the question and an unrelated message as one turn. |
| I-Q3 | Every accepted message is in the file exactly once until it is replied to, removed or discarded, and never comes back after that, also when the window sends the same submission again. | A lost or doubled message. |
| I-Q4 | Replies take messages in the order they were accepted. | Answers out of order. Also stated as `InOrder` in `verification/models/verify-desktop-chat/model/chat/ChatQueue.tla`. |
| I-Q5 | A message that belongs to a running or stopped reply cannot be removed. | Remove takes a message the Coach already answers. |
| C-1 | Across a crash after any step: no message is shown waiting or stopped while its reply is saved; after the start, no claim is left whose reply is saved; a message with a saved reply is never sent again; every accepted message is in the queue, has a saved reply, or was removed or discarded; and in the end every message that was not removed or discarded gets its reply. | A message shows twice, gets two replies, or disappears. |

## Run it

From the repo root (needs built workspace packages; if `@enduragent/coach-contract` does not resolve, run `pnpm --filter "@enduragent/coach^..." build` first):

```
pnpm --filter @enduragent/core exec vitest run tests/fv-chat-queue-model.test.ts
pnpm --filter @enduragent/coach exec vitest run tests/fv-chat-crash.test.ts
```

The queue model runs 300 random sequences of up to 40 actions (about 8 s); the crash test runs 60 sequences of up to 15 steps (about 25 s). `FV_RUNS=<n>` changes the count (use 1000 and 400 for a deep run); `FV_SEED=<n>` replays one seed of the queue model. A pass is expected.

## How the tests map to the code

Each command of the queue model is one call that the code makes as one indivisible synchronous `ChatQueueStore.update` or store method:

| Test command | Code it stands for |
| --- | --- |
| `send` | `actions.ts` `send`: `isAccepted` check, then `acceptMessage` |
| `remove` | `actions.ts` `remove`: `removeMessage`, `GONE` when it returns `null` |
| `option` | `actions.ts` `answerOption`: `addOption` |
| `start-option` | `start.ts`: `addOption(record, option, continuationId)` |
| `skip` | `actions.ts` `skip`: `withoutItem` of a waiting option |
| `claim` | `sender.ts` `startNext`: `claimNext` (only with items, no running or stopped claim, no hold) |
| `complete` | engine reconcile of a stored turn: `ChatQueueStore.complete` |
| `stop` | `ChatQueueStore.requireRetry` |
| `refuse` | `sender.ts` `enginePort.refused`: `waitAgain(record, refusal)` |
| `retry` / `discard` / `recheck` | `actions.ts` `retry` (`waitAgain`), `discard` (`withoutClaim`), `sender.ts` `recheck` (`withoutHold`) |

The crash test uses `desktopChatPorts(path, dataDir)` from `packages/coach/tests/helpers/desktop-chat-ports.ts`: with a `dataDir`, the queue is the real core `createConversationStore` with the SQLite terminal turns, as in `composition.ts`. Its engine stands in for `packages/engine/src/chat-queue-runner.ts` `runClaimed` and `snapshot` (not exported): `claimed` → `markChatQueueSent` → the turn record (`turn-completed` or `turn-interrupted`) → `getCompletedChatQueueClaim` → `turnStored` → `reconcileChatQueue`. Its steps: send, remove, advance the reply one stage (save it, then let the engine reconcile), retry, discard, and crash (close everything, open both stores from disk, run the real startup).

What is left out: the engine's own claim path in `chat-queue-runner.ts` `runQueue` (other chats, not `desktop`), attachments, AI holds and refusals in the crash test, a failed SQLite save (`unsavedReply`, checked by `ReplySaving.tla`), Delete history (`removeChatQueueIfEmpty`), Coach Questions in the crash test, a crash in the middle of `ChatQueueStore.commit` (atomic rename), and the 200-entry limit of the `accepted` list.

## When it fails

- Read the shrunk counterexample: a list of commands or steps. Replay it by hand against the table above.
- Queue model: a `ZodError` with "claim is not queue head" or "a hold needs waiting items" breaks I-Q1. An `AssertionError` with `{ sid, fate, count }` breaks I-Q3. "to have a length of 1" breaks I-Q2. "to be null" in `remove` breaks I-Q5. An order mismatch breaks I-Q4.
- Crash test: the assertion lists what broke in plain words ("is lost", "is shown waiting and saved", "is sent again", "is still claimed", "never got its reply"). Before you call it a bug, check that the same steps happen with the production wiring in `packages/coach/src/composition.ts` and `packages/coach/src/desktop-chat/wire.ts`.
- If the change was meant to change a rule (for example a new caller or a new guard), update the command table and the guards in the test first, and check that the new guard is what the code does. Never loosen a check only to make it pass.

## Coverage record

- Files: `packages/core/src/agent/chat-queue-record.ts` (`acceptMessage`, `removeMessage`, `withoutItem`, `addOption`, `claimNext`, `waitAgain`, `withoutHold`, `withoutClaim`, `claimedItems`, `waitingItems`, `ChatQueueRecordSchema`), `packages/core/src/agent/chat-queue-store.ts` (`update`, `complete`, `requireRetry`, `reconcile`, `getCompletedClaim`, `markSent`, `commit`, `read`), `packages/core/src/agent/conversation-store.ts` (the queue methods), `packages/coach/src/desktop-chat/actions.ts`, `sender.ts` (`startNext`, `closeClaim`, `settled`, `run`, `enginePort`, `recheck`), `start.ts`, `state.ts` (`stoppedReply`, the queue part), `wire.ts` (`createDesktopChat`), and `packages/coach/src/coach-timeline/sqlite-conversation-store.ts` (`appendTurnRecord`, `terminalTurnIdSet`).
- Tests: `packages/core/tests/fv-chat-queue-model.test.ts`, `packages/coach/tests/fv-chat-crash.test.ts`.
- Sync commit: `e7380053b` (branch fix/fv-invariants, into epic/desktop-chat-simplification). Move it forward only after you confirm that the command table and the stand-in engine above still describe the code at the new commit.

## Proven able to fail (at the sync commit)

Each break below was applied to the real source and the check failed:

- `addOption` puts the option behind the first waiting message → fails (I-Q1/I-Q2).
- `claimNext` batches past an option → fails I-Q2.
- `removeMessage` looks at all items, not only waiting ones → fails I-Q5.
- `acceptMessage` does not remember the accepted id → fails I-Q3 (a replied message comes back).
- `withoutClaim` keeps the claimed items → fails I-Q3.
- `acceptMessage` puts the new message first → fails I-Q1/I-Q4.
- `ChatQueueStore.reconcile` never completes the claim of a saved reply (rebuild `@enduragent/core`) → fails C-1.
- `sender.ts` `closeClaim` does not call `engine.getChatQueue` (no reconcile at the start) → fails C-1 after a crash between the save and the reconcile.

Not caught by C-1, and why: the `isSaved` check in `state.ts` `stoppedReply` (the startup reconciles before the window reads the state, so the test never sees that moment), and `send` outside `sender.hold` (a race; `verify-chat-sender-race` checks it).
