---
name: verify-chat-sender-race
description: Checks that the desktop Chat sender never loses a message that chat.act accepted while the next reply starts, by racing the real createChatSender and createChatActions under fast-check's scheduler. Use when a change touches packages/coach/src/desktop-chat/sender.ts, actions.ts, start.ts, history-guard.ts, or adds any new write to the desktop chat queue.
---

# Verify the sender never loses a message

## The rule

I-S1: a message that `chat.act` accepted is never lost when the next reply starts.

Harm if broken: the athlete's message shows as sent, then disappears without a reply.

## Why it is fragile

`sender.ts` `startNext` reads the queue (`settled()`), then waits for the spend limit (`sendingState`) and the attachments (`messagesOfReply`), then saves `update(() => next)`. That save replaces the whole record with the copy it read before the waits. It is safe only because every queue write that can happen while no reply runs is inside `sender.hold`: `actions.ts` (`held`, `retry`), `sender.ts` (`recheck`, `wake`), `start.ts` (called through `sender.hold` in `wire.ts`), and `history-guard.ts` (`hold`). The writes that are not inside `sender.hold` (`run` after a refusal, `enginePort.refused`, the engine's reconcile in `resumeChatQueue`) happen only while a reply runs, and `startNext` returns at once while `reply !== null`. Any new queue writer outside `sender.hold` can lose a message.

## Run it

From the repo root (needs built workspace packages; if imports do not resolve, run `pnpm --filter "@enduragent/coach^..." build` first):

```
pnpm --filter @enduragent/coach exec vitest run tests/fv-sender-race.test.ts
```

It runs 150 random schedules (`FV_RUNS=<n>` changes it), about 3 s. Each schedule has one waiting message `s0`, one `sender.wake()` and 1 to 3 sends, and fast-check orders every awaited promise (`attachments`, the spend summary, the start of each action). A pass is expected. The test also checks that the reply really started with `s0`, so a pass is not an idle run.

## When it fails

- The counterexample is a schedule: the order in which the scheduled promises resolved. Find the send that resolved between `settled()` and `update(() => next)` in `startNext`; the message it saved is missing from `now.queue`.
- A real failure means a queue write ran outside `sender.hold` while no reply ran. Fix the writer (put it in `sender.hold`) or make `startNext` save with `update((current) => claimNext(current, turnId))` instead of `update(() => next)`.
- If you add a new queue writer, add it to the schedule in the test as another scheduled action.

## Scope

Covered: `createChatSender` (`wake`, `startNext`, `settled`, `closeClaim`, `run` start), `createChatActions` `send`, on the repo's fake ports (`packages/coach/tests/helpers/desktop-chat-ports.ts` without a `dataDir`), whose `updateChatQueue` is a synchronous read-modify-write like the real `ChatQueueStore.update`. Not covered: the reply itself (the fake engine never finishes it), other actions (remove, option, skip, retry, discard) and Delete history racing `startNext` (they use the same `held` path as `send`), and two coach processes on one data folder. A crash between steps is checked by `verify-chat-queue-file` (C-1).

## Coverage record

- Files: `packages/coach/src/desktop-chat/sender.ts` (`hold`, `wake`, `startNext`, `settled`, `closeClaim`, `run`, `recheck`, `enginePort`), `packages/coach/src/desktop-chat/actions.ts` (`held`, `send`, `save`), `packages/coach/src/desktop-chat/wire.ts` (`start`), `packages/coach/src/desktop-chat/start.ts`, `packages/coach/src/desktop-chat/history-guard.ts` (`hold`).
- Test: `packages/coach/tests/fv-sender-race.test.ts`.
- Sync commit: `570194004` (branch fix/fv-invariants, into epic/desktop-chat-simplification). Move it forward only after you confirm, with `rg -n "updateChatQueue|sender\.save|\bsave\(" packages/coach/src/desktop-chat packages/coach/src/coach-timeline`, that every queue writer is still inside `sender.hold` or runs only while a reply runs.

## Proven able to fail (at the sync commit)

Taking `send` out of `sender.hold` (`actions.ts`: `return send(action, chatQueue(ports))`) fails the check: the message `s1` was accepted and is missing from the queue. Moving the recheck in `startNext` outside the lock is not caught, and is not a loss: `claimNext` drops the hold anyway.
