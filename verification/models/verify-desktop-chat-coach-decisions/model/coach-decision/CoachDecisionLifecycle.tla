------------------------- MODULE CoachDecisionLifecycle -------------------------
(*
 * Desktop Chat Coach Decision lifecycle across renderer controller,
 * CoachDecisionPanel UI, split boot readiness (canDrain / setupReady),
 * and daemon CoachAgent immutability.
 *
 * Mirrors:
 *   apps/desktop-renderer/src/chat/controller.ts
 *     - run() (requestedDecision protocolFault branch)
 *     - refreshDecision() (savedChoicePending(decision) && canDrain() ? "recovering" : "idle")
 *     - resumeSavedChoice(), continueDecision() (!canDrain(), interruptedText branch, finally)
 *     - start(), resume(), retryDecision(), capLifted(), answerDecision(), skipDecision()
 *     - historyErased(): waits for decisionActionTask, refreshDecision(), then
 *       resumeSavedChoice(loaded) (relaunching immediately when canDrain, or staying idle
 *       without spinning until resume() runs on setupReady)
 *   packages/coach/src/coach-timeline/delete-history.ts
 *     - deleteConversationHistory(): refuses only while a turn holds the session lock or
 *       messages are queued; "older-than-90-days" / "older-than-1-year" keep a recent decision
 *   apps/desktop-renderer/src/ui/chat/CoachDecisionPanel.tsx
 *     - canAnswer = available && canDrain gating options, Continue, shortcuts, Retry
 *     - RecordedAnswer busy={!idle} when phase === "idle"
 *   packages/engine/src/agent/coach-agent.ts
 *     - answerCoachDecision() immutability guard
 *)
EXTENDS Naturals

CONSTANTS
  StopDecisionContinuationDiscardsTurn,          \* Finding CD-1 (FALSE in current code)
  RetryDecisionCoordinatesWithActionTask,        \* Finding CD-2 (FALSE in current code)
  ProtocolFaultKeepsOrRefreshesPersistedDecision,\* Finding CD-3 (FALSE in current code)
  CapLiftedCoordinatesWithActionTask,            \* Finding CD-4 (FALSE in current code)
  HistoryErasedRelaunchesSavedChoice,            \* Holding guard, fixed CD-5 (TRUE in current code)
  ClientGuardsAnswerAndSkipWhileBusy,            \* Holding guard (TRUE in current code)
  DaemonRejectsMutatingSavedAnswer,              \* Holding guard (TRUE in current code)
  AnswerDecisionRequiresCanDrain,                \* Holding guard (TRUE in current code)
  IdleSavedChoiceDoesNotSpinWithoutCanDrain,     \* Holding guard (TRUE in current code)
  ResumeRelaunchesPendingSavedChoiceOnSetupReady \* Holding guard (TRUE in current code)

VARIABLES
  daemonDecision,                  \* "none" | "unanswered" | "answered_pending" | "completed" | "skipped"
  clientDecision,                  \* "none" | "unanswered" | "answered_pending" | "completed" | "skipped"
  savedAnswer,                     \* "none" | "optA" | "optB"
  decisionPhase,                   \* "idle" | "continuing" | "recovering"
  decisionError,                   \* "none" | "failure" | "spend_refusal"
  canDrain,                        \* BOOLEAN: setupReady(state)
  chatStreaming,                   \* BOOLEAN: state.status === "streaming"
  actionTaskInFlight,              \* BOOLEAN: decisionActionTask !== undefined (true during RPC + finally)
  didCleanComplete,                \* BOOLEAN: witness for full answer -> complete lifecycle
  didCleanRetryResume,             \* BOOLEAN: witness for clean retryDecision -> resumeCoachDecision
  didCleanCapLiftResume,           \* BOOLEAN: witness for clean capLifted -> resumeCoachDecision
  didBootIdleSavedChoice,          \* BOOLEAN: witness: boot loaded idle pending choice while ~canDrain
  didResumeIdleSavedChoiceOnReady, \* BOOLEAN: witness: resume() relaunched idle saved choice when canDrain became TRUE
  danglingStoppedTurn,             \* BOOLEAN: CD-1 violated
  deadlockedOnRetry,               \* BOOLEAN: CD-2 violated (phase=recovering, error=none, actionTask dropped)
  forgotPersistedDecision,         \* BOOLEAN: CD-3 violated (daemon has unanswered decision, client reset to none)
  capLiftResumeDropped,            \* BOOLEAN: CD-4 violated (capLifted returned dying actionTask without resuming)
  didEraseWithSavedChoice,         \* BOOLEAN: witness: history erased while a saved choice is pending
  strandedAfterErase,              \* BOOLEAN: CD-5 / erase stranding violated
  answeredWhileBusy,               \* BOOLEAN: holding guard violated
  mutatedSavedAnswer,              \* BOOLEAN: holding guard violated
  answeredWithoutCanDrain,         \* BOOLEAN: holding guard violated
  spunIdleWithoutCanDrain,         \* BOOLEAN: holding guard violated
  strandedIdleOnReady              \* BOOLEAN: holding guard violated

vars == <<
  daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
  canDrain, chatStreaming, actionTaskInFlight,
  didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
  didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
  danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
  capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
  answeredWhileBusy, mutatedSavedAnswer,
  answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady
>>

TypeOK ==
  /\ daemonDecision \in {"none", "unanswered", "answered_pending", "completed", "skipped"}
  /\ clientDecision \in {"none", "unanswered", "answered_pending", "completed", "skipped"}
  /\ savedAnswer \in {"none", "optA", "optB"}
  /\ decisionPhase \in {"idle", "continuing", "recovering"}
  /\ decisionError \in {"none", "failure", "spend_refusal"}
  /\ canDrain \in BOOLEAN
  /\ chatStreaming \in BOOLEAN
  /\ actionTaskInFlight \in BOOLEAN
  /\ didCleanComplete \in BOOLEAN
  /\ didCleanRetryResume \in BOOLEAN
  /\ didCleanCapLiftResume \in BOOLEAN
  /\ didBootIdleSavedChoice \in BOOLEAN
  /\ didResumeIdleSavedChoiceOnReady \in BOOLEAN
  /\ danglingStoppedTurn \in BOOLEAN
  /\ deadlockedOnRetry \in BOOLEAN
  /\ forgotPersistedDecision \in BOOLEAN
  /\ capLiftResumeDropped \in BOOLEAN
  /\ didEraseWithSavedChoice \in BOOLEAN
  /\ strandedAfterErase \in BOOLEAN
  /\ answeredWhileBusy \in BOOLEAN
  /\ mutatedSavedAnswer \in BOOLEAN
  /\ answeredWithoutCanDrain \in BOOLEAN
  /\ spunIdleWithoutCanDrain \in BOOLEAN
  /\ strandedIdleOnReady \in BOOLEAN

Init ==
  /\ daemonDecision = "none"
  /\ clientDecision = "none"
  /\ savedAnswer = "none"
  /\ decisionPhase = "idle"
  /\ decisionError = "none"
  /\ canDrain = FALSE
  /\ chatStreaming = FALSE
  /\ actionTaskInFlight = FALSE
  /\ didCleanComplete = FALSE
  /\ didCleanRetryResume = FALSE
  /\ didCleanCapLiftResume = FALSE
  /\ didBootIdleSavedChoice = FALSE
  /\ didResumeIdleSavedChoiceOnReady = FALSE
  /\ danglingStoppedTurn = FALSE
  /\ deadlockedOnRetry = FALSE
  /\ forgotPersistedDecision = FALSE
  /\ capLiftResumeDropped = FALSE
  /\ didEraseWithSavedChoice = FALSE
  /\ strandedAfterErase = FALSE
  /\ answeredWhileBusy = FALSE
  /\ mutatedSavedAnswer = FALSE
  /\ answeredWithoutCanDrain = FALSE
  /\ spunIdleWithoutCanDrain = FALSE
  /\ strandedIdleOnReady = FALSE

\* --- Split readiness transitions & boot recovery without AI ---

\* setupReady(state) flips FALSE -> TRUE; boot.ts calls chatController.resume().
\* resume() runs resumeSavedChoice(decisionError === null ? decision : null).
OnboardingBecomesReady ==
  /\ ~canDrain
  /\ canDrain' = TRUE
  /\ IF clientDecision = "answered_pending"
          /\ decisionPhase = "idle"
          /\ decisionError = "none"
          /\ ~actionTaskInFlight
          /\ ~chatStreaming
       THEN IF ResumeRelaunchesPendingSavedChoiceOnSetupReady
              THEN /\ decisionPhase' = "recovering"
                   /\ chatStreaming' = TRUE
                   /\ actionTaskInFlight' = TRUE
                   /\ didResumeIdleSavedChoiceOnReady' = TRUE
                   /\ UNCHANGED <<strandedAfterErase, strandedIdleOnReady>>
              ELSE /\ strandedIdleOnReady' = TRUE
                   /\ strandedAfterErase' = (strandedAfterErase \/ didEraseWithSavedChoice)
                   /\ UNCHANGED <<decisionPhase, chatStreaming, actionTaskInFlight,
                                  didResumeIdleSavedChoiceOnReady>>
       ELSE UNCHANGED <<decisionPhase, chatStreaming, actionTaskInFlight,
                        didResumeIdleSavedChoiceOnReady, strandedAfterErase, strandedIdleOnReady>>
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, decisionError,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, danglingStoppedTurn, deadlockedOnRetry,
                 forgotPersistedDecision, capLiftResumeDropped, didEraseWithSavedChoice,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain>>

\* Provider removed or credential needs repair; setupReady(state) flips TRUE -> FALSE.
OnboardingLosesProvider ==
  /\ canDrain
  /\ canDrain' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
                 chatStreaming, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* Boot start() -> refreshDecision() loads a persisted pending saved choice while canDrain = FALSE.
\* With IdleSavedChoiceDoesNotSpinWithoutCanDrain = TRUE, decisionPhase stays "idle" (busy = FALSE)
\* and resumeSavedChoice() waits for OnboardingBecomesReady.
BootLoadsSavedChoiceWhileNotReady ==
  /\ daemonDecision = "none"
  /\ clientDecision = "none"
  /\ ~actionTaskInFlight
  /\ ~chatStreaming
  /\ ~canDrain
  /\ daemonDecision' = "answered_pending"
  /\ clientDecision' = "answered_pending"
  /\ savedAnswer' = "optA"
  /\ decisionError' = "none"
  /\ IF IdleSavedChoiceDoesNotSpinWithoutCanDrain
       THEN /\ decisionPhase' = "idle"
            /\ didBootIdleSavedChoice' = TRUE
            /\ UNCHANGED spunIdleWithoutCanDrain
       ELSE /\ decisionPhase' = "recovering"
            /\ spunIdleWithoutCanDrain' = TRUE
            /\ UNCHANGED didBootIdleSavedChoice
  /\ UNCHANGED <<canDrain, chatStreaming, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didResumeIdleSavedChoiceOnReady, danglingStoppedTurn, deadlockedOnRetry,
                 forgotPersistedDecision, capLiftResumeDropped, didEraseWithSavedChoice,
                 strandedAfterErase, answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, strandedIdleOnReady>>

\* Daemon requests a Coach Decision cleanly at end of a turn
CoachRequestsDecisionClean ==
  /\ daemonDecision = "none"
  /\ ~actionTaskInFlight
  /\ canDrain
  /\ daemonDecision' = "unanswered"
  /\ clientDecision' = "unanswered"
  /\ decisionPhase' = "idle"
  /\ decisionError' = "none"
  /\ UNCHANGED <<savedAnswer, canDrain, chatStreaming, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* CD-3: Daemon persists decision-requested, then protocol fault hits run() before terminal envelope
CoachRequestsDecisionProtocolFault ==
  /\ daemonDecision = "none"
  /\ ~actionTaskInFlight
  /\ canDrain
  /\ daemonDecision' = "unanswered"
  /\ IF ProtocolFaultKeepsOrRefreshesPersistedDecision
       THEN /\ clientDecision' = "unanswered"
            /\ UNCHANGED forgotPersistedDecision
       ELSE /\ clientDecision' = "none"
            /\ forgotPersistedDecision' = TRUE
  /\ decisionPhase' = "idle"
  /\ decisionError' = "none"
  /\ UNCHANGED <<savedAnswer, canDrain, chatStreaming, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* Athlete answers unanswered decision with optA (continueDecision("answerCoachDecision"))
AnswerDecisionOptA ==
  /\ clientDecision = "unanswered"
  /\ daemonDecision = "unanswered"
  /\ (ClientGuardsAnswerAndSkipWhileBusy => (~chatStreaming /\ ~actionTaskInFlight))
  /\ (AnswerDecisionRequiresCanDrain => canDrain)
  /\ daemonDecision' = "answered_pending"
  /\ clientDecision' = "answered_pending"
  /\ savedAnswer' = "optA"
  /\ decisionPhase' = "continuing"
  /\ decisionError' = "none"
  /\ chatStreaming' = TRUE
  /\ actionTaskInFlight' = TRUE
  /\ answeredWhileBusy' = (answeredWhileBusy \/ chatStreaming \/ actionTaskInFlight)
  /\ answeredWithoutCanDrain' = (answeredWithoutCanDrain \/ ~canDrain)
  /\ UNCHANGED <<canDrain, didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 mutatedSavedAnswer, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* Concurrent UI attempt to answer while a chat turn is streaming (tests holding guard 1)
StartBackgroundChatStream ==
  /\ clientDecision = "unanswered"
  /\ ~chatStreaming
  /\ ~actionTaskInFlight
  /\ canDrain
  /\ chatStreaming' = TRUE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
                 canDrain, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

EndBackgroundChatStream ==
  /\ clientDecision = "unanswered"
  /\ chatStreaming
  /\ ~actionTaskInFlight
  /\ chatStreaming' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
                 canDrain, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* Attempt to re-answer an already answered decision with a different option optB (holding guard 2)
AttemptMutateSavedAnswer ==
  /\ daemonDecision = "answered_pending"
  /\ savedAnswer = "optA"
  /\ ~DaemonRejectsMutatingSavedAnswer
  /\ savedAnswer' = "optB"
  /\ mutatedSavedAnswer' = TRUE
  /\ UNCHANGED <<daemonDecision, clientDecision, decisionPhase, decisionError,
                 canDrain, chatStreaming, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, answeredWithoutCanDrain,
                 spunIdleWithoutCanDrain, strandedIdleOnReady>>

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
  /\ UNCHANGED <<savedAnswer, canDrain, actionTaskInFlight,
                 didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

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
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, canDrain, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* Continuation fails with transport/network error (enters finally with decisionError = "failure")
ContinuationFailsEnterFinally ==
  /\ actionTaskInFlight
  /\ chatStreaming
  /\ daemonDecision = "answered_pending"
  /\ decisionPhase' = "recovering"
  /\ decisionError' = "failure"
  /\ chatStreaming' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, canDrain, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* Continuation refused by spend cap (enters finally with decisionError = "spend_refusal")
ContinuationRefusedSpendCapEnterFinally ==
  /\ actionTaskInFlight
  /\ chatStreaming
  /\ daemonDecision = "answered_pending"
  /\ decisionPhase' = "recovering"
  /\ decisionError' = "spend_refusal"
  /\ chatStreaming' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, canDrain, actionTaskInFlight,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* finally { await refreshTrainingContext() } finishes and clears decisionActionTask = undefined
ActionTaskFinallyFinishes ==
  /\ actionTaskInFlight
  /\ ~chatStreaming
  /\ actionTaskInFlight' = FALSE
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, decisionPhase, decisionError,
                 canDrain, chatStreaming,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* CD-2: Athlete clicks Retry Decision when decisionError = "failure"
\* Gated on canDrain (CoachDecisionPanel disabled={!canAnswer} and controller resumeSavedChoice).
\* If actionTaskInFlight is still TRUE (in finally), refreshDecision() clears decisionError = "none"
\* and sets decisionPhase = "recovering", then skips continueDecision() -> infinite spinner!
RetryDecisionClicked ==
  /\ clientDecision = "answered_pending"
  /\ decisionError = "failure"
  /\ ~chatStreaming
  /\ (AnswerDecisionRequiresCanDrain => canDrain)
  /\ (RetryDecisionCoordinatesWithActionTask => ~actionTaskInFlight)
  /\ answeredWithoutCanDrain' = (answeredWithoutCanDrain \/ ~canDrain)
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
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, canDrain,
                 didCleanComplete, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, forgotPersistedDecision, capLiftResumeDropped,
                 didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* CD-4: Spend cap is lifted while decisionError = "spend_refusal"
\* Gated on canDrain in capLifted(). If actionTaskInFlight is still TRUE (in finally),
\* capLifted() clears decisionError = "none" and calls continueDecision() which returns
\* the old dying task without starting a fresh resume!
CapLiftedTriggered ==
  /\ clientDecision = "answered_pending"
  /\ decisionError = "spend_refusal"
  /\ ~chatStreaming
  /\ (AnswerDecisionRequiresCanDrain => canDrain)
  /\ (CapLiftedCoordinatesWithActionTask => ~actionTaskInFlight)
  /\ answeredWithoutCanDrain' = (answeredWithoutCanDrain \/ ~canDrain)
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
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, canDrain,
                 didCleanComplete, didCleanRetryResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 didEraseWithSavedChoice, strandedAfterErase,
                 answeredWhileBusy, mutatedSavedAnswer,
                 spunIdleWithoutCanDrain, strandedIdleOnReady>>

\* Athlete erases older conversation history in Settings while a saved choice is pending.
\* Modeled under BOTH canDrain = TRUE and canDrain = FALSE:
\*   canDrain = TRUE:
\*     HistoryErasedRelaunchesSavedChoice = TRUE: waits for decisionActionTask, re-reads,
\*       and relaunches via resumeSavedChoice(await refreshDecision()).
\*     FALSE: clears error and sets decisionPhase = "recovering" without relaunching -> stranded.
\*   canDrain = FALSE:
\*     IdleSavedChoiceDoesNotSpinWithoutCanDrain = TRUE: refreshDecision() sets decisionPhase = "idle"
\*       (busy = FALSE, no spinner), resumeSavedChoice() waits, and OnboardingBecomesReady
\*       relaunches via resume() when setupReady becomes TRUE.
\*     FALSE: refreshDecision() sets decisionPhase = "recovering" while ~canDrain -> spinning & stranded.
HistoryErasedRefresh ==
  /\ clientDecision = "answered_pending"
  /\ daemonDecision = "answered_pending"
  /\ ~chatStreaming
  /\ (HistoryErasedRelaunchesSavedChoice => ~actionTaskInFlight)
  /\ didEraseWithSavedChoice' = TRUE
  /\ decisionError' = "none"
  /\ IF canDrain
       THEN /\ decisionPhase' = "recovering"
            /\ IF HistoryErasedRelaunchesSavedChoice
                 THEN /\ chatStreaming' = TRUE
                      /\ actionTaskInFlight' = TRUE
                      /\ UNCHANGED <<strandedAfterErase, spunIdleWithoutCanDrain>>
                 ELSE /\ strandedAfterErase' = TRUE
                      /\ UNCHANGED <<chatStreaming, actionTaskInFlight, spunIdleWithoutCanDrain>>
       ELSE /\ IF IdleSavedChoiceDoesNotSpinWithoutCanDrain
                 THEN /\ decisionPhase' = "idle"
                      /\ UNCHANGED <<chatStreaming, actionTaskInFlight,
                                     strandedAfterErase, spunIdleWithoutCanDrain>>
                 ELSE /\ decisionPhase' = "recovering"
                      /\ spunIdleWithoutCanDrain' = TRUE
                      /\ strandedAfterErase' = TRUE
                      /\ UNCHANGED <<chatStreaming, actionTaskInFlight>>
  /\ UNCHANGED <<daemonDecision, clientDecision, savedAnswer, canDrain,
                 didCleanComplete, didCleanRetryResume, didCleanCapLiftResume,
                 didBootIdleSavedChoice, didResumeIdleSavedChoiceOnReady,
                 danglingStoppedTurn, deadlockedOnRetry, forgotPersistedDecision,
                 capLiftResumeDropped, answeredWhileBusy, mutatedSavedAnswer,
                 answeredWithoutCanDrain, strandedIdleOnReady>>

Next ==
  \/ OnboardingBecomesReady
  \/ OnboardingLosesProvider
  \/ BootLoadsSavedChoiceWhileNotReady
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
NeverAnswersDecisionWithoutCanDrain == ~answeredWithoutCanDrain
PendingSavedChoiceNeverSpinsIdleWithoutCanDrain == ~spunIdleWithoutCanDrain /\ ~strandedIdleOnReady

\* --- Finding invariants ---
StoppedDecisionContinuationLeavesNoDanglingTurn == ~danglingStoppedTurn
RetryDecisionNeverDeadlocksSpinner == ~deadlockedOnRetry
ClientNeverForgetsPersistedDaemonDecision == ~forgotPersistedDecision
CapLiftedAlwaysResumesRefusedDecision == ~capLiftResumeDropped

\* --- Witness invariants (each must be VIOLATED to prove reachability) ---
WitnessCleanComplete == ~didCleanComplete
WitnessCleanRetryResume == ~didCleanRetryResume
WitnessCleanCapLiftResume == ~didCleanCapLiftResume
WitnessEraseWithSavedChoice == ~(didEraseWithSavedChoice /\ ~canDrain)
WitnessUnansweredDecision == ~(clientDecision = "unanswered" /\ daemonDecision = "unanswered")
WitnessUnansweredDecisionWithoutCanDrain == ~(clientDecision = "unanswered" /\ ~canDrain)
WitnessBootAndResumeIdleSavedChoice == ~(didBootIdleSavedChoice /\ didResumeIdleSavedChoiceOnReady)
=============================================================================
