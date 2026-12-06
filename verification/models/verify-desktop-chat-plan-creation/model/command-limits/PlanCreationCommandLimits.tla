---------------------- MODULE PlanCreationCommandLimits -----------------------
EXTENDS Naturals

CONSTANTS
  ReadLimitsUsesCancellationToken,
  DrainClearsQueueOnRejectedResult,
  EditGuardedWhileBusyOrReading,
  PreviewLimitsUsesTokenGuard

VARIABLES
  step,
  editorGen,
  reading,
  readGen,
  previewToken,
  previewReqToken,
  queuedLen,
  draining,
  cmdError,
  cmdSucceededAfterReject,
  staleReadApplied,
  stalePreviewApplied,
  unsafeEditOrDiscard,
  rejectHappened,
  stalePreviewReturned,
  staleReadReturned

vars == <<
  step, editorGen, reading, readGen, previewToken, previewReqToken,
  queuedLen, draining, cmdError, cmdSucceededAfterReject,
  staleReadApplied, stalePreviewApplied, unsafeEditOrDiscard,
  rejectHappened, stalePreviewReturned, staleReadReturned
>>

TypeOK ==
  /\ step \in {"limits", "goal", "draft"}
  /\ editorGen \in 1..2
  /\ reading \in BOOLEAN
  /\ readGen \in 0..2
  /\ previewToken \in 1..2
  /\ previewReqToken \in 0..2
  /\ queuedLen \in 0..2
  /\ draining \in BOOLEAN
  /\ cmdError \in BOOLEAN
  /\ cmdSucceededAfterReject \in BOOLEAN
  /\ staleReadApplied \in BOOLEAN
  /\ stalePreviewApplied \in BOOLEAN
  /\ unsafeEditOrDiscard \in BOOLEAN
  /\ rejectHappened \in BOOLEAN
  /\ stalePreviewReturned \in BOOLEAN
  /\ staleReadReturned \in BOOLEAN

Init ==
  /\ step = "limits"
  /\ editorGen = 1
  /\ reading = FALSE
  /\ readGen = 0
  /\ previewToken = 1
  /\ previewReqToken = 1
  /\ queuedLen = 0
  /\ draining = FALSE
  /\ cmdError = FALSE
  /\ cmdSucceededAfterReject = FALSE
  /\ staleReadApplied = FALSE
  /\ stalePreviewApplied = FALSE
  /\ unsafeEditOrDiscard = FALSE
  /\ rejectHappened = FALSE
  /\ stalePreviewReturned = FALSE
  /\ staleReadReturned = FALSE

StartReadLimits ==
  /\ step = "limits"
  /\ ~reading
  /\ readGen = 0
  /\ reading' = TRUE
  /\ readGen' = editorGen
  /\ UNCHANGED <<
      step, editorGen, previewToken, previewReqToken, queuedLen, draining,
      cmdError, cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned, staleReadReturned
     >>

SwitchToGoalStep ==
  /\ step = "limits"
  /\ IF (reading \/ draining) /\ EditGuardedWhileBusyOrReading
     THEN UNCHANGED << step, reading, previewToken, unsafeEditOrDiscard >>
     ELSE
       /\ step' = "goal"
       /\ reading' = FALSE
       /\ previewToken' = IF previewToken < 2 THEN previewToken + 1 ELSE previewToken
       /\ unsafeEditOrDiscard' = (unsafeEditOrDiscard \/ reading \/ draining)
  /\ UNCHANGED <<
      editorGen, readGen, previewReqToken, queuedLen, draining, cmdError,
      cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      rejectHappened, stalePreviewReturned, staleReadReturned
     >>

ReturnToLimitsStep ==
  /\ step = "goal"
  /\ editorGen = 1
  /\ step' = "limits"
  /\ editorGen' = 2
  /\ UNCHANGED <<
      reading, readGen, previewToken, previewReqToken, queuedLen, draining,
      cmdError, cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned, staleReadReturned
     >>

BackgroundRefreshReplacesEditor ==
  /\ step = "limits"
  /\ editorGen = 1
  /\ editorGen' = 2
  /\ reading' = FALSE
  /\ previewToken' = IF previewToken < 2 THEN previewToken + 1 ELSE previewToken
  /\ UNCHANGED <<
      step, readGen, previewReqToken, queuedLen, draining, cmdError,
      cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned, staleReadReturned
     >>

ReadLimitsResolves ==
  /\ readGen > 0
  /\ readGen' = 0
  /\ reading' = FALSE
  /\ IF step = "limits" /\ readGen /= editorGen
     THEN
       /\ staleReadReturned' = TRUE
       /\ staleReadApplied' = IF ReadLimitsUsesCancellationToken THEN staleReadApplied ELSE TRUE
     ELSE UNCHANGED << staleReadReturned, staleReadApplied >>
  /\ UNCHANGED <<
      step, editorGen, previewToken, previewReqToken, queuedLen, draining,
      cmdError, cmdSucceededAfterReject, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned
     >>

PreviewLimitsResolves ==
  /\ previewReqToken > 0
  /\ previewReqToken' = 0
  /\ IF step = "limits" /\ previewReqToken /= previewToken
     THEN
       /\ stalePreviewReturned' = TRUE
       /\ stalePreviewApplied' = IF PreviewLimitsUsesTokenGuard THEN stalePreviewApplied ELSE TRUE
     ELSE UNCHANGED << stalePreviewReturned, stalePreviewApplied >>
  /\ UNCHANGED <<
      step, editorGen, reading, readGen, previewToken, queuedLen, draining,
      cmdError, cmdSucceededAfterReject, staleReadApplied,
      unsafeEditOrDiscard, rejectHappened, staleReadReturned
     >>

EnqueueTwoCommands ==
  /\ ~draining
  /\ queuedLen = 0
  /\ ~rejectHappened
  /\ queuedLen' = 2
  /\ draining' = TRUE
  /\ cmdError' = FALSE
  /\ UNCHANGED <<
      step, editorGen, reading, readGen, previewToken, previewReqToken,
      cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned, staleReadReturned
     >>

DrainFirstCommandRejected ==
  /\ draining
  /\ queuedLen = 2
  /\ rejectHappened' = TRUE
  /\ cmdError' = TRUE
  /\ IF DrainClearsQueueOnRejectedResult
     THEN
       /\ queuedLen' = 0
       /\ draining' = FALSE
     ELSE
       /\ queuedLen' = 1
       /\ draining' = TRUE
  /\ UNCHANGED <<
      step, editorGen, reading, readGen, previewToken, previewReqToken,
      cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, stalePreviewReturned, staleReadReturned
     >>

DrainSecondCommandSucceeds ==
  /\ draining
  /\ queuedLen = 1
  /\ queuedLen' = 0
  /\ draining' = FALSE
  /\ cmdSucceededAfterReject' = (cmdSucceededAfterReject \/ cmdError)
  /\ UNCHANGED <<
      step, editorGen, reading, readGen, previewToken, previewReqToken,
      cmdError, staleReadApplied, stalePreviewApplied, unsafeEditOrDiscard,
      rejectHappened, stalePreviewReturned, staleReadReturned
     >>

Done ==
  /\ ~draining
  /\ readGen = 0
  /\ previewReqToken = 0
  /\ UNCHANGED vars

Next ==
  \/ StartReadLimits
  \/ SwitchToGoalStep
  \/ ReturnToLimitsStep
  \/ BackgroundRefreshReplacesEditor
  \/ ReadLimitsResolves
  \/ PreviewLimitsResolves
  \/ EnqueueTwoCommands
  \/ DrainFirstCommandRejected
  \/ DrainSecondCommandSucceeds
  \/ Done

Spec == Init /\ [][Next]_vars

\* --- Invariants (rules) ---

StaleReadLimitsNeverCorruptsFreshEditor ==
  ~staleReadApplied

RejectedCommandStopsQueueAndNeverLeaksError ==
  ~cmdSucceededAfterReject

NoStepSwitchOrDiscardDuringActiveReadOrWrite ==
  ~unsafeEditOrDiscard

StalePreviewNeverOverwritesLimitsSummary ==
  ~stalePreviewApplied

\* --- Reachability witnesses (each must fail) ---

WitnessStaleReadReturned == ~staleReadReturned
WitnessRejectHappened == ~rejectHappened
WitnessStalePreviewReturned == ~stalePreviewReturned
===============================================================================
