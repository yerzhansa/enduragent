---
name: verify-desktop-chat-coach-decisions
description: Formally verifies Desktop Chat Coach Decision lifecycle — requesting, answering, split boot readiness (canDrain / setupReady), non-spinning idle saved choices, stopping, retrying, spend-cap resumption, protocol-fault recovery, history erase, and daemon answer immutability — against live TypeScript code using TLC. Use when modifying chat/controller.ts decision methods (refreshDecision, resumeSavedChoice, continueDecision, start, resume, capLifted, historyErased, retryDecision, answerDecision, skipDecision), CoachDecisionPanel.tsx, coach-agent.ts decision handlers, or the coach-timeline history erase.
---

# Verify Desktop Chat Coach Decisions

Models the implicit state machine governing Coach Decisions across the desktop chat controller, `CoachDecisionPanel`, and daemon `CoachAgent`.

- **Sync commit:** `14305b9d5` (re-synced on 2026-12-09 for ADR-0095 Slice 1 `68b8693a9` and Slice 1 readiness gate fixes `14305b9d5`, adding split `canDrain` / `setupReady` gating, `resumeSavedChoice`, non-spinning idle saved choices, `resume()` relaunch on `setupReady`, and `historyErased()` under both `canDrain = TRUE` and `FALSE`; prior sync `90ac6fb26` on 2026-12-07 after #1460; CD-5 fixed on 2026-12-06 at `15b26e982`; previous sync `6330ca8ee`)
  - Re-synced on 2026-12-06 after ADR-0093. Two covered changes since `57b97da77`, both from `d0bda492d` (#1426): `answerCoachDecision()` now runs under `withConversationTurn` (the same session lock, plus compaction hooks) with `getDecision` awaited inside it, so the `DecisionAnswerNeverMutatesOnceSaved` fact now also checks the lock; and Settings > Delete history added `historyErased()`, modeled as `HistoryErasedRefresh` (finding `CD-5`).
- **Model:**
  - `coach-decision` ([CoachDecisionLifecycle.tla](model/coach-decision/CoachDecisionLifecycle.tla)) — split `canDrain` (`setupReady`) gating across boot/loss of AI provider, non-spinning idle saved choice (`decisionPhase = "idle"`, `busy={!idle}`), `resume()` relaunch on `setupReady`, decision persistence on protocol fault, stopping continuation, Retry vs `decisionActionTask` `finally` race, `capLifted()` resume race, history erase re-reading a saved choice under both `canDrain = TRUE` and `canDrain = FALSE`, UI busy/readiness guards, and daemon answer immutability under the session lock.

## Run

```bash
node verification/models/verify-desktop-chat-coach-decisions/scripts/check.ts
```

Optional flags:

- `--model coach-decision` — run the model explicitly.
- `--trace <RuleName>` — print the shortest TLC counterexample for a rule.
- `--confirm` — re-verify model, witnesses, and broken variants, and update `references/coverage.json`.

## Rules

### Holding (regression guards)

| Model | Rule | What it guarantees |
| --- | --- | --- |
| `coach-decision` | `AnswerBlockedWhileStreamingOrBusy` | `answerDecision()` and `skipDecision()` refuse while streaming or while a decision action task is in flight. |
| `coach-decision` | `HistoryEraseNeverStrandsSavedChoice` | Erasing history while a saved choice is pending never leaves a busy decision card with no Retry or an unresumed idle choice across both `canDrain = TRUE` (`historyErased()` waits, re-reads, and relaunches via `resumeSavedChoice`) and `canDrain = FALSE` (`refreshDecision()` leaves `decisionPhase = "idle"`, and `resume()` relaunches when `setupReady` becomes true). |
| `coach-decision` | `DecisionAnswerNeverMutatesOnceSaved` | Daemon `answerCoachDecision()` rejects conflicting answers once a decision is answered. Since #1426 the store's read and write are separate awaits, so this holds only because `answerCoachDecision()` (via `withConversationTurn`) and `skipCoachDecision()` run under the chat's `withSessionLock`; the fact checks that too. |
| `coach-decision` | `NeverAnswersDecisionWithoutCanDrain` | `answerDecision()`, `continueDecision()`, `resumeSavedChoice()`, and `capLifted()` require `canDrain()`, and `CoachDecisionPanel.tsx` gates options, Continue, number shortcuts, and Retry on `canAnswer = available && canDrain` (`setupReady`). |
| `coach-decision` | `PendingSavedChoiceNeverSpinsIdleWithoutCanDrain` | Loading or refreshing a pending saved choice while `canDrain = FALSE` sets `decisionPhase = "idle"` and renders `busy={!idle}` (no spinner), and `resume()` relaunches it once `setupReady` flips true. |

### Fixed at `15b26e982`

- `CD-5` (`HistoryEraseNeverStrandsSavedChoice`): after a time-scoped erase that keeps a recent decision, `historyErased()` called `refreshDecision()`, which cleared `decisionError` and set `decisionPhase = "recovering"`, and never continued the saved choice, so the card spun with no Retry and Chat stayed locked until restart. `historyErased()` now first waits for any `decisionActionTask` (`await Promise.allSettled([decisionActionTask])`), then re-reads with `refreshDecision()`, and, like `start()` and `retryDecision()`, starts `continueDecision("resumeCoachDecision", loaded, undefined)` when `savedChoicePending(loaded) && decisionActionTask === undefined`. `historyErased()` awaits the re-read only when no decision action is running, so the Coach page already shows the erased decision when Settings > Delete history closes its dialog; with an action running, the wait, re-read and resume run on after the dialog closes, and the resume itself is never awaited (`void`), so neither a running action nor the coach's reply holds that dialog. Red then green in `apps/desktop-renderer/tests/chat-decision-controller.test.ts`: "continues a failed saved choice after Delete history keeps the decision" (it also checks that `historyErased()` returns while the coach is still replying), and "waits for a failed continuation to finish before continuing the saved choice after Delete history" (red without the wait, because `continueDecision()` returns the dying task; it also checks that `historyErased()` returns while that continuation is still settling). "finishes Delete history only after the Coach page shows the erased decision when no choice is running" pins the awaited re-read (red when the re-read runs detached). In the real app (hidden window, real engine and conversation store, Settings > Delete history): "continues a failed saved choice after Delete history keeps the decision" in `apps/desktop/tests/chat-decision-continuation.integration.test.ts`; before the fix it ends with a busy decision card, no Try again, and Send disabled.
- The reader `HistoryErasedRelaunchesSavedChoice` is TRUE when `historyErased()` does not call `refreshDecision()`, or `refreshDecision()` never clears `decisionError`, or, in this order, `historyErased()` awaits `Promise.allSettled([decisionActionTask])` and relaunches the re-read decision via `resumeSavedChoice(await refreshDecision())` (where `resumeSavedChoice` checks `savedChoicePending(loaded) && decisionActionTask === undefined` and calls `continueDecision("resumeCoachDecision", loaded, ...)`, or the equivalent inline check). Under `canDrain = FALSE`, `IdleSavedChoiceDoesNotSpinWithoutCanDrain` and `ResumeRelaunchesPendingSavedChoiceOnSetupReady` additionally guarantee that `refreshDecision()` keeps `decisionPhase = "idle"` without spinning and `resume()` relaunches the saved choice once `setupReady` becomes true. The rule is a regression guard now.

### Open findings at `14305b9d5`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `CD-1` | `coach-decision` | `StoppedDecisionContinuationLeavesNoDanglingTurn` | Stopping a decision continuation returns without `reduce({ type: "discard", requestKey })`, leaving `state.status === "interrupted"` and a dangling empty-user-message `activeTurn`. |
| `CD-2` | `coach-decision` | `RetryDecisionNeverDeadlocksSpinner` | Clicking Retry while the previous `continueDecision` is still in `finally` clears `decisionError` via `refreshDecision()`, skips `continueDecision()` because `decisionActionTask !== undefined`, and leaves `CoachDecisionPanel` in an infinite spinner with no Retry button while locking Chat permanently. |
| `CD-3` | `coach-decision` | `ClientNeverForgetsPersistedDaemonDecision` | A protocol fault after `decision-requested` wipes `decision = null` on the client while the daemon already persisted the unanswered decision in `TranscriptStore`, stalling subsequent queue drains silently. |
| `CD-4` | `coach-decision` | `CapLiftedAlwaysResumesRefusedDecision` | `capLifted()` calls `continueDecision("resumeCoachDecision", ...)` without coordinating with `decisionActionTask`, so if the prior spend-refused continuation is still in `finally`, `continueDecision()` returns the dying task and never resumes the saved choice. |

## Scope & Bounds

- Models one active Coach Decision at a time with two answer options (`optA`, `optB`) in `DESKTOP_CHAT_ID`, plus `canDrain` (`setupReady`) transitions (`OnboardingBecomesReady`, `OnboardingLosesProvider`) and booting onto a persisted pending saved choice without AI (`BootLoadsSavedChoiceWhileNotReady`).
- Excludes custom free-text validation, `skipDecision` transport retries, and conversation-reset abandonment (`decision-abandoned`). Number-key shortcut gating on `canAnswer` is verified by `AnswerDecisionRequiresCanDrain`; Escape-to-skip remains allowed without AI (`canDrain = FALSE`).
- History erase is modeled only for the time-scoped erases that keep a recent decision. An "everything" erase removes the decision, so the client reads `null` and nothing is stranded.
- To visualize user flows or bug traces from this spec, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep the model, code facts, and `references/coverage.json` in sync.
