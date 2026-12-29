---
name: verify-workout-change-sets
description: Formally verify how the coach prepares a workout set - staging, a second proposal in one turn, and going back to the open card after a failed or crashed revision - with a TLC TLA+ model. Use before or after changing packages/core/src/workout-change-sets/service.ts, or recover(), whyWaiting(), makeRoom(), beforePrepare or closePostedBefore() in packages/core/src/workout-change-sets/desktop.ts.
---

# Verify Workout Change-Sets (Formal Verification)

This skill checks one saved workout set while the coach prepares it, with **TLC (`tla2tools@1.7.4`)**. `scripts/facts.ts` reads the facts from the live TypeScript code (comments stripped) and compares them with the committed `.cfg`. Every rule has a witness that must be reachable, and planted breaks that must fail.

Sending the card, a lost answer, the account check, Cancel and Dismiss are in [`verify-desktop-chat`](../verify-desktop-chat/SKILL.md) (`ChatWorkout.tla`). This model has them only in a short form. Which attempt of a turn owns a set is in [`verify-workout-preparation-turns`](../verify-workout-preparation-turns/SKILL.md).

Read TLC results and traces with the pstack `/statechart` skill.

## Coverage & Sync Record

**Last confirmed sync commit:** `5c9c7a99b`

| Model | Scope | Covered code |
| --- | --- | --- |
| `model/change-set/WorkoutChangeSetLifecycle.tla` | Staging a set or a revision, two proposals in one turn, saving the turn, rollback after a failed turn or a crash, Delete history | `service.ts`: `prepare`, `settleTurn`, `rollback`. `desktop.ts`: `recover`, `whyWaiting`, `makeRoom`, `beforePrepare`, `closePostedBefore` |

## One-command run

```sh
node verification/models/verify-workout-change-sets/scripts/check.ts
```

Useful flags:

```sh
# Print the trace for one rule, variable by variable
node verification/models/verify-workout-change-sets/scripts/check.ts --trace FailedRevisionPreservesPriorProposal

# Record the source fingerprints again after you read the changed code
node verification/models/verify-workout-change-sets/scripts/check.ts --confirm
```

Exit codes:
- `0`: the code facts match the `.cfg`, both rules hold, every witness and planted break fails as expected, and the fingerprints match.
- `1`: a rule broke, a witness or planted break did not fail, the `.cfg` differs from the code, or TLC stopped with an error.
- `2`: Java or TLC is missing. TLC goes to `~/.cache/enduragent-verify/` on the first run. Set `JAVA` and `TLA2TOOLS` to use your own.
- `3`: covered code changed since the sync commit. Read it again, update the model and the facts, and confirm.

## Rules checked

| Rule | Property | Harm if broken |
| --- | --- | --- |
| `FailedRevisionPreservesPriorProposal` | The athlete keeps the open card until they decide or delete the history. A revision that fails, crashes or proposes twice goes back to it. | A stopped reply, an AI timeout or a crash in a revision deletes the workouts that the athlete was about to send. |
| `FreshSetHasNoOldReceipts` | A new set never says that a workout of an older set is in the calendar. | After Delete history, the next card shows old workouts as sent. |

There are no open findings. Do **not** weaken a rule to make a finding disappear.

## A real bug or a modeling error

1. Run again with `--trace <Rule>` and read the shortest trace.
2. Check in the code whether every step can happen in that order.
3. If it can, it is a real bug: fix the code and add a Vitest test. If it cannot, tighten the step or the fact that is wrong.

## Updating the model

1. Read every anchor that `STALE` names against the `.tla` file and `scripts/facts.ts`.
2. Update the model, `view.ts`, the facts and the `.cfg`.
3. Commit the product files first, then run `check.ts --confirm`.
4. Put the new commit in **Last confirmed sync commit**, run `check.ts` again and see exit `0`.

## Scope and bounds

- One chat, up to 2 complete sets, 1 revision in a run, and 1 receipt for each set.
- Not covered: the saved schemas (`record.ts`), the file writes and the lock (`store.ts`), and the calls to intervals.icu (`calendar.ts`).
