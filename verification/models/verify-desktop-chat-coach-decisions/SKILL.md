---
name: verify-desktop-chat-coach-decisions
description: Formally verifies Desktop Chat Coach Decision lifecycle — requesting, answering, stopping, retrying, spend-cap resumption, protocol-fault recovery, and daemon answer immutability — against live TypeScript code using TLC. Use when modifying chat/controller.ts decision methods or historyErased(), CoachDecisionPanel.tsx, coach-agent.ts decision handlers, or the coach-timeline history erase.
---

# Verify Desktop Chat Coach Decisions

Models the implicit state machine governing Coach Decisions across the desktop chat controller, `CoachDecisionPanel`, and daemon `CoachAgent`.

- **Sync commit:** `90ac6fb26` (CD-5 fixed on 2026-12-06 and re-synced at `15b26e982` after `historyErased()` stopped waiting on a running decision action; re-synced on 2026-12-07 after #1460 changed `deleteConversationHistory()`, which still refuses only while a turn runs or messages are queued and only moves its cut earlier; previous sync `6330ca8ee`)
  - Re-synced on 2026-12-06 after ADR-0093. Two covered changes since `57b97da77`, both from `d0bda492d` (#1426): `answerCoachDecision()` now runs under `withConversationTurn` (the same session lock, plus compaction hooks) with `getDecision` awaited inside it, so the `DecisionAnswerNeverMutatesOnceSaved` fact now also checks the lock; and Settings > Delete history added `historyErased()`, modeled as `HistoryErasedRefresh` (finding `CD-5`).
- **Model:**
  - `coach-decision` ([CoachDecisionLifecycle.tla](model/coach-decision/CoachDecisionLifecycle.tla)) — decision persistence on protocol fault, stopping continuation, Retry vs `decisionActionTask` `finally` race, `capLifted()` resume race, history erase re-reading a saved choice, UI busy guards, and daemon answer immutability under the session lock.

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
| `coach-decision` | `HistoryEraseNeverStrandsSavedChoice` | Erasing history while a saved choice is pending never leaves a busy decision card with no Retry: `historyErased()` waits for any decision action, re-reads the decision, and continues the saved choice. |
| `coach-decision` | `DecisionAnswerNeverMutatesOnceSaved` | Daemon `answerCoachDecision()` rejects conflicting answers once a decision is answered. Since #1426 the store's read and write are separate awaits, so this holds only because `answerCoachDecision()` (via `withConversationTurn`) and `skipCoachDecision()` run under the chat's `withSessionLock`; the fact checks that too. |

### Fixed at `15b26e982`

- `CD-5` (`HistoryEraseNeverStrandsSavedChoice`): after a time-scoped erase that keeps a recent decision, `historyErased()` called `refreshDecision()`, which cleared `decisionError` and set `decisionPhase = "recovering"`, and never continued the saved choice, so the card spun with no Retry and Chat stayed locked until restart. `historyErased()` now first waits for any `decisionActionTask` (`await Promise.allSettled([decisionActionTask])`), then re-reads with `refreshDecision()`, and, like `start()` and `retryDecision()`, starts `continueDecision("resumeCoachDecision", loaded, undefined)` when `savedChoicePending(loaded) && decisionActionTask === undefined`. `historyErased()` awaits the re-read only when no decision action is running, so the Coach page already shows the erased decision when Settings > Delete history closes its dialog; with an action running, the wait, re-read and resume run on after the dialog closes, and the resume itself is never awaited (`void`), so neither a running action nor the coach's reply holds that dialog. Red then green in `apps/desktop-renderer/tests/chat-decision-controller.test.ts`: "continues a failed saved choice after Delete history keeps the decision" (it also checks that `historyErased()` returns while the coach is still replying), and "waits for a failed continuation to finish before continuing the saved choice after Delete history" (red without the wait, because `continueDecision()` returns the dying task; it also checks that `historyErased()` returns while that continuation is still settling). "finishes Delete history only after the Coach page shows the erased decision when no choice is running" pins the awaited re-read (red when the re-read runs detached). In the real app (hidden window, real engine and conversation store, Settings > Delete history): "continues a failed saved choice after Delete history keeps the decision" in `apps/desktop/tests/chat-decision-continuation.integration.test.ts`; before the fix it ends with a busy decision card, no Try again, and Send disabled.
- The reader `HistoryErasedRelaunchesSavedChoice` is TRUE when `historyErased()` does not call `refreshDecision()`, or `refreshDecision()` never clears `decisionError`, or, in this order, `historyErased()` awaits `Promise.allSettled([decisionActionTask])`, assigns `const loaded = await refreshDecision()`, and runs `if (savedChoicePending(loaded) && decisionActionTask === undefined) continueDecision("resumeCoachDecision", loaded, ...)` (with `void`, `await`, or neither). The rule is a regression guard now.

### Open findings at `90ac6fb26`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `CD-1` | `coach-decision` | `StoppedDecisionContinuationLeavesNoDanglingTurn` | Stopping a decision continuation returns without `reduce({ type: "discard", requestKey })`, leaving `state.status === "interrupted"` and a dangling empty-user-message `activeTurn`. |
| `CD-2` | `coach-decision` | `RetryDecisionNeverDeadlocksSpinner` | Clicking Retry while the previous `continueDecision` is still in `finally` clears `decisionError` via `refreshDecision()`, skips `continueDecision()` because `decisionActionTask !== undefined`, and leaves `CoachDecisionPanel` in an infinite spinner with no Retry button while locking Chat permanently. |
| `CD-3` | `coach-decision` | `ClientNeverForgetsPersistedDaemonDecision` | A protocol fault after `decision-requested` wipes `decision = null` on the client while the daemon already persisted the unanswered decision in `TranscriptStore`, stalling subsequent queue drains silently. |
| `CD-4` | `coach-decision` | `CapLiftedAlwaysResumesRefusedDecision` | `capLifted()` calls `continueDecision("resumeCoachDecision", ...)` without coordinating with `decisionActionTask`, so if the prior spend-refused continuation is still in `finally`, `continueDecision()` returns the dying task and never resumes the saved choice. |

## Scope & Bounds

- Models one active Coach Decision at a time with two answer options (`optA`, `optB`) in `DESKTOP_CHAT_ID`.
- Excludes custom free-text validation, keyboard shortcuts, and conversation-reset abandonment (`decision-abandoned`).
- History erase is modeled only for the time-scoped erases that keep a recent decision. An "everything" erase removes the decision, so the client reads `null` and nothing is stranded.
- To visualize user flows or bug traces from this spec, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep the model, code facts, and `references/coverage.json` in sync.
