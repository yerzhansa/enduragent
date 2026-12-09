------------------------- MODULE PlanChangeAnswerCheck -------------------------
EXTENDS Naturals

CONSTANTS
  CheckDockMatchesServerErrorState,
  CheckConfirmRejectionUnlocksOrUpdatesCheck,
  CheckConfirmRevalidatesPlanVersion,
  StartupRecoverySettlesInterruptedChecks,
  TextPlanChangeRequiresCanDrain

VARIABLES
  canDrain,
  dbCheck,
  dbPlanVersion,
  checkSourceVersion,
  uiError,
  confirmRejected,
  retryStaleLoop,
  staleConfirmed,
  crashedInBusy,
  recoveredAfterCrash,
  trappedComposer,
  confirmTried,
  staleCheckTried,
  aiCheckWithoutAiTried,
  aiCheckFiredWithoutAi,
  deterministicActionWithoutAi

vars == <<
  canDrain, dbCheck, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
  retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
  trappedComposer, confirmTried, staleCheckTried,
  aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
>>

UiCheckView ==
  IF dbCheck = "none" THEN "none"
  ELSE IF uiError /\ ~CheckDockMatchesServerErrorState THEN "error"
  ELSE dbCheck

TypeOK ==
  /\ canDrain \in BOOLEAN
  /\ dbCheck \in {"none", "busy", "ready", "error", "previewed"}
  /\ dbPlanVersion \in {1, 2}
  /\ checkSourceVersion \in 0..2
  /\ uiError \in BOOLEAN
  /\ confirmRejected \in BOOLEAN
  /\ retryStaleLoop \in BOOLEAN
  /\ staleConfirmed \in BOOLEAN
  /\ crashedInBusy \in BOOLEAN
  /\ recoveredAfterCrash \in BOOLEAN
  /\ trappedComposer \in BOOLEAN
  /\ confirmTried \in BOOLEAN
  /\ staleCheckTried \in BOOLEAN
  /\ aiCheckWithoutAiTried \in BOOLEAN
  /\ aiCheckFiredWithoutAi \in BOOLEAN
  /\ deterministicActionWithoutAi \in BOOLEAN

Init ==
  /\ canDrain = FALSE
  /\ dbCheck = "none"
  /\ dbPlanVersion = 1
  /\ checkSourceVersion = 0
  /\ uiError = FALSE
  /\ confirmRejected = FALSE
  /\ retryStaleLoop = FALSE
  /\ staleConfirmed = FALSE
  /\ crashedInBusy = FALSE
  /\ recoveredAfterCrash = FALSE
  /\ trappedComposer = FALSE
  /\ confirmTried = FALSE
  /\ staleCheckTried = FALSE
  /\ aiCheckWithoutAiTried = FALSE
  /\ aiCheckFiredWithoutAi = FALSE
  /\ deterministicActionWithoutAi = FALSE

OnboardingBecomesReady ==
  /\ ~canDrain
  /\ canDrain' = TRUE
  /\ UNCHANGED <<
      dbCheck, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

OnboardingLosesProvider ==
  /\ canDrain
  /\ canDrain' = FALSE
  /\ UNCHANGED <<
      dbCheck, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

SubmitTextCheck ==
  /\ canDrain
  /\ dbCheck = "none"
  /\ dbCheck' = "busy"
  /\ checkSourceVersion' = dbPlanVersion
  /\ uiError' = FALSE
  /\ confirmRejected' = FALSE
  /\ trappedComposer' = FALSE
  /\ crashedInBusy' = FALSE
  /\ recoveredAfterCrash' = FALSE
  /\ UNCHANGED <<
      canDrain, dbPlanVersion, retryStaleLoop, staleConfirmed,
      confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

TryAiCheckActionWithoutAi ==
  /\ ~canDrain
  /\ (dbCheck = "none" \/ dbCheck = "ready" \/ UiCheckView = "error")
  /\ ~aiCheckWithoutAiTried
  /\ aiCheckWithoutAiTried' = TRUE
  /\ IF TextPlanChangeRequiresCanDrain
     THEN UNCHANGED aiCheckFiredWithoutAi
     ELSE aiCheckFiredWithoutAi' = TRUE
  /\ UNCHANGED <<
      canDrain, dbCheck, dbPlanVersion, checkSourceVersion, uiError,
      confirmRejected, retryStaleLoop, staleConfirmed, crashedInBusy,
      recoveredAfterCrash, trappedComposer, confirmTried, staleCheckTried,
      deterministicActionWithoutAi
     >>

TranslatorReady ==
  /\ dbCheck = "busy"
  /\ ~crashedInBusy
  /\ dbCheck' = "ready"
  /\ UNCHANGED <<
      canDrain, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

TranslatorFails ==
  /\ dbCheck = "busy"
  /\ ~crashedInBusy
  /\ dbCheck' = "error"
  /\ UNCHANGED <<
      canDrain, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

DaemonCrashesDuringCheck ==
  /\ dbCheck = "busy"
  /\ ~crashedInBusy
  /\ crashedInBusy' = TRUE
  /\ UNCHANGED <<
      canDrain, dbCheck, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, recoveredAfterCrash, trappedComposer,
      confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

DaemonRecoversOnStartup ==
  /\ crashedInBusy
  /\ ~recoveredAfterCrash
  /\ recoveredAfterCrash' = TRUE
  /\ dbCheck' = IF StartupRecoverySettlesInterruptedChecks THEN "error" ELSE dbCheck
  /\ UNCHANGED <<
      canDrain, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, trappedComposer,
      confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

PlanChangesExternally ==
  /\ dbCheck = "ready"
  /\ dbPlanVersion = 1
  /\ dbPlanVersion' = 2
  /\ UNCHANGED <<
      canDrain, dbCheck, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

ConfirmCheckSucceeds ==
  /\ dbCheck = "ready"
  /\ UiCheckView = "ready"
  /\ confirmTried' = TRUE
  /\ deterministicActionWithoutAi' = (deterministicActionWithoutAi \/ ~canDrain)
  /\ IF dbPlanVersion = checkSourceVersion
     THEN
       /\ dbCheck' = "previewed"
       /\ uiError' = FALSE
       /\ trappedComposer' = FALSE
       /\ UNCHANGED << staleConfirmed, staleCheckTried >>
     ELSE
       /\ staleCheckTried' = TRUE
       /\ IF CheckConfirmRevalidatesPlanVersion
          THEN
            /\ dbCheck' = "none"
            /\ uiError' = FALSE
            /\ trappedComposer' = FALSE
            /\ staleConfirmed' = staleConfirmed
          ELSE
            /\ dbCheck' = "previewed"
            /\ staleConfirmed' = TRUE
            /\ UNCHANGED << uiError, trappedComposer >>
  /\ UNCHANGED <<
      canDrain, dbPlanVersion, checkSourceVersion, confirmRejected, retryStaleLoop,
      crashedInBusy, recoveredAfterCrash,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi
     >>

ConfirmCheckRejectedByPreviewIntent ==
  /\ dbCheck = "ready"
  /\ UiCheckView = "ready"
  /\ dbPlanVersion = checkSourceVersion
  /\ ~confirmRejected
  /\ confirmTried' = TRUE
  /\ confirmRejected' = TRUE
  /\ IF CheckConfirmRejectionUnlocksOrUpdatesCheck
     THEN
       /\ dbCheck' = "none"
       /\ uiError' = FALSE
       /\ trappedComposer' = FALSE
     ELSE
       /\ dbCheck' = "ready"
       /\ uiError' = TRUE
       /\ trappedComposer' = TRUE
  /\ UNCHANGED <<
      canDrain, dbPlanVersion, checkSourceVersion, retryStaleLoop, staleConfirmed,
      crashedInBusy, recoveredAfterCrash, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

ConfirmCheckTransportError ==
  /\ dbCheck = "ready"
  /\ UiCheckView = "ready"
  /\ ~uiError
  /\ uiError' = TRUE
  /\ UNCHANGED <<
      canDrain, dbCheck, dbPlanVersion, checkSourceVersion, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

ClickRetryOnUiError ==
  /\ canDrain
  /\ UiCheckView = "error"
  /\ IF dbCheck = "error"
     THEN
       /\ dbCheck' = "busy"
       /\ uiError' = FALSE
       /\ crashedInBusy' = FALSE
       /\ recoveredAfterCrash' = FALSE
       /\ UNCHANGED retryStaleLoop
     ELSE
       /\ retryStaleLoop' = TRUE
       /\ UNCHANGED << dbCheck, uiError, crashedInBusy, recoveredAfterCrash >>
  /\ UNCHANGED <<
      canDrain, dbPlanVersion, checkSourceVersion, confirmRejected, staleConfirmed,
      trappedComposer, confirmTried, staleCheckTried,
      aiCheckWithoutAiTried, aiCheckFiredWithoutAi, deterministicActionWithoutAi
     >>

CancelCheck ==
  /\ dbCheck \in {"ready", "error"}
  /\ dbCheck' = "none"
  /\ uiError' = FALSE
  /\ trappedComposer' = FALSE
  /\ deterministicActionWithoutAi' = (deterministicActionWithoutAi \/ ~canDrain)
  /\ UNCHANGED <<
      canDrain, dbPlanVersion, checkSourceVersion, confirmRejected, retryStaleLoop,
      staleConfirmed, crashedInBusy, recoveredAfterCrash, confirmTried,
      staleCheckTried, aiCheckWithoutAiTried, aiCheckFiredWithoutAi
     >>

Done ==
  /\ dbCheck \in {"none", "previewed"}
  /\ UNCHANGED vars

Next ==
  \/ OnboardingBecomesReady
  \/ OnboardingLosesProvider
  \/ SubmitTextCheck
  \/ TryAiCheckActionWithoutAi
  \/ TranslatorReady
  \/ TranslatorFails
  \/ DaemonCrashesDuringCheck
  \/ DaemonRecoversOnStartup
  \/ PlanChangesExternally
  \/ ConfirmCheckSucceeds
  \/ ConfirmCheckRejectedByPreviewIntent
  \/ ConfirmCheckTransportError
  \/ ClickRetryOnUiError
  \/ CancelCheck
  \/ Done

Spec == Init /\ [][Next]_vars

\* --- Invariants (rules) ---

CheckRetryButtonOnlyWhenServerAcceptsRetry == ~retryStaleLoop

CheckRejectionNeverTrapsComposer == ~trappedComposer

StalePlanVersionNeverConfirmsCheck == ~staleConfirmed

InterruptedCheckRecoversToRetryableError ==
  ~(crashedInBusy /\ recoveredAfterCrash /\ dbCheck = "busy")

AnswerCheckAiActionsRequireReadiness == ~aiCheckFiredWithoutAi

\* --- Reachability witnesses (each must fail) ---

WitnessConfirmTried == ~confirmTried
WitnessConfirmRejected == ~confirmRejected
WitnessStaleCheckTried == ~staleCheckTried
WitnessCrashRecovered == ~recoveredAfterCrash
WitnessAiCheckWithoutAiTried == ~(aiCheckWithoutAiTried /\ deterministicActionWithoutAi)
===============================================================================
