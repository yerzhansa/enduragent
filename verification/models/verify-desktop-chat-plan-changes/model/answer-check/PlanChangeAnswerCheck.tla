------------------------- MODULE PlanChangeAnswerCheck -------------------------
EXTENDS Naturals

CONSTANTS
  CheckDockMatchesServerErrorState,
  CheckConfirmRejectionUnlocksOrUpdatesCheck,
  CheckConfirmRevalidatesPlanVersion,
  StartupRecoverySettlesInterruptedChecks

VARIABLES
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
  staleCheckTried

vars == <<
  dbCheck, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
  retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
  trappedComposer, confirmTried, staleCheckTried
>>

UiCheckView ==
  IF dbCheck = "none" THEN "none"
  ELSE IF uiError /\ ~CheckDockMatchesServerErrorState THEN "error"
  ELSE dbCheck

TypeOK ==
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

Init ==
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

SubmitTextCheck ==
  /\ dbCheck = "none"
  /\ dbCheck' = "busy"
  /\ checkSourceVersion' = dbPlanVersion
  /\ uiError' = FALSE
  /\ confirmRejected' = FALSE
  /\ trappedComposer' = FALSE
  /\ crashedInBusy' = FALSE
  /\ recoveredAfterCrash' = FALSE
  /\ UNCHANGED <<
      dbPlanVersion, retryStaleLoop, staleConfirmed,
      confirmTried, staleCheckTried
     >>

TranslatorReady ==
  /\ dbCheck = "busy"
  /\ ~crashedInBusy
  /\ dbCheck' = "ready"
  /\ UNCHANGED <<
      dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried
     >>

TranslatorFails ==
  /\ dbCheck = "busy"
  /\ ~crashedInBusy
  /\ dbCheck' = "error"
  /\ UNCHANGED <<
      dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried
     >>

DaemonCrashesDuringCheck ==
  /\ dbCheck = "busy"
  /\ ~crashedInBusy
  /\ crashedInBusy' = TRUE
  /\ UNCHANGED <<
      dbCheck, dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, recoveredAfterCrash, trappedComposer,
      confirmTried, staleCheckTried
     >>

DaemonRecoversOnStartup ==
  /\ crashedInBusy
  /\ ~recoveredAfterCrash
  /\ recoveredAfterCrash' = TRUE
  /\ dbCheck' = IF StartupRecoverySettlesInterruptedChecks THEN "error" ELSE dbCheck
  /\ UNCHANGED <<
      dbPlanVersion, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, trappedComposer,
      confirmTried, staleCheckTried
     >>

PlanChangesExternally ==
  /\ dbCheck = "ready"
  /\ dbPlanVersion = 1
  /\ dbPlanVersion' = 2
  /\ UNCHANGED <<
      dbCheck, checkSourceVersion, uiError, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried
     >>

ConfirmCheckSucceeds ==
  /\ dbCheck = "ready"
  /\ UiCheckView = "ready"
  /\ confirmTried' = TRUE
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
      dbPlanVersion, checkSourceVersion, confirmRejected, retryStaleLoop,
      crashedInBusy, recoveredAfterCrash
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
      dbPlanVersion, checkSourceVersion, retryStaleLoop, staleConfirmed,
      crashedInBusy, recoveredAfterCrash, staleCheckTried
     >>

ConfirmCheckTransportError ==
  /\ dbCheck = "ready"
  /\ UiCheckView = "ready"
  /\ ~uiError
  /\ uiError' = TRUE
  /\ UNCHANGED <<
      dbCheck, dbPlanVersion, checkSourceVersion, confirmRejected,
      retryStaleLoop, staleConfirmed, crashedInBusy, recoveredAfterCrash,
      trappedComposer, confirmTried, staleCheckTried
     >>

ClickRetryOnUiError ==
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
      dbPlanVersion, checkSourceVersion, confirmRejected, staleConfirmed,
      trappedComposer, confirmTried, staleCheckTried
     >>

CancelCheck ==
  /\ dbCheck \in {"ready", "error"}
  /\ dbCheck' = "none"
  /\ uiError' = FALSE
  /\ trappedComposer' = FALSE
  /\ UNCHANGED <<
      dbPlanVersion, checkSourceVersion, confirmRejected, retryStaleLoop,
      staleConfirmed, crashedInBusy, recoveredAfterCrash, confirmTried,
      staleCheckTried
     >>

Done ==
  /\ dbCheck \in {"none", "previewed"}
  /\ UNCHANGED vars

Next ==
  \/ SubmitTextCheck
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

\* --- Reachability witnesses (each must fail) ---

WitnessConfirmTried == ~confirmTried
WitnessConfirmRejected == ~confirmRejected
WitnessStaleCheckTried == ~staleCheckTried
WitnessCrashRecovered == ~recoveredAfterCrash
===============================================================================
