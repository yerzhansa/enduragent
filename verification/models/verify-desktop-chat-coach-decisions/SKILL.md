---
name: verify-desktop-chat-coach-decisions
description: Formally verifies Desktop Chat Coach Decision lifecycle — requesting, answering, stopping, retrying, spend-cap resumption, protocol-fault recovery, and daemon answer immutability — against live TypeScript code using TLC. Use when modifying chat/controller.ts decision methods, CoachDecisionPanel.tsx, or coach-agent.ts decision handlers.
---

# Verify Desktop Chat Coach Decisions

Models the implicit state machine governing Coach Decisions across the desktop chat controller, `CoachDecisionPanel`, and daemon `CoachAgent`.

- **Sync commit:** `57b97da77`
- **Model:**
  - `coach-decision` ([CoachDecisionLifecycle.tla](model/coach-decision/CoachDecisionLifecycle.tla)) — decision persistence on protocol fault, stopping continuation, Retry vs `decisionActionTask` `finally` race, `capLifted()` resume race, UI busy guards, and daemon answer immutability.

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
| `coach-decision` | `DecisionAnswerNeverMutatesOnceSaved` | Daemon `answerCoachDecision()` rejects conflicting answers once a decision is answered. |

### Open findings at `57b97da77`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `CD-1` | `coach-decision` | `StoppedDecisionContinuationLeavesNoDanglingTurn` | Stopping a decision continuation returns without `reduce({ type: "discard", requestKey })`, leaving `state.status === "interrupted"` and a dangling empty-user-message `activeTurn`. |
| `CD-2` | `coach-decision` | `RetryDecisionNeverDeadlocksSpinner` | Clicking Retry while the previous `continueDecision` is still in `finally` clears `decisionError` via `refreshDecision()`, skips `continueDecision()` because `decisionActionTask !== undefined`, and leaves `CoachDecisionPanel` in an infinite spinner with no Retry button while locking Chat permanently. |
| `CD-3` | `coach-decision` | `ClientNeverForgetsPersistedDaemonDecision` | A protocol fault after `decision-requested` wipes `decision = null` on the client while the daemon already persisted the unanswered decision in `TranscriptStore`, stalling subsequent queue drains silently. |
| `CD-4` | `coach-decision` | `CapLiftedAlwaysResumesRefusedDecision` | `capLifted()` calls `continueDecision("resumeCoachDecision", ...)` without coordinating with `decisionActionTask`, so if the prior spend-refused continuation is still in `finally`, `continueDecision()` returns the dying task and never resumes the saved choice. |

## Scope & Bounds

- Models one active Coach Decision at a time with two answer options (`optA`, `optB`) in `DESKTOP_CHAT_ID`.
- Excludes custom free-text validation, keyboard shortcuts, and conversation-reset abandonment (`decision-abandoned`).
- To visualize user flows or bug traces from this spec, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep the model, code facts, and `references/coverage.json` in sync.
