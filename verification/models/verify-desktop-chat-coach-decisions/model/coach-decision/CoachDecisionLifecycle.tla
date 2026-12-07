------------------------- MODULE CoachDecisionLifecycle -------------------------
(*
 * Desktop Chat Coach Decision lifecycle across renderer controller,
 * CoachDecisionPanel UI, and daemon CoachAgent immutability.
 *
 * Mirrors:
 *   apps/desktop-renderer/src/chat/controller.ts
 *     - run() (requestedDecision protocolFault branch)
 *     - continueDecision() (interruptedText branch, decisionActionTask guard, finally)
 *     - retryDecision(), capLifted(), answerDecision(), skipDecision()
 *     - historyErased(): waits for decisionActionTask, refreshDecision(), then
 *       continueDecision("resumeCoachDecision") for a saved choice still pending
 *   packages/coach/src/coach-timeline/delete-history.ts
 *     - deleteConversationHistory(): refuses only while a turn holds the session lock or
 *       messages are queued; "older-than-90-days" / "older-than-1-year" keep a recent decision
 *   apps/desktop-renderer/src/ui/chat/CoachDecisionPanel.tsx
 *     - busy spinner without Retry button when error === null
 *   packages/engine/src/agent/coach-agent.ts
 *     - answerCoachDecision() immutability guard
 *)
EXTENDS Naturals

CONSTANTS
  StopDecisionContinuationDiscardsTurn,       \* Finding CD-1 (FALSE in current code)
  RetryDecisionCoordinatesWithActionTask,     \* Finding CD-2 (FALSE in current code)
  ProtocolFaultKeepsOrRefreshesPersistedDecision, \* Finding CD-3 (FALSE in current code)
  CapLiftedCoordinatesWithActionTask,         \* Finding CD-4 (FALSE in current code)
  HistoryErasedRelaunchesSavedChoice,         \* Holding guard 3, fixed CD-5 (TRUE in current code)
  ClientGuardsAnswerAndSkipWhileBusy,         \* Holding guard 1 (TRUE in current code)
  DaemonRejectsMutatingSavedAnswer            \* Holding guard 2 (TRUE in current code)

VARIABLES
  daemonDecision,          \* "none" | "unanswered" | "answered_pending" | "completed" | "skipped"
  clientDecision,          \* "none" | "unanswered" | "answered_pending" | "completed" | "skipped"
  savedAnswer,             \* "none" | "optA" | "optB"
  decisionPhase,           \* "idle" | "continuing" | "recovering"
  decisionError,           \* "none" | "failure" | "spend_refusal"
  chatStreaming,           \* BOOLEAN: state.status === "streaming"
  actionTaskInFlight,      \* BOOLEAN: decisionActionTask !== undefined (true during RPC + finally)
  didCleanComplete,        \* BOOLEAN: witness for full answer -> complete lifecycle
  didCleanRetryResume,     \* BOOLEAN: witness for clean retryDecision -> resumeCoachDecision
  didCleanCapLiftResume,   \* BOOLEAN: witness for clean capLifted -> resumeCoachDecision
  danglingStoppedTurn,     \* BOOLEAN: CD-1 violated
  deadlockedOnRetry,       \* BOOLEAN: CD-2 violated (phase=recovering, error=none, actionTask dropped)
  forgotPersistedDecision, \* BOOLEAN: CD-3 violated (daemon has unanswered decision, client reset to none)
  capLiftResumeDropped,    \* BOOLEAN: CD-4 violated (capLifted returned dying actionTask without resuming)
  didEraseWithSavedChoice, \* BOOLEAN: witness: history erased while a saved choice is pending
  strandedAfterErase,      \* BOOLEAN: CD-5 violated (historyErased cleared the error without relaunching)
  answeredWhileBusy,       \* BOOLEAN: holding guard 1 violated
  mutatedSavedAnswer       \* BOOLEAN: holding guard 2 violated

vars == <<
  daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
  chatStreaming, actionTaskInFlight, didCleanComplete, didCleanRetryResume,
  didCleanCapLiftResume, danglingStoppedTurn, deadlockedOnRetry,
  forgotPersistedDecision, capLiftResumeDropped,
  didEraseWithSavedChoice, strandedAfterErase,
  answeredWhileBusy, mutatedSavedAnswer
>>

TypeOK ==
  /\ daemonDecision \in {"none", "unanswered", "answered_pending", "completed", "skipped"}
  /\ clientDecision \in {"none", "unanswered", "answered_pending", "completed", "skipped"}
  /\ savedAnswer \in {"none", "optA", "optB"}
  /\ decisionPhase \in {"idle", "continuing", "recovering"}
  /\ decisionError \in {"none", "failure", "spend_refusal"}
  /\ chatStreaming \in BOOLEAN
  /\ actionTaskInFlight \in BOOLEAN
  /\ didCleanComplete \in BOOLEAN
  /\ didCleanRetryResume \in BOOLEAN
  /\ didCleanCapLiftResume \in BOOLEAN
  /\ danglingStoppedTurn \in BOOLEAN
  /\ deadlockedOnRetry \in BOOLEAN
  /\ forgotPersistedDecision \in BOOLEAN
  /\ capLiftResumeDropped \in BOOLEAN
  /\ didEraseWithSavedChoice \in BOOLEAN
  /\ strandedAfterErase \in BOOLEAN
  /\ answeredWhileBusy \in BOOLEAN
  /\ mutatedSavedAnswer \in BOOLEAN

Init ==
  /\ daemonDecision = "none"
  /\ clientDecision = "none"
  /\ savedAnswer = "none"
  /\ decisionPhase = "idle"
  /\ decisionError = "none"
  /\ chatStreaming = FALSE
  /\ actionTaskInFlight = FALSE
  /\ didCleanComplete = FALSE
  /\ didCleanRetryResume = FALSE
  /\ didCleanCapLiftResume = FALSE
  /\ danglingStoppedTurn = FALSE
  /\ deadlockedOnRetry = FALSE
  /\ forgotPersistedDecision = FALSE
  /\ capLiftResumeDropped = FALSE
  /\ didEraseWithSavedChoice = FALSE
  /\ strandedAfterErase = FALSE
  /\ answeredWhileBusy = FALSE
  /\ mutatedSavedAnswer = FALSE

\* Daemon requests a Coach Decision cleanly at end of a turn
CoachRequestsDecisionClean ==
  /\ daemonDecision = "none"
  /\ ~actionTaskInFlight
  /\ daemonDecision' = "unanswered"
  /\ clientDecision' = "unanswered"
  /\ decisionPhase' = "idle"
  /\ decisionError' = "none"
  /\ UNCHANGED <<savedAnswer, chatStreaming, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* CD-3: Daemon persists decision-requested, then protocol fault hits run() before terminal envelope
CoachRequestsDecisionProtocolFault ==
  /\ daemonDecision = "none"
  /\ ~actionTaskInFlight
  /\ daemonDecision' = "unanswered"
  /\ IF ProtocolFaultKeepsOrRefreshesPersistedDecision
       THEN /\ clientDecision' = "unanswered"
            /\ UNCHANGED forgotPersistedDecision
       ELSE /\ clientDecision' = "none"
            /\ forgotPersistedDecision' = TRUE
  /\ decisionPhase' = "idle"
  /\ decisionError' = "none"
  /\ UNCHANGED <<savedAnswer, chatStreaming, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 danglingStoppedTurn, deadlockedOnRetry,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* Athlete answers unanswered decision with optA (continueDecision("answerCoachDecision"))
AnswerDecisionOptA ==
  /\ clientDecision = "unanswered"
  /\ daemonDecision = "unanswered"
  /\ (ClientGuardsAnswerAndSkipWhileBusy => (~chatStreaming /\ ~actionTaskInFlight))
  /\ daemonDecision' = "answered_pending"
  /\ clientDecision' = "answered_pending"
  /\ savedAnswer' = "optA"
  /\ decisionPhase' = "continuing"
  /\ decisionError' = "none"
  /\ chatStreaming' = TRUE
  /\ actionTaskInFlight' = TRUE
  /\ answeredWhileBusy' = (answeredWhileBusy \/ chatStreaming \/ actionTaskInFlight)
  /\ UNCHANGED <<didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* Concurrent UI attempt to answer while a chat turn is streaming (tests holding guard 1)
StartBackgroundChatStream ==
  /\ clientDecision = "unanswered"
  /\ ~chatStreaming
  /\ ~actionTaskInFlight
  /\ chatStreaming' = TRUE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
                 actionTaskInFlight, didCleanComplete, didCleanRetryResume,
                 didCleanCapLiftResume, danglingStoppedTurn, deadlockedOnRetry,
                 forgotPersistedDecision, capLiftResumeDropped,
                 answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

EndBackgroundChatStream ==
  /\ clientDecision = "unanswered"
  /\ chatStreaming
  /\ ~actionTaskInFlight
  /\ chatStreaming' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
                 actionTaskInFlight, didCleanComplete, didCleanRetryResume,
                 didCleanCapLiftResume, danglingStoppedTurn, deadlockedOnRetry,
                 forgotPersistedDecision, capLiftResumeDropped,
                 answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* Attempt to re-answer an already answered decision with a different option optB (holding guard 2)
AttemptMutateSavedAnswer ==
  /\ daemonDecision = "answered_pending"
  /\ savedAnswer = "optA"
  /\ ~DaemonRejectsMutatingSavedAnswer
  /\ savedAnswer' = "optB"
  /\ mutatedSavedAnswer' = TRUE
  /\ UNCHANGED <<daemonDecision, clientDecision, decisionPhase, decisionError,
                 chatStreaming, actionTaskInFlight, didCleanComplete, didCleanRetryResume,
                 didCleanCapLiftResume, danglingStoppedTurn, deadlockedOnRetry,
                 forgotPersistedDecision, capLiftResumeDropped, answeredWhileBusy,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* Continuation completes cleanly and enters finally
ContinuationCompletesEnterFinally ==
  /\ actionTaskInFlight
  /\ chatStreaming
  /\ daemonDecision = "answered_pending"
  /\ daemonDecision' = "completed"
  /\ clientDecision' = "completed"
  /\ decisionPhase' = "idle"
  /\ decisionError' = "none"
  /\ chatStreaming' = FALSE
  /\ didCleanComplete' = TRUE
  /\ UNCHANGED <<savedAnswer, actionTaskInFlight, didCleanRetryResume, didCleanCapLiftResume,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* CD-1: Athlete stops continuation mid-stream (interruptedText !== undefined); enters finally
StopDecisionContinuationEnterFinally ==
  /\ actionTaskInFlight
  /\ chatStreaming
  /\ daemonDecision = "answered_pending"
  /\ decisionPhase' = "recovering"
  /\ decisionError' = "failure"
  /\ chatStreaming' = FALSE
  /\ danglingStoppedTurn' =
       (danglingStoppedTurn \/ ~StopDecisionContinuationDiscardsTurn)
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* Continuation fails with transport/network error (enters finally with decisionError = "failure")
ContinuationFailsEnterFinally ==
  /\ actionTaskInFlight
  /\ chatStreaming
  /\ daemonDecision = "answered_pending"
  /\ decisionPhase' = "recovering"
  /\ decisionError' = "failure"
  /\ chatStreaming' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* Continuation refused by spend cap (enters finally with decisionError = "spend_refusal")
ContinuationRefusedSpendCapEnterFinally ==
  /\ actionTaskInFlight
  /\ chatStreaming
  /\ daemonDecision = "answered_pending"
  /\ decisionPhase' = "recovering"
  /\ decisionError' = "spend_refusal"
  /\ chatStreaming' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* finally { await refreshTrainingContext() } finishes and clears decisionActionTask = undefined
ActionTaskFinallyFinishes ==
  /\ actionTaskInFlight
  /\ ~chatStreaming
  /\ actionTaskInFlight' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
                 chatStreaming, didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* CD-2: Athlete clicks Retry Decision when decisionError = "failure"
\* If actionTaskInFlight is still TRUE (in finally), refreshDecision() clears decisionError = "none"
\* and sets decisionPhase = "recovering", then line 2003 skips continueDecision() -> infinite spinner!
RetryDecisionClicked ==
  /\ clientDecision = "answered_pending"
  /\ decisionError = "failure"
  /\ ~chatStreaming
  /\ (RetryDecisionCoordinatesWithActionTask => ~actionTaskInFlight)
  /\ IF actionTaskInFlight
       THEN /\ decisionPhase' = "recovering"
            /\ decisionError' = "none"
            /\ deadlockedOnRetry' = TRUE
            /\ UNCHANGED <<chatStreaming, actionTaskInFlight, didCleanRetryResume>>
       ELSE /\ decisionPhase' = "recovering"
            /\ decisionError' = "none"
            /\ chatStreaming' = TRUE
            /\ actionTaskInFlight' = TRUE
            /\ didCleanRetryResume' = TRUE
            /\ UNCHANGED deadlockedOnRetry
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer,
                 didCleanComplete, didCleanCapLiftResume, danglingStoppedTurn,
                 forgotPersistedDecision, capLiftResumeDropped,
                 answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* CD-4: Spend cap is lifted while decisionError = "spend_refusal"
\* If actionTaskInFlight is still TRUE (in finally), capLifted() clears decisionError = "none"
\* and calls continueDecision() which returns the old dying task without starting a fresh resume!
CapLiftedTriggered ==
  /\ clientDecision = "answered_pending"
  /\ decisionError = "spend_refusal"
  /\ ~chatStreaming
  /\ (CapLiftedCoordinatesWithActionTask => ~actionTaskInFlight)
  /\ IF actionTaskInFlight
       THEN /\ decisionPhase' = "recovering"
            /\ decisionError' = "none"
            /\ capLiftResumeDropped' = TRUE
            /\ UNCHANGED <<chatStreaming, actionTaskInFlight, didCleanCapLiftResume>>
       ELSE /\ decisionPhase' = "recovering"
            /\ decisionError' = "none"
            /\ chatStreaming' = TRUE
            /\ actionTaskInFlight' = TRUE
            /\ didCleanCapLiftResume' = TRUE
            /\ UNCHANGED capLiftResumeDropped
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer,
                 didCleanComplete, didCleanRetryResume, danglingStoppedTurn,
                 deadlockedOnRetry, forgotPersistedDecision,
                 answeredWhileBusy, mutatedSavedAnswer,
                 didEraseWithSavedChoice, strandedAfterErase>>

\* The athlete erases conversation history in Settings while a saved choice is pending.
\* The daemon allows it (no turn holds the session lock, nothing queued) and a time-scoped erase
\* keeps the recent decision. historyErased() calls refreshDecision(), which sets
\* decisionPhase = "recovering" and decisionError = null.
\*   HistoryErasedRelaunchesSavedChoice = TRUE (fixed CD-5): historyErased() first awaits any
\*     decisionActionTask (so the re-read happens once ~actionTaskInFlight), then relaunches the
\*     saved choice with continueDecision("resumeCoachDecision").
\*   FALSE (CD-5 before the fix): it never calls continueDecision(); with the error gone
\*     CoachDecisionPanel shows a busy card with no Retry, and Chat stays locked.
HistoryErasedRefresh ==
  /\ clientDecision = "answered_pending"
  /\ daemonDecision = "answered_pending"
  /\ ~chatStreaming
  /\ (HistoryErasedRelaunchesSavedChoice => ~actionTaskInFlight)
  /\ didEraseWithSavedChoice' = TRUE
  /\ decisionPhase' = "recovering"
  /\ decisionError' = "none"
  /\ IF HistoryErasedRelaunchesSavedChoice
       THEN /\ chatStreaming' = TRUE
            /\ actionTaskInFlight' = TRUE
            /\ UNCHANGED strandedAfterErase
       ELSE /\ strandedAfterErase' = TRUE
            /\ UNCHANGED <<chatStreaming, actionTaskInFlight>>
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer>>

Next ==
  \/ CoachRequestsDecisionClean
  \/ CoachRequestsDecisionProtocolFault
  \/ AnswerDecisionOptA
  \/ StartBackgroundChatStream
  \/ EndBackgroundChatStream
  \/ AttemptMutateSavedAnswer
  \/ ContinuationCompletesEnterFinally
  \/ StopDecisionContinuationEnterFinally
  \/ ContinuationFailsEnterFinally
  \/ ContinuationRefusedSpendCapEnterFinally
  \/ ActionTaskFinallyFinishes
  \/ RetryDecisionClicked
  \/ CapLiftedTriggered
  \/ HistoryErasedRefresh

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
AnswerBlockedWhileStreamingOrBusy == ~answeredWhileBusy
DecisionAnswerNeverMutatesOnceSaved == ~mutatedSavedAnswer
HistoryEraseNeverStrandsSavedChoice == ~strandedAfterErase

\* --- Finding invariants ---
StoppedDecisionContinuationLeavesNoDanglingTurn == ~danglingStoppedTurn
RetryDecisionNeverDeadlocksSpinner == ~deadlockedOnRetry
ClientNeverForgetsPersistedDaemonDecision == ~forgotPersistedDecision
CapLiftedAlwaysResumesRefusedDecision == ~capLiftResumeDropped

\* --- Witness invariants ---
WitnessCleanComplete == ~didCleanComplete
WitnessCleanRetryResume == ~didCleanRetryResume
WitnessCleanCapLiftResume == ~didCleanCapLiftResume
WitnessEraseWithSavedChoice == ~didEraseWithSavedChoice
WitnessUnansweredDecision == ~(clientDecision = "unanswered" /\ daemonDecision = "unanswered")
=============================================================================
