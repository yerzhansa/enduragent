---
name: verify-workout-change-sets
description: Formally verify persistent aggregate WorkoutChangeSets lifecycle, crash recovery, Telegram and Terminal approval handshakes, ConfirmationGate, and session reset coupling with TLC TLA+ models. Use before or after changing packages/core/src/workout-change-sets/service.ts, packages/core/src/channels/workout-approval.ts, packages/core/src/channels/telegram.ts, packages/core/src/run-binary.ts, packages/core/src/agent/confirmation-gate.ts, or packages/engine/src/agent/coach-agent.ts (resetSession).
---

# Verify Workout Change-Sets (Formal Verification)

This skill exhaustively model-checks Enduragent's persistent aggregate workout change-sets, crash recovery, Telegram and Terminal approval handshakes, `ConfirmationGate`, and `/start` session reset coupling using **TLC (`tla2tools@1.7.4`)**. Code facts are extracted directly from the live TypeScript source in `scripts/facts.ts` (with comments stripped), matched against committed `.cfg` constants, verified with reachability witnesses and broken-variant mutants, and checked against fixed-variant proofs.

Always inspect TLC results and traces with the pstack `/statechart` skill. When an invariant breaks, `/statechart` shows the shortest counterexample in plain athlete-facing words; when a check passes, `/statechart` draws how the system moves between states.

## When to run this skill

Run this skill whenever a change touches any file listed in the **Coverage & Sync Record** below. Before editing, check `git log 161fde5cb..HEAD -- <covered-files>` (or run `check.ts`, which exits `3` if any fingerprinted anchor changed since the sync commit).

## Coverage & Sync Record

**Last confirmed sync commit:** `161fde5cb`

| Model | Scope | Covered Files & Functions |
| --- | --- | --- |
| `model/change-set/WorkoutChangeSetLifecycle.tla` | 12-state persistent store, revision/abandon, uncertain recovery, crash after final write, retry preflight drift, `serial` + `close()` queue drain, single-use token binding, intervals.icu account binding | `packages/core/src/workout-change-sets/service.ts` (`WorkoutChangeSets`, `serial`, `verifyAccount`, `preflight`, `execute`, `recoverRecords`, `readPending`, `prepare`, `settleTurn`, `review`, `acknowledgeDelivery`, `resolve`, `close`) |
| `model/channel-approval/ChannelApprovalHandshake.tla` | Telegram & Terminal delivery, blocked-notice re-emission & dismissal, `/start` + `resetSession` coupling (`WorkoutChangeSets` & `ConfirmationGate`), Terminal readline `control` arming & bare `yes`/`no` handling | `packages/core/src/workout-change-sets/service.ts` (`review`, `acknowledgeDelivery`, `resolve`); `packages/core/src/channels/workout-approval.ts` (`deliverWorkoutReview`, `createTerminalWorkoutApproval`); `packages/core/src/channels/telegram.ts` (`runTurn`, `presentWorkoutReview`, `/start`, `wc:` callback, `cg:` callback); `packages/core/src/run-binary.ts` (`_promptProposalConfirm`, `terminalWorkoutApproval`, readline `line` handler); `packages/core/src/agent/confirmation-gate.ts` (`ConfirmationGate`); `packages/engine/src/agent/coach-agent.ts` (`resetSession`) |

## One-command run

```sh
node verification/models/verify-workout-change-sets/scripts/check.ts
```

Useful flags:

```sh
# Check a single model
node verification/models/verify-workout-change-sets/scripts/check.ts --model change-set
node verification/models/verify-workout-change-sets/scripts/check.ts --model channel-approval

# Print detailed variable-by-variable trace for one rule
node verification/models/verify-workout-change-sets/scripts/check.ts --trace UncertainStateAlwaysRecoverable

# Re-record source fingerprints after auditing intentional code changes
node verification/models/verify-workout-change-sets/scripts/check.ts --confirm
```

Exit codes:
- `0`: live code facts match committed `.cfg` files, holding guards hold, documented open findings break for their known causes and hold when fixed, all witnesses and broken mutants fail as expected, and fingerprints match `161fde5cb`.
- `1`: a regression on a holding guard, unexpected hold/break, broken witness or mutant, `.cfg` drift, or TLC error.
- `2`: Java or TLC (`tla2tools@1.7.4`) is missing (auto-cached in `~/.cache/enduragent-verify/` on first run; override via `JAVA` and `TLA2TOOLS`).
- `3`: a covered function changed since `161fde5cb` (re-read the code, update the model/facts, and re-confirm).

## Rules checked (plain English)

### Open baseline findings (confirmed breaking on `161fde5cb`; hold when fixed)

Do **not** weaken an invariant to make a finding disappear. Fix the product code, verify `scripts/facts.ts` flips the corresponding flag to `true`, update the model's `.cfg`, and remove `finding` from `breaksWhen` so the rule becomes a permanent regression guard.

| Rule | Finding | Severity | Model | Property & Harm |
| --- | --- | --- | --- | --- |
| `UncertainStateAlwaysRecoverable` | `WCS-1` | CRITICAL | `change-set` | Uncertain writes never permanently trap the chat: a `delete` confirmed `NotFound` resolves, and dropped writes offer a cancel/dismiss escape. *Harm:* `prepare()` refuses forever and no cancel button exists. |
| `FailedRevisionPreservesPriorProposal` | `WCS-2` | CRITICAL | `change-set` | A failed or crashed `revise`/`replace` turn preserves the athlete's prior active proposal, and an `abandoned` set never leaks `finished` receipts into a later unrelated `complete` set. *Harm:* prior proposal is wiped to `abandoned`, and the next unrelated set claims old finished writes. |
| `BlockedStateDoesNotTrapOrSpamChat` | `WCS-3` | HIGH | `channel-approval` | A `blocked` proposal offers a cancel/dismiss path and does not re-emit its blocked notice on every subsequent unrelated chat reply. *Harm:* every unrelated Telegram/CLI reply spams the blocked error forever with no cancel control. |
| `SessionResetClearsPendingApprovals` | `WCS-4` | HIGH | `channel-approval` | `/start` (`resetSession`) clears or cancels stale pending `WorkoutChangeSets` and `ConfirmationGate` proposals from the previous conversation. *Harm:* old buttons still execute prior-conversation mutations and replies re-prompt stale confirmations. |
| `CrashAfterLastWriteRecoversCompleted` | `WCS-5` | MEDIUM | `change-set` | Crashing between `preflighting(pending=[])` and `completed` after the final write recovers as `completed`. *Harm:* restart surfaces a bogus 0-item `retry-ready` proposal. |
| `RetryPreflightDriftPreservesRetryMode` | `WCS-6` | MEDIUM | `change-set` | Preflight drift (`checked.changed`) during a `retry` preserves `retry-ready` mode instead of downgrading to `review-ready`. *Harm:* re-arms initial approval and double-fires `onDecision("approved")`. |
| `TerminalApprovalNeverHijacksReply` | `WCS-8` | HIGH | `channel-approval` | Terminal approval clears stale `control` when a set is abandoned/changed and never treats bare `"yes"`/`"no"` replies as immediate calendar execution. *Harm:* answering a coach question with `"yes"`/`"no"` immediately writes/cancels workouts, and stale `control` swallows later CLI input. |

### Holding regression guards (must stay green)

| Rule | Model | Property & Harm |
| --- | --- | --- |
| `CloseWaitsForAllQueuedOps` | `change-set` | `service.close()` awaits the active `queue` before setting `closed = true` and closing the store, and `serial()` rejects operations queued after `close()` once JS Promise FIFO settlement runs (verified live in Node). *Harm:* removing `await queue` or `if (closed)` lets a store write execute after shutdown releases the writer lock. |
| `TokenBoundSingleUseApproval` | `change-set` | `resolve()` acts only when the record is `awaiting-approval` with a matching token digest, and claims `preflighting` before async I/O so the same token cannot execute twice. *Harm:* replaying or double-tapping a button duplicates calendar writes or acts on a superseded proposal. |
| `AccountChangeBlocksExecution` | `change-set` | If the intervals.icu account identity changes before `preflight()`, execution transitions to `blocked` and writes zero workouts. *Harm:* writes one athlete's planned workouts to a different intervals.icu account. |

## Telling a real bug from a modeling error

When `check.ts` exits `1` or TLC reports an unexpected violation:

1. Re-run with `--trace <Rule>` and read the shortest trace with `/statechart`.
2. Open the exact file and line cited in the TLA+ action comments for each step in the trace.
3. Check whether the real TypeScript code actually permits every step in that order:
   - **If the real code permits every step:** it is a **real bug** (or regression). Fix the product code, add a Vitest regression test, update `scripts/facts.ts` / `.cfg` if a finding was resolved, and re-run `check.ts`.
   - **If the real code prevents one of the steps:** it is a **modeling error** (or a fact extractor in `scripts/facts.ts` missed an equivalent guard syntax). Tighten the TLA+ action guard or fact extractor to match the real code—never weaken an `INVARIANT` to make TLC pass.

## Updating the verification & advancing the sync commit

1. Re-read every changed anchor reported by `STALE` (exit `3`) against its `.tla` model and `scripts/facts.ts`.
2. Update the `.tla` model, `view.ts`, `scripts/facts.ts`, and `.cfg` constants to reflect intentional design changes or newly fixed findings (removing `finding` from `breaksWhen` once a finding is fixed so it becomes a blocking regression guard).
3. Commit the covered product files first, then run:
   ```sh
   node verification/models/verify-workout-change-sets/scripts/check.ts --confirm
   ```
4. Update **Last confirmed sync commit** above **only after** confirming that both models accurately describe the code at the recorded commit, then re-run `node verification/models/verify-workout-change-sets/scripts/check.ts` and confirm exit `0`.

## Scope, bounds, and exclusions

- **Bounds checked:**
  - `change-set` (`WorkoutChangeSetLifecycle.tla`): 1 chat, up to 2 complete change-sets (`setEpoch \in 0..2`), 2 workout items per set (`pending \in 0..2`, `finished \in 0..3`), up to 1 revision (`revised \in BOOLEAN`), 2 token generations (`tokenIssued \in 0..2`), single intervals.icu account identity flip, and 1 queued operation during `service.close()`.
  - `channel-approval` (`ChannelApprovalHandshake.tla`): Telegram and Terminal channels explored disjointly (`channel \in {"telegram", "terminal"}`), 1 `/start` session reset (`convEpoch \in {1, 2}`), 1 active `WorkoutChangeSets` proposal and 1 `ConfirmationGate` proposal.
- **Not covered by these models:** Zod payload validation schemas (`record.ts`), workout card PNG rendering and Telegram HTML/photo chunking (`presentation.ts`, `review.ts`), filesystem `fsync`/atomic rename durability and OS lock semantics (`store.ts`), intervals.icu HTTP client serialization (`calendar.ts`), and `ConfirmationGate` 10-minute wall-clock TTL expiration timing (`confirmation-gate.ts`).
