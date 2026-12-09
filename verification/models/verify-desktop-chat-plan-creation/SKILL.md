---
name: verify-desktop-chat-plan-creation
description: Formally verify Desktop Chat Plan Creation lifecycle, start command replay, activate/discard dialogs, /plan locks, split boot readiness (canType vs canDrain), command queue draining, and Limits editor concurrency with TLC TLA+ models. Use before or after changing apps/desktop-renderer/src/chat/plan-creation-flow.ts, packages/coach/src/plan-creation-operations.ts, apps/desktop-renderer/src/chat/controller.ts (openPlanCreation, /plan submit, readPlanCreationLimits), or apps/desktop-renderer/src/ui/chat/plan-creation/LimitsStep.tsx.
---

# Verify Desktop Chat Plan Creation (Formal Verification)

This skill exhaustively model-checks Desktop Chat's Plan Creation flow (`plan-creation-flow.ts`), server start/activate replay semantics (`plan-creation-operations.ts`), `/plan` command lock checks, split boot readiness (`canType` for starting Plan Creation vs `canDrain`/`setupReady` for AI-backed `read_limits`), command queue draining, and the Limits step's async `read_limits`/`preview` concurrency using **TLC (`tla2tools@1.7.4`)**.

Always inspect TLC results and traces with the pstack `/statechart` skill. When an invariant breaks, `/statechart` shows the shortest counterexample in plain athlete-facing words; when a check passes, `/statechart` draws how the system moves between states.

## When to run this skill

Run this skill whenever a change touches any file in the **Coverage & Sync Record** below. Before editing, check `git log 14305b9d5..HEAD -- <covered-files>` (or run `check.ts`, which exits `3` if any fingerprinted anchor changed since the sync commit).

## Coverage & Sync Record

**Last confirmed sync commit:** `14305b9d5`

Re-synced on 2026-12-09 after ADR-0095 Slice 1 (`68b8693a9`), PR #1489 (`c14b8dfe5`), and Slice 1 AI readiness gating (`14305b9d5`). The previous sync commit was `6330ca8ee`. In `68b8693a9`, `openPlanCreation()` and `submit()` switched from `!canChat()` to `!canType()` so athletes can start and complete deterministic Plan Creation before AI setup finishes. In `14305b9d5`, `controller.ts` `readPlanCreationLimits` gated `planCreationFlow.readLimits()` on `canDrain()` and `LimitsStep.tsx` read `setupReady` to guard `read()` and disable `Add` while keeping deterministic `Skip`, `Continue`, and `Remove` available without AI.

| Model | Scope | Covered Files & Functions |
| --- | --- | --- |
| `model/creation-lifecycle/PlanCreationLifecycle.tla` | `openActivate` vs `receive(null)` ghost modal, `startCommandId` replay after discard (`projectAt` status coercion), `/plan` lock guards, empty-draft activation guard, `outputFingerprint` drift check, starting Plan Creation under `canType` before AI setup (`~canDrain`) | `apps/desktop-renderer/src/chat/plan-creation-flow.ts` (`install`, `start`, `confirmDiscard`, `openActivate`, `confirmActivate`); `packages/coach/src/plan-creation-operations.ts` (`projectAt`, `plan_creation.start`, `plan_creation.activate`); `apps/desktop-renderer/src/chat/controller.ts` (`openPlanCreation`, `submit`) |
| `model/command-limits/PlanCreationCommandLimits.tla` | `readLimits` cancellation token across step switches and background card installs that replace the Limits editor, `drainCommands` queue clear on server rejection, `edit`/`openDiscard` guards while busy or reading, `previewLimits` token guard, AI readiness gating (`canDrain`/`setupReady`) for `read_limits` vs deterministic Skip/Continue/Remove | `apps/desktop-renderer/src/chat/plan-creation-flow.ts` (`previewLimits`, `drainCommands`, `enqueue`, `busy`, `edit`, `readLimits`, `openDiscard`); `apps/desktop-renderer/src/chat/controller.ts` (`readPlanCreationLimits`); `apps/desktop-renderer/src/ui/chat/plan-creation/LimitsStep.tsx` (`LimitsStep`) |

## One-command run

```sh
node verification/models/verify-desktop-chat-plan-creation/scripts/check.ts
```

Useful flags:

```sh
node verification/models/verify-desktop-chat-plan-creation/scripts/check.ts --model creation-lifecycle
node verification/models/verify-desktop-chat-plan-creation/scripts/check.ts --model command-limits
node verification/models/verify-desktop-chat-plan-creation/scripts/check.ts --trace DiscardedCreationNeverResurrectedByStartReplay
node verification/models/verify-desktop-chat-plan-creation/scripts/check.ts --confirm
```

Exit codes: `0` OK, `1` regression or drift, `2` Java/TLC missing, `3` covered code changed since `14305b9d5`.

## Rules checked (plain English)

### Open findings at `14305b9d5`

None. All six prior findings remain fixed, and both new Slice 1 readiness guards hold.

### Fixed findings

All six fixes landed on `main` in `f3f5d9109` (#1445), each after a red test that replays the counterexample: PCR-5's is in `apps/desktop-renderer/tests/chat-controller.test.ts`, the others are in `apps/desktop-renderer/tests/plan-creation-flow.test.ts`. The same commit updated the models: `FinishOpenActivate` carries the `InstallNullInvalidatesOpenActivate` check (the `plan.list` call stays in flight after `receive(null)`), and `BackgroundRefreshReplacesEditor` keeps the stale `read_limits` path reachable once `edit()` is guarded.

| Finding | Rule | What the fix does |
| --- | --- | --- |
| `PCR-1` | `ActivateDialogNeverOpensWithoutDraft` | `openActivate()` re-checks `model?.draft` for workouts after `plan.list` resolves, so a background `receive(null)` or a card without a draft leaves the dialog closed and the flow idle. |
| `PCR-2` | `StaleReadLimitsNeverCorruptsFreshEditor` | `syncLimitsEditor()` bumps `limitsToken` for each new Limits editor, and `readLimits()` drops a response whose token no longer matches. |
| `PCR-3` | `RejectedCommandStopsQueueAndNeverLeaksError` | `drainCommands()` clears the queue when a command comes back rejected, as it already did on a thrown error. |
| `PCR-4` | `DiscardedCreationNeverResurrectedByStartReplay` | `install()` clears `startCommandId`, so a creation that arrives or leaves ends any lost start's replay. |
| `PCR-5` | `SlashPlanRespectsModalAndChangeCheckLocks` | `openPlanCreation()`, which `/plan` reaches directly, refuses while `planCreationFlow.blocksWork()` or `pendingChangeCheck()` is set, so `/plan` stays in the composer and takes no focus. |
| `PCR-6` | `NoStepSwitchOrDiscardDuringActiveReadOrWrite` | `edit()` refuses while `busy()` or `limits.reading`, and `openDiscard()` also refuses while `limits.reading`. `busy()` itself is unchanged, so the Limits field stays usable during a read. |

### Holding regression guards

- The six fixed findings above now hold, and each has a broken variant that still fails.
- `EmptyDraftNeverActivates`: `openActivate()` refuses drafts with zero workouts.
- `DriftedDraftRequiresFreshReview`: `plan_creation.activate` returns `draft-changed` if `outputFingerprint` drifted.
- `PlanCreationStartsWithoutAiSetup`: `openPlanCreation()` and `submit()` gate on `canType()` rather than `canDrain()`, so Plan Creation starts before AI setup completes.
- `StalePreviewNeverOverwritesLimitsSummary`: `previewLimits()` discards responses whose token does not match `previewToken`.
- `ReadLimitsRequiresAiReadiness`: `controller.ts` `readPlanCreationLimits()` checks `canDrain()` and `LimitsStep.tsx` disables `Add` and guards `read()` on `setupReady`, while deterministic `Skip`, `Continue`, `Remove`, and `Change Goal` remain usable without AI.

## Telling a real bug from a modeling error

1. Run `--trace <RuleName>` and read the shortest path with `/statechart`.
2. Replay each step against the real TypeScript code. Never weaken an `INVARIANT` to make TLC pass.

## Updating the verification & advancing the sync commit

Use `/maintain-formal-verification-skill` after changes to covered files: re-read stale anchors, update `.tla`/`.cfg`/`view.ts`/`facts.ts`, commit product changes, run `--confirm`, and advance **Last confirmed sync commit** only after confirming alignment.

## Scope, bounds, and exclusions

- **Bounds checked:** 1 unfinished Plan Creation with up to 1 discard-and-restart cycle, fingerprint versions `1..2`, 2 Limits editor generations (`1..2`), up to 2 queued `set`/`quick-change` commands, and `canDrain \in BOOLEAN` toggling across `OnboardingBecomesReady` and `OnboardingLosesProvider`.
- **Not covered:** Cycling draft periodization math (`creation-draft-builder.ts`), usual-week inference (`usual-week.ts`), and `PlanCreationActivateDialog`'s separate `planLibraryActions.refresh()` connection indicator (`chrome.tsx`).
