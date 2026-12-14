---
name: verify-chat-window-rows
description: Checks window-side rules of the desktop app with fast-check on the real code - every Chat row gets its own React key across frames and a key never moves to another turn (keepRows), every dropped batch of ride files is imported exactly once, and a failed batch is never hidden by the batch after it (the ride import controller). Use when a change touches apps/desktop-renderer/src/coach-chat/rows.ts, coach-chat/state.ts (waitingMessages), ui/coach-chat/Conversation.tsx, or apps/desktop-renderer/src/ride-import.ts.
---

# Verify Chat row keys and held ride imports

## The rules

| Id | Rule, in plain words | Harm if broken |
| --- | --- | --- |
| I-R1 | In every frame, `keepRows` gives each shown Chat row its own key. `Conversation.tsx` uses these keys as React keys and as `data-row` names for scrolling and focus. | React may show a row twice or drop a row, and "jump to" goes to the wrong row. |
| I-R4 | A key shown for one turn's row is never later shown for another turn's row. | The window animates or scrolls one reply into another. |
| I-R2 | Every batch of ride files that the controller accepts (`importPaths`, `holdPaths`) reaches `transport.importFiles` exactly once, whatever the timing. The order is not promised. | Dropped rides are never imported, or imported twice. |
| I-R3 | Every failed batch is the state at some moment the window draws (between two outside events), or a later failure is. | The athlete is never told that a batch of rides was not imported. |

## Run it

From the repo root (needs built workspace packages):

```
pnpm --filter @enduragent/desktop-renderer exec vitest run tests/fv-window-invariants.test.ts
```

About 3 s. `FV_RUNS=<n>` changes the run count (the ride import property runs at most 500). Add `-t 'row keys'`, `-t 'I-R4'`, `-t 'real row path'` or `-t 'held ride'` to run one part. A pass of every test is expected.

## How it maps to the code

- I-R1 has two properties. The first generates frames as `chatRows` builds them: each turn shows once (as `entry`, `reply` or `stopped`), a message belongs to one turn only (proven by `verify-chat-queue-file` I-Q3), and there is no waiting row while a reply runs or is stopped (`waitingMessages` in `coach-chat/state.ts`). The second gives `keepRows` any rows with their own names and links, so the key stays unique also for rows that the first one never makes (for example a Coach Question entry linked into a reply). The `names` from one frame go into the next, as `kept.current` does in `Conversation.tsx`.
- "I-R1 on the real row path" runs `rowSource → chatRows → keepRows` on the case of finding F-1: a reply stops, Retry happens while the daily limit holds (no waiting row), then the limit opens. It expects one row for the message, with its old key.
- I-R2 and I-R3 use fast-check's scheduler to order `chooseImportFiles`, every `importFiles` answer (imported, nothing imported, or an error, chosen for each call), every drop, and every `importHeld` call. In half the runs a listener also calls `importHeld` on every change, as `onboarding/controller.ts` does, so a held batch can start before `thenImportHeld` runs. Between two scheduled events the test records the state, as the window would draw it. At the end it calls `importHeld()` once, as `onboarding/controller.ts` does when setup unlocks. "F-2" is the same case by hand: batch A fails while batch B waits; after B succeeds, A's failure shows again.

## When it fails

- I-R1: the counterexample is a list of frames. Replay it with `keepRows` and look for the row whose fallback key equals a key that an earlier row kept from `before`.
- I-R4: the assertion shows the key and the two turns. Look for a lookup in `keepRows` that takes a key from a name that is not the row's own.
- I-R2: compare `accepted` and `imported`: a missing batch means a held batch was never picked up again; a doubled one means `held.shift()` or the hold was skipped.
- I-R3: the assertion lists the drawn states. A failure that is not followed by a drawn `failed` state was hidden: check `fail`, which remembers a failure while a batch is held, and `thenImportHeld`, which shows it again when nothing is held. Remember it in `fail`, not later: the onboarding listener can start the held batch before `thenImportHeld` runs.

## Coverage record

- Files: `apps/desktop-renderer/src/coach-chat/rows.ts` (`keepRows`, `unusedKey`, `withRetriedMessage`, `chatRows`, `rowSource`), `apps/desktop-renderer/src/coach-chat/state.ts` (`waitingMessages`), `apps/desktop-renderer/src/ui/coach-chat/Conversation.tsx` (use of `keys` and `kept.current`), `apps/desktop-renderer/src/ride-import.ts` (`createRideImportController`: `begin`, `holdPaths`, `importHeld`, `thenImportHeld`, `importPaths`, `execute`, `fail`, `chooseAndImport`).
- Test: `apps/desktop-renderer/tests/fv-window-invariants.test.ts`.
- Sync commit: `570194004` (branch fix/fv-invariants, into epic/desktop-chat-simplification). Move it forward only after you confirm that the frame rules above still match `chatRows` and `waitingMessages`.

## Proven able to fail (at the sync commit)

- `keepRows` without the `!used.has(key)` check → I-R1 (any rows) fails.
- `keepRows` that falls back to `row.key` when another row already has it (no `unusedKey`) → I-R1 (any rows) fails.
- `keepRows` that does not keep the names of a retried turn → the real row path fails.
- `keepRows` without `withRetriedMessage` → the real row path fails.
- `keepRows` reusing any earlier key (first or last of `before`) → I-R4 fails.
- `thenImportHeld` that does not show the remembered failure again, or `fail` that does not remember it → I-R3 and F-2 fail.
- Remembering the failure in `thenImportHeld` instead of `fail` → I-R3 fails in the runs with the onboarding listener (the e2e test `a ride import that fails while another drop waits is still shown after the next import` failed the same way).
- `thenImportHeld` that does not call `importHeld` → I-R2 fails (a held batch is never imported).
- `importHeld` without `held.shift()` → I-R2 fails (a batch is imported twice).
- `importPaths` that does not hold a drop during a running import → I-R2 fails (a batch is lost).
- Not a guard for I-R2: removing the `state.status === "running"` check in `importHeld` keeps "exactly once" (it changes only the order).
