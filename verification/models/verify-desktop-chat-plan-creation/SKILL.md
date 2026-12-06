---
name: verify-desktop-chat-plan-creation
description: Formally verify Desktop Chat Plan Creation lifecycle, start command replay, activate/discard dialogs, /plan locks, command queue draining, and Limits editor concurrency with TLC TLA+ models. Use before or after changing apps/desktop-renderer/src/chat/plan-creation-flow.ts, packages/coach/src/plan-creation-operations.ts, or apps/desktop-renderer/src/chat/controller.ts (openPlanCreation, /plan submit).
---

# Verify Desktop Chat Plan Creation (Formal Verification)

This skill exhaustively model-checks Desktop Chat's Plan Creation flow (`plan-creation-flow.ts`), server start/activate replay semantics (`plan-creation-operations.ts`), `/plan` command lock checks, command queue draining, and the Limits step's async `read_limits`/`preview` concurrency using **TLC (`tla2tools@1.7.4`)**.

Always inspect TLC results and traces with the pstack `/statechart` skill. When an invariant breaks, `/statechart` shows the shortest counterexample in plain athlete-facing words; when a check passes, `/statechart` draws how the system moves between states.

## When to run this skill

Run this skill whenever a change touches any file in the **Coverage & Sync Record** below. Before editing, check `git log ab3c2f955..HEAD -- <covered-files>` (or run `check.ts`, which exits `3` if any fingerprinted anchor changed since the sync commit).

## Coverage & Sync Record

**Last confirmed sync commit:** `ab3c2f955`

| Model | Scope | Covered Files & Functions |
| --- | --- | --- |
| `model/creation-lifecycle/PlanCreationLifecycle.tla` | `openActivate` vs `receive(null)` ghost modal, `startCommandId` replay after discard (`projectAt` status coercion), `/plan` lock guards, empty-draft activation guard, `outputFingerprint` drift check | `apps/desktop-renderer/src/chat/plan-creation-flow.ts` (`install`, `start`, `confirmDiscard`, `openActivate`, `confirmActivate`); `packages/coach/src/plan-creation-operations.ts` (`projectAt`, `plan_creation.start`, `plan_creation.activate`); `apps/desktop-renderer/src/chat/controller.ts` (`openPlanCreation`, `submit`) |
| `model/command-limits/PlanCreationCommandLimits.tla` | `readLimits` cancellation token across step switches, `drainCommands` queue clear on server rejection, `edit`/`openDiscard` guards while busy or reading, `previewLimits` token guard | `apps/desktop-renderer/src/chat/plan-creation-flow.ts` (`previewLimits`, `drainCommands`, `enqueue`, `busy`, `edit`, `readLimits`, `openDiscard`) |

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

Exit codes: `0` OK, `1` regression or drift, `2` Java/TLC missing, `3` covered code changed since `ab3c2f955`.

## Rules checked (plain English)

### Open findings at `ab3c2f955`

| Finding | Rule | Plain-English Property | Harm |
| --- | --- | --- | --- |
| `PCR-1` | `ActivateDialogNeverOpensWithoutDraft` | The Activate confirmation dialog never opens after Plan Creation has been cleared or lost its valid draft. | A background `receive(null)` while `openActivate()` awaits `plan.list` leaves `confirmation = "activate"` with `model === null`, blocking chat (`blocksWork() = true`) with a ghost dialog whose Confirm button no-ops. |
| `PCR-2` | `StaleReadLimitsNeverCorruptsFreshEditor` | A stale `plan_creation.read_limits` response from an earlier Limits editor never mutates a freshly opened Limits editor. | Leaving and re-entering Limits while `read_limits` is in flight injects old rules/errors because `readLimits()` lacks a cancellation token. |
| `PCR-3` | `RejectedCommandStopsQueueAndNeverLeaksError` | A rejected queued Plan Creation command clears remaining queued commands instead of continuing and leaking a stale error banner. | Queued commands keep executing on top of a rejected state and leave the first rejection's error banner displayed even after succeeding. |
| `PCR-4` | `DiscardedCreationNeverResurrectedByStartReplay` | Starting Plan Creation after discarding an earlier one creates a fresh creation instead of resurrecting the discarded one. | After a transport drop during `start()`, `startCommandId` survives `receive()` + `confirmDiscard()`, and server `projectAt()` coerces `status: "discarded"` to `"in-progress"`, returning a zombie card whose edits all fail with `no-unfinished-creation`. A fix counts only when `install()` clears `startCommandId`, or `plan_creation.start` checks a replayed creation for a finished status; clearing it in `confirmDiscard()` alone leaves the transport-drop path open. |
| `PCR-5` | `SlashPlanRespectsModalAndChangeCheckLocks` | Submitting `/plan` is refused while a discard/activate modal or Plan Change Answer Check is active. | `/plan` bypasses `planCreationFlow.blocksWork()` and `pendingChangeCheck()`, stealing focus behind open dialogs or colliding with a docked Answer Check. A fix counts only when `openPlanCreation()` checks both guards, since `/plan` reaches it directly. |
| `PCR-6` | `NoStepSwitchOrDiscardDuringActiveReadOrWrite` | Switching steps or opening Discard is blocked while `read_limits` or queued writes are in flight. | `edit()` omits `busy()` and `limits.reading`, and `openDiscard()` omits `limits.reading`. |

### Holding regression guards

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
