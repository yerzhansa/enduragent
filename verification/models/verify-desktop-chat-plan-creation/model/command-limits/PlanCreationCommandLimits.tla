---------------------- MODULE PlanCreationCommandLimits -----------------------
EXTENDS Naturals

CONSTANTS
  ReadLimitsUsesCancellationToken,
  DrainClearsQueueOnRejectedResult,
  EditGuardedWhileBusyOrReading,
  PreviewLimitsUsesTokenGuard,
  ReadLimitsRequiresCanDrain

VARIABLES
  canDrain,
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
  staleReadReturned,
  readWithoutAiTried,
  readFiredWithoutAi,
  deterministicActionWithoutAi

vars == <<
  canDrain, step, editorGen, reading, readGen, previewToken, previewReqToken,
  queuedLen, draining, cmdError, cmdSucceededAfterReject,
  staleReadApplied, stalePreviewApplied, unsafeEditOrDiscard,
  rejectHappened, stalePreviewReturned, staleReadReturned,
  readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
>>

TypeOK ==
  /\ canDrain \in BOOLEAN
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
  /\ readWithoutAiTried \in BOOLEAN
  /\ readFiredWithoutAi \in BOOLEAN
  /\ deterministicActionWithoutAi \in BOOLEAN

Init ==
  /\ canDrain = FALSE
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
  /\ readWithoutAiTried = FALSE
  /\ readFiredWithoutAi = FALSE
  /\ deterministicActionWithoutAi = FALSE

OnboardingBecomesReady ==
  /\ ~canDrain
  /\ canDrain' = TRUE
  /\ UNCHANGED <<
      step, editorGen, reading, readGen, previewToken, previewReqToken,
      queuedLen, draining, cmdError, cmdSucceededAfterReject,
      staleReadApplied, stalePreviewApplied, unsafeEditOrDiscard,
      rejectHappened, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
     >>

OnboardingLosesProvider ==
  /\ canDrain
  /\ canDrain' = FALSE
  /\ UNCHANGED <<
      step, editorGen, reading, readGen, previewToken, previewReqToken,
      queuedLen, draining, cmdError, cmdSucceededAfterReject,
      staleReadApplied, stalePreviewApplied, unsafeEditOrDiscard,
      rejectHappened, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
     >>

StartReadLimits ==
  /\ canDrain
  /\ step = "limits"
  /\ ~reading
  /\ readGen = 0
  /\ reading' = TRUE
  /\ readGen' = editorGen
  /\ UNCHANGED <<
      canDrain, step, editorGen, previewToken, previewReqToken, queuedLen, draining,
      cmdError, cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
     >>

TryReadLimitsWithoutAi ==
  /\ ~canDrain
  /\ step = "limits"
  /\ ~reading
  /\ readGen = 0
  /\ ~readWithoutAiTried
  /\ readWithoutAiTried' = TRUE
  /\ IF ReadLimitsRequiresCanDrain
     THEN UNCHANGED readFiredWithoutAi
     ELSE readFiredWithoutAi' = TRUE
  /\ UNCHANGED <<
      canDrain, step, editorGen, reading, readGen, previewToken, previewReqToken,
      queuedLen, draining, cmdError, cmdSucceededAfterReject,
      staleReadApplied, stalePreviewApplied, unsafeEditOrDiscard,
      rejectHappened, stalePreviewReturned, staleReadReturned,
      deterministicActionWithoutAi
     >>

SwitchToGoalStep ==
  /\ step = "limits"
  /\ IF (reading \/ draining) /\ EditGuardedWhileBusyOrReading
     THEN UNCHANGED << step, reading, previewToken, unsafeEditOrDiscard, deterministicActionWithoutAi >>
     ELSE
       /\ step' = "goal"
       /\ reading' = FALSE
       /\ previewToken' = IF previewToken < 2 THEN previewToken + 1 ELSE previewToken
       /\ unsafeEditOrDiscard' = (unsafeEditOrDiscard \/ reading \/ draining)
       /\ deterministicActionWithoutAi' = (deterministicActionWithoutAi \/ ~canDrain)
  /\ UNCHANGED <<
      canDrain, editorGen, readGen, previewReqToken, queuedLen, draining, cmdError,
      cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      rejectHappened, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi
     >>

ReturnToLimitsStep ==
  /\ step = "goal"
  /\ editorGen = 1
  /\ step' = "limits"
  /\ editorGen' = 2
  /\ UNCHANGED <<
      canDrain, reading, readGen, previewToken, previewReqToken, queuedLen, draining,
      cmdError, cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
     >>

BackgroundRefreshReplacesEditor ==
  /\ step = "limits"
  /\ editorGen = 1
  /\ editorGen' = 2
  /\ reading' = FALSE
  /\ previewToken' = IF previewToken < 2 THEN previewToken + 1 ELSE previewToken
  /\ UNCHANGED <<
      canDrain, step, readGen, previewReqToken, queuedLen, draining, cmdError,
      cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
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
      canDrain, step, editorGen, previewToken, previewReqToken, queuedLen, draining,
      cmdError, cmdSucceededAfterReject, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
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
      canDrain, step, editorGen, reading, readGen, previewToken, queuedLen, draining,
      cmdError, cmdSucceededAfterReject, staleReadApplied,
      unsafeEditOrDiscard, rejectHappened, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
     >>

EnqueueTwoCommands ==
  /\ ~draining
  /\ queuedLen = 0
  /\ ~rejectHappened
  /\ queuedLen' = 2
  /\ draining' = TRUE
  /\ cmdError' = FALSE
  /\ deterministicActionWithoutAi' = (deterministicActionWithoutAi \/ ~canDrain)
  /\ UNCHANGED <<
      canDrain, step, editorGen, reading, readGen, previewToken, previewReqToken,
      cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, rejectHappened, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi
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
      canDrain, step, editorGen, reading, readGen, previewToken, previewReqToken,
      cmdSucceededAfterReject, staleReadApplied, stalePreviewApplied,
      unsafeEditOrDiscard, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
     >>

DrainSecondCommandSucceeds ==
  /\ draining
  /\ queuedLen = 1
  /\ queuedLen' = 0
  /\ draining' = FALSE
  /\ cmdSucceededAfterReject' = (cmdSucceededAfterReject \/ cmdError)
  /\ UNCHANGED <<
      canDrain, step, editorGen, reading, readGen, previewToken, previewReqToken,
      cmdError, staleReadApplied, stalePreviewApplied, unsafeEditOrDiscard,
      rejectHappened, stalePreviewReturned, staleReadReturned,
      readWithoutAiTried, readFiredWithoutAi, deterministicActionWithoutAi
     >>

Done ==
  /\ ~draining
  /\ readGen = 0
  /\ previewReqToken = 0
  /\ UNCHANGED vars

Next ==
  \/ OnboardingBecomesReady
  \/ OnboardingLosesProvider
  \/ StartReadLimits
  \/ TryReadLimitsWithoutAi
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

ReadLimitsRequiresAiReadiness ==
  ~readFiredWithoutAi

\* --- Reachability witnesses (each must fail) ---

WitnessStaleReadReturned == ~staleReadReturned
WitnessRejectHappened == ~rejectHappened
WitnessStalePreviewReturned == ~stalePreviewReturned
WitnessReadLimitsWithoutAiTried == ~(readWithoutAiTried /\ deterministicActionWithoutAi)
===============================================================================
