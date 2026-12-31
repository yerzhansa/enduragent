---
name: verify-workout-preparation-turns
description: "Formally model-checks LLM turn execution, retries, workout preparation staging/settlement, reply verification, and correction prompt transport across providers using TLA+ (TLC). Use when changing packages/engine/src/agent/coach-agent.ts (chat retry loop, abort/write handling, workoutSession lifecycle), packages/engine/src/agent/workout-preparation.ts (WorkoutPreparationTurns), packages/engine/src/agent/workout-reply.ts (resolveTurnReply, verifyWorkoutReply), packages/engine/src/agent/workout-preparation-recovery.ts (assessWorkoutPreparation, assessDeclinedWorkoutReply, workoutPreparationCorrectionMessages), packages/engine/src/agent/codex/responses.ts (convertMessagesToInput), packages/engine/src/agent/claude-cli/bridge.ts (splitPrompt), or packages/engine/src/agent/codex-agent/bridge.ts (splitPrompt)."
---

# Verify workout preparation turns

Formal TLA+ (TLC) verification of `CoachAgent.chat` retries, `WorkoutPreparationTurns` staging and settlement, `verifyWorkoutReply`, and correction prompt transport across `openai-codex`, `claude-cli`, and `codex-agent`.

- **Sync commit:** `52fca1622`
- **Model:** `verification/models/verify-workout-preparation-turns/model/WorkoutPreparationTurns.tla`
- **View:** `verification/models/verify-workout-preparation-turns/model/view.ts`
- **Fact extractor:** `verification/models/verify-workout-preparation-turns/scripts/facts.ts`
- **Fingerprints:** `verification/models/verify-workout-preparation-turns/references/coverage.json`

## When to run this check

Run this check whenever a change touches any of the covered files and functions:

- `packages/engine/src/agent/coach-agent.ts` — `chat()` (`workoutSession` setup, `while (true)` retry loop, inner `catch (err)` abort/write/retry handling, outer `catch (terminalErr)` abort handling)
- `packages/engine/src/agent/workout-preparation.ts` — `attemptForPhase`, `isPreparationClosed`, `begin` (`complete`, `fail`, `failAttempt`, `close`), `attemptedPreparation`, `submit`, `wrap`, `inspect`, `settle`
- `packages/engine/src/agent/workout-reply.ts` — `completesStagedReply`, `verifyWorkoutReply`, `resolveTurnReply`
- `packages/engine/src/agent/workout-preparation-recovery.ts` — `assessWorkoutPreparation`, `assessDeclinedWorkoutReply`, `workoutPreparationCorrectionMessages`
- `packages/engine/src/agent/codex/responses.ts` — `convertMessagesToInput`
- `packages/engine/src/agent/claude-cli/bridge.ts` — `splitPrompt`
- `packages/engine/src/agent/codex-agent/bridge.ts` — `splitPrompt`

## Run the check

```bash
node verification/models/verify-workout-preparation-turns/scripts/check.ts
```

Optional focused runs:

```bash
node verification/models/verify-workout-preparation-turns/scripts/check.ts --trace RetryableErrorNeverTaintsRetry
node verification/models/verify-workout-preparation-turns/scripts/check.ts --confirm
```

Exit codes:

- `0` — live code facts, committed `.cfg`, holding rules, reachability witnesses, broken-variant mutants, and coverage fingerprints all agree.
- `1` — a regression, unexpected hold/break, cfg drift, witness/mutant failure, or TLC error.
- `2` — Java or TLC 1.7.4 could not be found/fetched.
- `3` — covered TypeScript code changed since sync commit `52fca1622` (re-read the changed functions against the model, update `facts.ts`/model/cfg if needed, then run `--confirm`).

Always read TLC results and state graphs with the `/statechart` skill so every counterexample or passing chart is presented in plain English using `model/view.ts`.

## Verified rules

| Rule | Status at `4009c0b00` | Plain-English guarantee | Harm if broken |
| --- | --- | --- | --- |
| `RetryableErrorNeverTaintsRetry` | **Holds** (fixed `WP-1`) | A retryable LLM error (429/5xx/overflow/timeout) on a turn that has not touched workout preparation leaves `workoutSession` usable, so a clean retry delivers its valid reply (and commits if it validly staged). `failAttempt()` still taints a session that saw preparation, so a replayed generation never commits an earlier attempt's proposal. | Any transient error on attempt 1 poisons `workoutSession`, replacing a clean Q&A or workout retry with `WORKOUT_PREPARATION_FAILED_MESSAGE` and abandoning staged changes. |
| `AbortAfterWriteEmitsInterrupted` | **Holds** (fixed `WP-2`) | Stopping a turn (`signal.aborted`) after a committed write (`writesCommitted > 0`) settles as `"interrupted"`, not as an `"unknown"` error with `TAINTED_BY_WRITES_MESSAGE`. | Clicking Stop after a saved memory/note misreports a write error and appends `TAINTED_BY_WRITES_MESSAGE` instead of an interrupted turn. |
| `PreStageErrorCanExplainHonestly` | **Holds** (fixed `WP-3`) | After a pre-staging validation error, an honest explanation without staging is checked by reply verification (like `declined`) instead of unconditionally hard-failing. The turn still settles as `abandon`. | Honest explanations of why a workout could not be staged are silently discarded and replaced with a generic preparation-failure reply. |
| `StagedOnStepLimitNotDiscarded` | **Holds** (fixed `WP-4`) | Validly staging a complete workout set on the final tool step (`finishReason === "tool-calls"`) keeps the turn and commits the staged proposal. The reply is the prepared-review copy, because the last step's text came before a tool call. | A complete, valid workout proposal staged on step 10 is discarded and abandoned solely because `finishReason !== "stop"`. |
| `CorrectionPromptReachesProvider` | **Holds** (fixed `WP-5`) | A correction pass after `requires_preparation` delivers `CORRECTION_PROMPT` to `openai-codex`, `claude-cli`, and `codex-agent` as a trailing `role: "user"` message. The three transports still drop a trailing `role: "system"` message, so the role is the guard. | The correction pass runs blind: `codex/responses.ts` skips a trailing `system` message, and `claude-cli` / `codex-agent` `splitPrompt` truncate after the last `user` message. |
| `SingleStagedSubmissionPerTurn` | **Holds** | Once a turn stages a workout set, any second preparation call in the same turn taints the turn and never commits. | Multiple staged workout sets in one turn could silently overwrite or commit conflicting calendar proposals. |
| `PostStageToolErrorTaintsProposal` | **Holds** | Any tool failure after staging transitions the turn to tainted and forces `abandon` at `settleTurn`. | A failed post-stage tool call could leave the athlete's reply inconsistent with a silently committed proposal. |
| `AbortedTurnNeverCommits` | **Holds** | An aborted turn never commits a staged workout set to the approval store. | Clicking Stop during a turn could still commit an unwanted pending workout proposal for approval. |

Workout checks (`assessWorkoutPreparation`, `assessDeclinedWorkoutReply`) send `cacheKey` as `<chat cacheKey>:workout-assessment`, so a `claude-cli` check never resumes or replaces the chat's pooled session. TLC does not model this; `packages/engine/tests/workout-preparation-recovery.test.ts` and `workout-preparation-host.test.ts` guard it.

## Scope, bounds, and assumptions

- **Bounded single-turn scope:** Models one chat turn with `workoutSession` enabled (non-`plan:` chats), at most one retryable error recovery loop, at most one committed replay-unsafe write, and one correction pass across all three providers (`openai-codex`, `claude-cli`, `codex-agent`).
- **Retry from an untouched session only:** `RetryableLlmError` fires only while `prepPhase = "untouched"`. A retry after preparation is tainted by `failAttempt()` and abandons; the model does not explore that path.
- **Abstracted away:** Token/compaction math, backoff sleep timing, deadline clock arithmetic (`turnBudget.remainingMs()`), multi-turn approval UI state, and `plan:` chats where `workoutSession` is `undefined`.
- **Notes that an earlier try saved:** The request names them, and the app does not write the same note again (`saved-notes.ts`). This is not in the model. The answer for such a note does not count as a write, so a later error can still be retried. When the turn saved only notes, an error after them ends as a failed turn and not with `TAINTED_BY_WRITES_MESSAGE`. The model has one outcome for both, `tainted-write-error`: in both the staged set is abandoned.
- **Deadlock freedom:** TLC verifies `TypeOK` and `NoDeadlock` (via the terminal `Done` stuttering step) across the full reachable state space.

## Telling a real bug from a modeling error

1. **Read the printed code facts first.** Every flag is extracted from comment-stripped live TypeScript in `scripts/facts.ts`.
   - If a flag flipped because your edit changed the real behavior (for example, removing `!signal.aborted` in `settle()`), the counterexample trace points to a **real regression** — fix the product code.
   - If a flag flipped because you refactored syntax (renamed a local variable or extracted a helper) while keeping the exact behavior, the fact extractor in `scripts/facts.ts` is stale — update the extractor to recognize the refactored code without weakening what it checks.
2. **If `TypeOK` or TLC fails cleanly with an unexpected violation:** Inspect the trace with `--trace <Rule>` and `/statechart`. Check whether the transition sequence is reachable in live TypeScript:
   - If every step in the trace is possible in live code, it is a **real bug** (do not weaken the invariant).
   - If a step in the trace cannot happen in live code because of a guard missing from `WorkoutPreparationTurns.tla`, add the code-backed guard with its exact `file:line` anchor.
3. **If exit code is `3` (`STALE`):** Covered product code changed since `52fca1622`. Re-read each reported block against `WorkoutPreparationTurns.tla` and `scripts/facts.ts`.

## Updating after an intended change or fix

1. If a change flips a flag:
   - Update `model/WorkoutPreparationTurns.cfg` so every flag matches the live code. All eight rules sit in `INVARIANTS`; none is an open finding, so a broken rule fails CI with exit `1`.
   - Never add a `finding: "..."` tag back to a `breaksWhen` entry to make a regression pass. Fix the product code.
   - If a refactor kept the behavior but the extractor no longer recognizes it, update the extractor in `scripts/facts.ts` without weakening what it checks.
2. Commit your product changes, then record the new fingerprints and sync commit:
   ```bash
   node verification/models/verify-workout-preparation-turns/scripts/check.ts --confirm
   ```
3. Update the **Sync commit** line at the top of this `SKILL.md` to the commit printed by `--confirm` ONLY after confirming the model accurately describes the code at that commit.
4. Re-run `node verification/models/verify-workout-preparation-turns/scripts/check.ts` and confirm exit `0`.
