---
name: verify-workout-change-sets
description: Formally verify persistent aggregate WorkoutChangeSets lifecycle, crash recovery, Telegram and Terminal approval handshakes, ConfirmationGate, and session reset coupling with TLC TLA+ models. Use before or after changing packages/core/src/workout-change-sets/service.ts, packages/core/src/channels/workout-approval.ts, packages/core/src/channels/telegram.ts, packages/core/src/run-binary.ts, packages/core/src/agent/confirmation-gate.ts, or packages/engine/src/agent/coach-agent.ts (resetSession).
---

# Verify Workout Change-Sets (Formal Verification)

This skill exhaustively model-checks Enduragent's persistent aggregate workout change-sets, crash recovery, Telegram and Terminal approval handshakes, `ConfirmationGate`, and `/start` session reset coupling using **TLC (`tla2tools@1.7.4`)**. Code facts are extracted directly from the live TypeScript source in `scripts/facts.ts` (with comments stripped), matched against committed `.cfg` constants, verified with reachability witnesses and broken-variant mutants, and checked against fixed-variant proofs.

Always inspect TLC results and traces with the pstack `/statechart` skill. When an invariant breaks, `/statechart` shows the shortest counterexample in plain athlete-facing words; when a check passes, `/statechart` draws how the system moves between states.

## When to run this skill

Run this skill whenever a change touches any file listed in the **Coverage & Sync Record** below. Before editing, check `git log 7619b98c5..HEAD -- <covered-files>` (or run `check.ts`, which exits `3` if any fingerprinted anchor changed since the sync commit).

## Coverage & Sync Record

**Last confirmed sync commit:** `7619b98c5`

| Model | Scope | Covered Files & Functions |
| --- | --- | --- |
| `model/change-set/WorkoutChangeSetLifecycle.tla` | 12-state persistent store, revision/abandon with rollback to the prior proposal, uncertain recovery and cancel, crash after final write, retry preflight drift, `serial` + `close()` queue drain, single-use token binding, intervals.icu account binding | `packages/core/src/workout-change-sets/service.ts` (`WorkoutChangeSets`, `serial`, `verifyAccount`, `preflight`, `execute`, `recoverRecords`, `rollback`, `readPending`, `prepare`, `settleTurn`, `review`, `acknowledgeDelivery`, `resolve`, `close`) |
| `model/channel-approval/ChannelApprovalHandshake.tla` | Telegram & Terminal delivery, blocked-notice single delivery & cancel-only control, `/start` + `resetSession` coupling (`WorkoutChangeSets.discard` & `ConfirmationGate.clear`), Terminal readline `control` arming & bare `yes`/`no` handling | `packages/core/src/workout-change-sets/service.ts` (`review`, `acknowledgeDelivery`, `resolve`, `discard`); `packages/core/src/channels/workout-approval.ts` (`deliverWorkoutReview`, `createTerminalWorkoutApproval`); `packages/core/src/channels/telegram.ts` (`runTurn`, `presentWorkoutReview`, `/start`, `wc:` callback, `cg:` callback); `packages/core/src/run-binary.ts` (`_promptProposalConfirm`, `terminalWorkoutApproval`, readline `line` handler); `packages/core/src/agent/confirmation-gate.ts` (`ConfirmationGate`, including `clear`); `packages/engine/src/agent/coach-agent.ts` (`resetSession`) |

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
- `0`: live code facts match committed `.cfg` files, all ten rules hold as regression guards (no open findings), all witnesses and broken mutants fail as expected, and fingerprints match `7619b98c5`.
- `1`: a regression on a holding guard, unexpected hold/break, broken witness or mutant, `.cfg` drift, or TLC error.
- `2`: Java or TLC (`tla2tools@1.7.4`) is missing (auto-cached in `~/.cache/enduragent-verify/` on first run; override via `JAVA` and `TLA2TOOLS`).
- `3`: a covered function changed since `7619b98c5` (re-read the code, update the model/facts, and re-confirm).

## Rules checked (plain English)

### Open findings

None. The seven findings `WCS-1`, `WCS-2`, `WCS-3`, `WCS-4`, `WCS-5`, `WCS-6`, and `WCS-8` are fixed, and their rules are now permanent regression guards. If a new finding is documented later, tag its cause with `finding` in `scripts/facts.ts`, keep its `.cfg` flag at the value the code has, and list it here. Do **not** weaken an invariant to make a finding disappear.

### Holding regression guards (must stay green)

| Rule | Fixed finding | Model | Property & Harm |
| --- | --- | --- | --- |
| `UncertainStateAlwaysRecoverable` | `WCS-1` | `change-set` | Uncertain writes never permanently trap the chat: a `delete` whose target is `NotFound` on restart is recorded as `observed-desired-state` (never as a confirmed coach deletion), and an unverifiable write is shown once with a cancel-only control. *Harm if broken:* `prepare()` refuses forever and no cancel button exists. |
| `FailedRevisionPreservesPriorProposal` | `WCS-2` | `change-set` | A failed or crashed `revise`/`replace` turn rolls back to the athlete's prior active proposal (saved as `prior` on the staged record), and a fresh `complete` set never inherits `finished` receipts from an `abandoned` set. *Harm if broken:* the prior proposal is wiped to `abandoned`, and the next unrelated set claims old finished writes. |
| `CrashAfterLastWriteRecoversCompleted` | `WCS-5` | `change-set` | Crashing between `preflighting(pending=[])` and `completed` after the final write recovers as `completed`. *Harm if broken:* restart surfaces a bogus 0-item `retry-ready` proposal. |
| `RetryPreflightDriftPreservesRetryMode` | `WCS-6` | `change-set` | Preflight drift (`checked.changed`) during a `retry` keeps `retry-ready` mode instead of downgrading to `review-ready`. *Harm if broken:* re-arms initial approval and double-fires `onDecision("approved")`. |
| `BlockedStateDoesNotTrapOrSpamChat` | `WCS-3` | `channel-approval` | A `blocked` result is delivered once through the delivery handshake, offers a cancel-only control, and is shown again only on an explicit resend. *Harm if broken:* every unrelated Telegram/CLI reply repeats the blocked error forever with no cancel control. |
| `SessionResetClearsPendingApprovals` | `WCS-4` | `channel-approval` | After a successful `/start` reset, Telegram calls `WorkoutChangeSets.discard()` and `ConfirmationGate.clear()` for the chat, so old buttons run nothing. `/start` runs in `dispatch()`, so `wc:` and `cg:` taps that arrive during the reset wait behind its engine-start slot. *Harm if broken:* old buttons still execute prior-conversation mutations and replies re-prompt stale confirmations. |
| `TerminalApprovalNeverHijacksReply` | `WCS-8` | `channel-approval` | Terminal approval drops a stale `control` when a review is delivered without a new control, and accepts only `approve`, `retry`, and `cancel` (never bare `yes`/`no`). *Harm if broken:* answering a coach question with `yes`/`no` writes or cancels workouts, and a stale `control` swallows later CLI input. |
| `CloseWaitsForAllQueuedOps` | none | `change-set` | `service.close()` awaits the active `queue` before setting `closed = true` and closing the store, and `serial()` rejects operations queued after `close()` once JS Promise FIFO settlement runs (verified live in Node). *Harm if broken:* removing `await queue` or `if (closed)` lets a store write execute after shutdown releases the writer lock. |
| `TokenBoundSingleUseApproval` | none | `change-set` | `resolve()` acts only when the record is `awaiting-approval` with a matching token digest, and claims `preflighting` before async I/O so the same token cannot execute twice. *Harm if broken:* replaying or double-tapping a button duplicates calendar writes or acts on a superseded proposal. |
| `AccountChangeBlocksExecution` | none | `change-set` | If the intervals.icu account identity changes before `preflight()`, execution transitions to `blocked` and writes zero workouts. *Harm if broken:* writes one athlete's planned workouts to a different intervals.icu account. |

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
