---
name: verify-desktop-chat-plan-creation
description: Formally verify Desktop Chat Plan Creation lifecycle, start command replay, activate/discard dialogs, /plan locks, command queue draining, and Limits editor concurrency with TLC TLA+ models. Use before or after changing apps/desktop-renderer/src/chat/plan-creation-flow.ts, packages/coach/src/plan-creation-operations.ts, or apps/desktop-renderer/src/chat/controller.ts (openPlanCreation, /plan submit).
---

# Verify Desktop Chat Plan Creation (Formal Verification)

This skill exhaustively model-checks Desktop Chat's Plan Creation flow (`plan-creation-flow.ts`), server start/activate replay semantics (`plan-creation-operations.ts`), `/plan` command lock checks, command queue draining, and the Limits step's async `read_limits`/`preview` concurrency using **TLC (`tla2tools@1.7.4`)**.

Always inspect TLC results and traces with the pstack `/statechart` skill. When an invariant breaks, `/statechart` shows the shortest counterexample in plain athlete-facing words; when a check passes, `/statechart` draws how the system moves between states.

## When to run this skill

Run this skill whenever a change touches any file in the **Coverage & Sync Record** below. Before editing, check `git log 27bbb2a29..HEAD -- <covered-files>` (or run `check.ts`, which exits `3` if any fingerprinted anchor changed since the sync commit).

## Coverage & Sync Record

**Last confirmed sync commit:** `27bbb2a29`

| Model | Scope | Covered Files & Functions |
| --- | --- | --- |
| `model/creation-lifecycle/PlanCreationLifecycle.tla` | `openActivate` vs `receive(null)` ghost modal, `startCommandId` replay after discard (`projectAt` status coercion), `/plan` lock guards, empty-draft activation guard, `outputFingerprint` drift check | `apps/desktop-renderer/src/chat/plan-creation-flow.ts` (`install`, `start`, `confirmDiscard`, `openActivate`, `confirmActivate`); `packages/coach/src/plan-creation-operations.ts` (`projectAt`, `plan_creation.start`, `plan_creation.activate`); `apps/desktop-renderer/src/chat/controller.ts` (`openPlanCreation`, `submit`) |
| `model/command-limits/PlanCreationCommandLimits.tla` | `readLimits` cancellation token across step switches and background card installs that replace the Limits editor, `drainCommands` queue clear on server rejection, `edit`/`openDiscard` guards while busy or reading, `previewLimits` token guard | `apps/desktop-renderer/src/chat/plan-creation-flow.ts` (`previewLimits`, `drainCommands`, `enqueue`, `busy`, `edit`, `readLimits`, `openDiscard`) |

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

Exit codes: `0` OK, `1` regression or drift, `2` Java/TLC missing, `3` covered code changed since `27bbb2a29`.

## Rules checked (plain English)

### Open findings at `27bbb2a29`

None. All six findings are fixed.

### Fixed findings

Each fix landed after a red test that replays the counterexample: PCR-5's is in `apps/desktop-renderer/tests/chat-controller.test.ts`, the others are in `apps/desktop-renderer/tests/plan-creation-flow.test.ts`.

| Finding | Rule | Red test | Fix | What the fix does |
| --- | --- | --- | --- | --- |
| `PCR-1` | `ActivateDialogNeverOpensWithoutDraft` | `79b67806c` | `68181dd60` | `openActivate()` re-checks `model?.draft` for workouts after `plan.list` resolves, so a background `receive(null)` or a card without a draft leaves the dialog closed and the flow idle. |
| `PCR-2` | `StaleReadLimitsNeverCorruptsFreshEditor` | `26ff07758` | `f1b6f1fd7` | `syncLimitsEditor()` bumps `limitsToken` for each new Limits editor, and `readLimits()` drops a response whose token no longer matches. |
| `PCR-3` | `RejectedCommandStopsQueueAndNeverLeaksError` | `2fea034f2` | `e28b1c31d` | `drainCommands()` clears the queue when a command comes back rejected, as it already did on a thrown error. |
| `PCR-4` | `DiscardedCreationNeverResurrectedByStartReplay` | `637220974` | `06fd21b35` | `install()` clears `startCommandId`, so a creation that arrives or leaves ends any lost start's replay. |
| `PCR-5` | `SlashPlanRespectsModalAndChangeCheckLocks` | `a59e1a9b0` | `3ee0acdae` | `openPlanCreation()`, which `/plan` reaches directly, refuses while `planCreationFlow.blocksWork()` or `pendingChangeCheck()` is set, so `/plan` stays in the composer and takes no focus. |
| `PCR-6` | `NoStepSwitchOrDiscardDuringActiveReadOrWrite` | `cd6046f0f` | `f0c34dd41` | `edit()` refuses while `busy()` or `limits.reading`, and `openDiscard()` also refuses while `limits.reading`. `busy()` itself is unchanged, so the Limits field stays usable during a read. |

`16a49fa8e` updated the models with the fixes: `FinishOpenActivate` now carries the `InstallNullInvalidatesOpenActivate` check (the `plan.list` call stays in flight after `receive(null)`), and `BackgroundRefreshReplacesEditor` keeps the stale `read_limits` path reachable once `edit()` is guarded.

### Holding regression guards

- The six fixed findings above now hold, and each has a broken variant that still fails.
- `EmptyDraftNeverActivates`: `openActivate()` refuses drafts with zero workouts.
- `DriftedDraftRequiresFreshReview`: `plan_creation.activate` returns `draft-changed` if `outputFingerprint` drifted.
- `StalePreviewNeverOverwritesLimitsSummary`: `previewLimits()` discards responses whose token does not match `previewToken`.

## Telling a real bug from a modeling error

1. Run `--trace <RuleName>` and read the shortest path with `/statechart`.
2. Replay each step against the real TypeScript code. Never weaken an `INVARIANT` to make TLC pass.

## Updating the verification & advancing the sync commit

Use `/maintain-formal-verification-skill` after changes to covered files: re-read stale anchors, update `.tla`/`.cfg`/`view.ts`/`facts.ts`, commit product changes, run `--confirm`, and advance **Last confirmed sync commit** only after confirming alignment.

## Scope, bounds, and exclusions

- **Bounds checked:** 1 unfinished Plan Creation with up to 1 discard-and-restart cycle, fingerprint versions `1..2`, 2 Limits editor generations (`1..2`), and up to 2 queued `set`/`quick-change` commands.
- **Not covered:** Cycling draft periodization math (`creation-draft-builder.ts`), usual-week inference (`usual-week.ts`), and `PlanCreationActivateDialog`'s separate `planLibraryActions.refresh()` connection indicator (`chrome.tsx`).
