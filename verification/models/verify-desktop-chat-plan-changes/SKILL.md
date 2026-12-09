---
name: verify-desktop-chat-plan-changes
description: Formally verify Desktop Chat Plan Changes, flexible-plan daily workout choice totals, preview/apply busy and epoch guards, composer text routing, AI readiness gating (canType vs canDrain), and Answer Check DB-vs-UI synchronization with TLC TLA+ models. Use before or after changing packages/sport-cycling/src/plan-change.ts, packages/coach/src/plan-change-operations.ts, packages/coach/src/plan-change-kept-edits.ts, packages/coach/src/plan-calendar-edit.ts, packages/kernel/src/planning/pending-check-repository.ts, apps/desktop-renderer/src/chat/controller.ts (plan change methods), apps/desktop-renderer/src/chat/controller-helpers.ts (planChangeNeedsAi, planChangePreviewBlocked, shouldRouteTextToPlanChange), apps/desktop-renderer/src/ui/chat/PlanChangeCheckDock.tsx, apps/desktop-renderer/src/ui/chat/AnswerCheckCard.tsx, or apps/desktop-renderer/src/ui/chat/ChatView.tsx (planChangeRouting).
---

# Verify Desktop Chat Plan Changes (Formal Verification)

This skill exhaustively model-checks Desktop Chat's Plan Change preview/apply lifecycle, flexible-plan daily workout choice totals, composer text routing, AI readiness gating (`canType` vs `canDrain`/`setupReady`), and Answer Check state machine using **TLC (`tla2tools@1.7.4`)**. Code facts are extracted directly from the live TypeScript source in `scripts/facts.ts` (comments stripped), verified against committed `.cfg` constants, reachability witnesses, broken-variant mutants, and fixed-variant proofs.

Always inspect TLC results and traces with the pstack `/statechart` skill. When an invariant breaks, `/statechart` shows the shortest counterexample in plain athlete-facing words; when a check passes, `/statechart` draws how the system moves between states.

## When to run this skill

Run this skill whenever a change touches any file in the **Coverage & Sync Record** below. Before editing, check `git log 14305b9d5..HEAD -- <covered-files>` (or run `check.ts`, which exits `3` if any fingerprinted anchor changed since the sync commit).

## Coverage & Sync Record

**Last confirmed sync commit:** `14305b9d5`

Re-synced on 2026-12-09 after ADR-0095 Slice 1 (`68b8693a9`), PR #1478 (`937796e7a`, coach handoff + single-ride `easy-ride` intent), PR #1489 (`c14b8dfe5`), and Slice 1 AI readiness gating (`14305b9d5`). The previous sync `e1a449d0e` (landed in `a88d2c3f7`, #1481) covered flexible-plan totals before `canChat` split into `canType` vs `canDrain`. In `14305b9d5`, `PlanChangeCheckDock` and `PlanChangeCheckEditor` moved from `PlanChangeCards.tsx` to `PlanChangeCheckDock.tsx`, and AI-backed Plan Change entry points (`routesTextToPlanChange`, `handOffPlanChange`, `previewPlanChange` `"text"` & `"check-action"` `"retry"`, `PlanChangeCheckEditor` `Continue`, and `AnswerCheckCard` `Retry`) were gated on `canDrain`/`setupReady` while deterministic intents (`choose-workout`, `apply`, `Confirm`, `Cancel`, `Skip`) continue to work without AI.

| Model | Scope | Covered Files & Functions |
| --- | --- | --- |
| `model/plan-change-flow/PlanChangeFlow.tla` | Flexible-plan `choose-workout` totals, `previewPlanChange`/`applyPlanChange` `busy` vs `epoch` lock, hidden `textRouting` on failed button preview, `previewAttempt` version reuse, paused/invalid submit guard, apply pending guard, AI readiness gating (`canDrain`) for text Plan Changes vs deterministic intents | `packages/sport-cycling/src/plan-change.ts` (`totalMinutes`, `planTotals`, `applyScheduleIntent`); `packages/coach/src/plan-change-kept-edits.ts` (`keepingEdits` totals); `packages/coach/src/plan-calendar-edit.ts` (calendar edit totals); `packages/coach/src/plan-change-operations.ts` (`plan_change.preview`, `plan_change.apply`); `apps/desktop-renderer/src/chat/controller-helpers.ts` (`planChangeNeedsAi`, `planChangePreviewBlocked`, `shouldRouteTextToPlanChange`); `apps/desktop-renderer/src/chat/controller.ts` (`routesTextToPlanChange`, `handOffPlanChange`, `closePlanChange`, `previewPlanChange`, `applyPlanChange`, `submit`); `apps/desktop-renderer/src/ui/chat/PlanChangeCheckDock.tsx` (`PlanChangeCheckEditor`, `PlanChangeCheckDock`); `apps/desktop-renderer/src/ui/chat/AnswerCheckCard.tsx` (`AnswerCheckCard`); `apps/desktop-renderer/src/ui/chat/ChatView.tsx` (`planChangeRouting`) |
| `model/answer-check/PlanChangeAnswerCheck.tla` | Answer Check `busy`/`ready`/`error` DB vs UI dock sync, Confirm rejection transaction rollback vs Retry loop, stale Plan version revalidation, daemon startup crash recovery, AI readiness gating (`canDrain`) for text submit / edit Continue / Retry vs deterministic Confirm / Cancel | `packages/coach/src/plan-change-operations.ts` (`ready`, `runCheck`, `plan_change.preview`); `packages/kernel/src/planning/pending-check-repository.ts` (`admit`, `settle`, `resolve`); `apps/desktop-renderer/src/chat/controller-helpers.ts` (`planChangeNeedsAi`, `planChangePreviewBlocked`); `apps/desktop-renderer/src/chat/controller.ts` (`previewPlanChange`); `apps/desktop-renderer/src/ui/chat/PlanChangeCheckDock.tsx` (`PlanChangeCheckEditor`, `PlanChangeCheckDock`); `apps/desktop-renderer/src/ui/chat/AnswerCheckCard.tsx` (`AnswerCheckCard`) |

## One-command run

```sh
node verification/models/verify-desktop-chat-plan-changes/scripts/check.ts
```

Useful flags:

```sh
node verification/models/verify-desktop-chat-plan-changes/scripts/check.ts --model plan-change-flow
node verification/models/verify-desktop-chat-plan-changes/scripts/check.ts --model answer-check
node verification/models/verify-desktop-chat-plan-changes/scripts/check.ts --trace FlexibleChoicePreservesPlanTotals
node verification/models/verify-desktop-chat-plan-changes/scripts/check.ts --confirm
```

Exit codes:
- `0`: live code facts match committed `.cfg` files, all holding guards pass, all open findings reproduce their counterexamples and hold in the fixed variant, all witnesses and broken mutants fail as expected, and fingerprints match `14305b9d5`.
- `1`: a regression on a holding guard, unexpected hold/break, broken witness or mutant, `.cfg` drift, or TLC error.
- `2`: Java or TLC (`tla2tools@1.7.4`) is missing (auto-cached in `~/.cache/enduragent-verify/`).
- `3`: a covered function changed since `14305b9d5` (re-read the code, update the model/facts, and re-confirm).

## Rules checked (plain English)

### Open findings at `14305b9d5`

| Finding | Rule | Plain-English Property | Harm |
| --- | --- | --- | --- |
| `PC-2` | `PlanChangeBusyAlwaysSettles` | `planChange.busy` always clears when `previewPlanChange` or `applyPlanChange` finishes. | A concurrent chat turn (`epoch += 1`) skips `publishChange({ busy: false })` in `finally`, permanently deadlocking all Plan Changes and text-routed chat submit. |
| `PC-3` | `TextRoutingMatchesVisibleCancelBar` | Composer `textRouting` is not left active while the Plan Change Cancel bar is hidden (`open: false`). | A rejected or failed button-triggered preview (`choose-workout` / `inverse`) leaves `textRouting: true` with `open: false`, silently hijacking ordinary Main Chat messages with no Cancel button. |
| `PC-4` | `PreviewRetryUsesFreshVersionAfterRefresh` | Retrying a failed preview after `planLibrary` refreshes sends the new `active.version`. | `previewAttempt` reuses the old `expectedVersion`, causing spurious `stale-version` rejections. |
| `PC-5` | `CheckRetryButtonOnlyWhenServerAcceptsRetry` | The UI only renders a Retry button when the server's persisted check is in state `error`. | After a rejected Confirm rolls back the DB check to `ready`, `PlanChangeCheckDock` fakes `state: "error"`, so clicking Retry loops forever on `stale-version`. |
| `PC-6` | `CheckRejectionNeverTrapsComposer` | A rejected Confirm does not leave the rolled-back `ready` check docked and locking the composer. | The athlete's Main Chat composer stays disabled until they discover Cancel or Edit. |

### Holding regression guards

- `FlexibleChoicePreservesPlanTotals` (fixed `PC-1`): dating an undated flexible-plan workout keeps plan totals equal. `totalMinutes()` never reads `workout.date`, `planTotals()` sums it, and coach kept-edit approval and calendar edits build both totals with `planTotals()`.
- `PausedOrInvalidTextNeverAppendsOrphanMessage`: paused/invalid text is rejected before `append-athlete-message`.
- `ApplyNeverFiresWithoutPendingOrRetry`: `applyPlanChange` requires a pending change or matching retry attempt.
- `TextPlanChangeRequiresAiReadiness`: AI-backed text Plan Change routing and preview (`"text"` and check `"retry"`) never fire while `~canDrain`, while deterministic intents (`choose-workout`, `apply`) still work without AI.
- `StalePlanVersionNeverConfirmsCheck`: `pending-check-repository.ts` `resolve()` revalidates `current(owner)`.
- `InterruptedCheckRecoversToRetryableError`: daemon startup `ready()` settles interrupted `busy` checks to `error`.
- `AnswerCheckAiActionsRequireReadiness`: AI-backed Answer Check actions (text submit, `PlanChangeCheckEditor` `Continue`, `AnswerCheckCard` `Retry`) never fire while `~canDrain`, while deterministic `Confirm` and `Cancel` still work without AI.

## Telling a real bug from a modeling error

1. Run `--trace <RuleName>` and read the shortest path with `/statechart`.
2. Replay each action step against the real TypeScript code (unit test or live repro). If the real code forbids a transition the model allowed, refine the `.tla` model and `scripts/facts.ts`; never weaken an `INVARIANT` to make TLC pass.

## Updating the verification & advancing the sync commit

Use `/maintain-formal-verification-skill` when bringing this skill back in line after product changes:

1. Re-read every changed anchor reported by `STALE` (exit `3`) against its `.tla` model and `scripts/facts.ts`.
2. Update the `.tla` model, `view.ts`, `scripts/facts.ts`, and `.cfg` constants (removing `finding` from `breaksWhen` once an open finding is fixed so it becomes a permanent regression guard).
3. Commit the covered product files first, then run `node verification/models/verify-desktop-chat-plan-changes/scripts/check.ts --confirm`.
4. Update **Last confirmed sync commit** above **only after** confirming both models accurately describe the code at that commit, then re-run `check.ts` and confirm exit `0`.

## Scope, bounds, and exclusions

- **Bounds checked:** 1 active flexible Plan with 100 min of undated volume, plan versions `{1, 2}`, 1 epoch increment (`0..1`), 1 in-flight preview/apply RPC, 1 Answer Check with 1 daemon crash/restart cycle, and `canDrain \in BOOLEAN` toggling across `OnboardingBecomesReady` and `OnboardingLosesProvider`.
- **Not covered:** intervals.icu HTTP mirror synchronization, supporting-event source revision hashing, race-window date arithmetic, single-ride `easy-ride` rule matching (`plan-change-rules.ts`), and kept-edit calendar approval (`coach-change-controller.ts` UI rendering).
