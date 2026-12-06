---------------------------- MODULE PlanChangeFlow ----------------------------
EXTENDS Naturals

CONSTANTS
  TotalsIncludeUndatedWorkouts,
  PlanChangeClearsBusyOnEpochChange,
  PreviewFailureResetsHiddenTextRouting,
  PreviewAttemptChecksExpectedVersion,
  SubmitGuardsPausedAndLengthBeforeAppend,
  ApplyRequiresPendingOrMatchingRetry

VARIABLES
  planVersion,
  libraryVersion,
  changesPaused,
  surfaceOpen,
  textRouting,
  surfaceBusy,
  inFlight,
  inFlightEpoch,
  epoch,
  pendingChange,
  attemptVersion,
  previewBeforeMin,
  previewAfterMin,
  epochChangedDuringFlight,
  previewRejected,
  previewRetried,
  pausedSubmitTried,
  applyTried,
  orphanAppend,
  illegalApply,
  staleRetrySent

vars == <<
  planVersion, libraryVersion, changesPaused, surfaceOpen, textRouting,
  surfaceBusy, inFlight, inFlightEpoch, epoch, pendingChange, attemptVersion,
  previewBeforeMin, previewAfterMin, epochChangedDuringFlight,
  previewRejected, previewRetried, pausedSubmitTried, applyTried,
  orphanAppend, illegalApply, staleRetrySent
>>

TypeOK ==
  /\ planVersion \in {1, 2}
  /\ libraryVersion \in {1, 2}
  /\ changesPaused \in BOOLEAN
  /\ surfaceOpen \in BOOLEAN
  /\ textRouting \in BOOLEAN
  /\ surfaceBusy \in BOOLEAN
  /\ inFlight \in {"none", "preview-choice", "preview-text", "apply"}
  /\ inFlightEpoch \in 0..1
  /\ epoch \in 0..1
  /\ pendingChange \in {"none", "pending", "applied", "cancelled"}
  /\ attemptVersion \in 0..2
  /\ previewBeforeMin \in {0, 100}
  /\ previewAfterMin \in {0, 100}
  /\ epochChangedDuringFlight \in BOOLEAN
  /\ previewRejected \in BOOLEAN
  /\ previewRetried \in BOOLEAN
  /\ pausedSubmitTried \in BOOLEAN
  /\ applyTried \in BOOLEAN
  /\ orphanAppend \in BOOLEAN
  /\ illegalApply \in BOOLEAN
  /\ staleRetrySent \in BOOLEAN

Init ==
  /\ planVersion = 1
  /\ libraryVersion = 1
  /\ changesPaused = FALSE
  /\ surfaceOpen = FALSE
  /\ textRouting = FALSE
  /\ surfaceBusy = FALSE
  /\ inFlight = "none"
  /\ inFlightEpoch = 0
  /\ epoch = 0
  /\ pendingChange = "none"
  /\ attemptVersion = 0
  /\ previewBeforeMin = 100
  /\ previewAfterMin = 100
  /\ epochChangedDuringFlight = FALSE
  /\ previewRejected = FALSE
  /\ previewRetried = FALSE
  /\ pausedSubmitTried = FALSE
  /\ applyTried = FALSE
  /\ orphanAppend = FALSE
  /\ illegalApply = FALSE
  /\ staleRetrySent = FALSE

SyncBecomesStale ==
  /\ ~changesPaused
  /\ inFlight = "none"
  /\ changesPaused' = TRUE
  /\ UNCHANGED <<
      planVersion, libraryVersion, surfaceOpen, textRouting, surfaceBusy,
      inFlight, inFlightEpoch, epoch, pendingChange, attemptVersion,
      previewBeforeMin, previewAfterMin, epochChangedDuringFlight,
      previewRejected, previewRetried, pausedSubmitTried, applyTried,
      orphanAppend, illegalApply, staleRetrySent
     >>

OpenPlanChangeFromCalendar ==
  /\ ~surfaceOpen
  /\ ~surfaceBusy
  /\ inFlight = "none"
  /\ surfaceOpen' = TRUE
  /\ textRouting' = TRUE
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, surfaceBusy,
      inFlight, inFlightEpoch, epoch, pendingChange, attemptVersion,
      previewBeforeMin, previewAfterMin, epochChangedDuringFlight,
      previewRejected, previewRetried, pausedSubmitTried, applyTried,
      orphanAppend, illegalApply, staleRetrySent
     >>

ClosePlanChange ==
  /\ surfaceOpen
  /\ ~surfaceBusy
  /\ inFlight = "none"
  /\ surfaceOpen' = FALSE
  /\ textRouting' = FALSE
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, surfaceBusy,
      inFlight, inFlightEpoch, epoch, pendingChange, attemptVersion,
      previewBeforeMin, previewAfterMin, epochChangedDuringFlight,
      previewRejected, previewRetried, pausedSubmitTried, applyTried,
      orphanAppend, illegalApply, staleRetrySent
     >>

SubmitTextWhilePaused ==
  /\ textRouting
  /\ ~surfaceBusy
  /\ changesPaused
  /\ inFlight = "none"
  /\ pausedSubmitTried' = TRUE
  /\ orphanAppend' = IF SubmitGuardsPausedAndLengthBeforeAppend THEN orphanAppend ELSE TRUE
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, surfaceOpen, textRouting,
      surfaceBusy, inFlight, inFlightEpoch, epoch, pendingChange, attemptVersion,
      previewBeforeMin, previewAfterMin, epochChangedDuringFlight,
      previewRejected, previewRetried, applyTried, illegalApply, staleRetrySent
     >>

StartChoicePreview ==
  /\ ~surfaceBusy
  /\ ~changesPaused
  /\ inFlight = "none"
  /\ attemptVersion = 0
  /\ surfaceBusy' = TRUE
  /\ textRouting' = IF PreviewFailureResetsHiddenTextRouting THEN textRouting ELSE TRUE
  /\ inFlight' = "preview-choice"
  /\ inFlightEpoch' = epoch
  /\ attemptVersion' = libraryVersion
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, surfaceOpen, epoch,
      pendingChange, previewBeforeMin, previewAfterMin,
      epochChangedDuringFlight, previewRejected, previewRetried,
      pausedSubmitTried, applyTried, orphanAppend, illegalApply, staleRetrySent
     >>

RetryChoicePreview ==
  /\ ~surfaceBusy
  /\ ~changesPaused
  /\ inFlight = "none"
  /\ attemptVersion > 0
  /\ ~previewRetried
  /\ LET sentVersion ==
       IF PreviewAttemptChecksExpectedVersion /\ attemptVersion /= libraryVersion
         THEN libraryVersion
         ELSE attemptVersion
     IN
       /\ surfaceBusy' = TRUE
       /\ textRouting' = IF PreviewFailureResetsHiddenTextRouting THEN textRouting ELSE TRUE
       /\ inFlight' = "preview-choice"
       /\ inFlightEpoch' = epoch
       /\ attemptVersion' = sentVersion
       /\ previewRetried' = TRUE
       /\ staleRetrySent' = (sentVersion < libraryVersion)
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, surfaceOpen, epoch,
      pendingChange, previewBeforeMin, previewAfterMin,
      epochChangedDuringFlight, previewRejected, pausedSubmitTried,
      applyTried, orphanAppend, illegalApply
     >>

ChatTurnStartsDuringFlight ==
  /\ inFlight /= "none"
  /\ epoch = 0
  /\ epoch' = 1
  /\ epochChangedDuringFlight' = TRUE
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, surfaceOpen, textRouting,
      surfaceBusy, inFlight, inFlightEpoch, pendingChange, attemptVersion,
      previewBeforeMin, previewAfterMin, previewRejected, previewRetried,
      pausedSubmitTried, applyTried, orphanAppend, illegalApply, staleRetrySent
     >>

FinishChoicePreviewSuccess ==
  /\ inFlight = "preview-choice"
  /\ inFlight' = "none"
  /\ IF epoch = inFlightEpoch
     THEN
       /\ surfaceBusy' = FALSE
       /\ surfaceOpen' = TRUE
       /\ pendingChange' = "pending"
       /\ attemptVersion' = 0
       /\ previewBeforeMin' = IF TotalsIncludeUndatedWorkouts THEN 100 ELSE 0
       /\ previewAfterMin' = 100
     ELSE
       /\ surfaceBusy' = IF PlanChangeClearsBusyOnEpochChange THEN FALSE ELSE surfaceBusy
       /\ UNCHANGED << surfaceOpen, pendingChange, attemptVersion, previewBeforeMin, previewAfterMin >>
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, textRouting, inFlightEpoch,
      epoch, epochChangedDuringFlight, previewRejected, previewRetried,
      pausedSubmitTried, applyTried, orphanAppend, illegalApply, staleRetrySent
     >>

FinishChoicePreviewRejected ==
  /\ inFlight = "preview-choice"
  /\ inFlight' = "none"
  /\ previewRejected' = TRUE
  /\ IF epoch = inFlightEpoch
     THEN
       /\ surfaceBusy' = FALSE
       /\ attemptVersion' = 0
       /\ textRouting' =
            IF ~surfaceOpen /\ pendingChange /= "pending" /\ PreviewFailureResetsHiddenTextRouting
              THEN FALSE
              ELSE textRouting
     ELSE
       /\ surfaceBusy' = IF PlanChangeClearsBusyOnEpochChange THEN FALSE ELSE surfaceBusy
       /\ UNCHANGED << attemptVersion, textRouting >>
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, surfaceOpen, inFlightEpoch,
      epoch, pendingChange, previewBeforeMin, previewAfterMin,
      epochChangedDuringFlight, previewRetried, pausedSubmitTried,
      applyTried, orphanAppend, illegalApply, staleRetrySent
     >>

FinishChoicePreviewTransportError ==
  /\ inFlight = "preview-choice"
  /\ inFlight' = "none"
  /\ planVersion' = 2
  /\ libraryVersion' = 2
  /\ IF epoch = inFlightEpoch
     THEN
       /\ surfaceBusy' = FALSE
       /\ textRouting' =
            IF ~surfaceOpen /\ pendingChange /= "pending" /\ PreviewFailureResetsHiddenTextRouting
              THEN FALSE
              ELSE textRouting
     ELSE
       /\ surfaceBusy' = IF PlanChangeClearsBusyOnEpochChange THEN FALSE ELSE surfaceBusy
       /\ UNCHANGED textRouting
  /\ UNCHANGED <<
      changesPaused, surfaceOpen, inFlightEpoch, epoch, pendingChange,
      attemptVersion, previewBeforeMin, previewAfterMin,
      epochChangedDuringFlight, previewRejected, previewRetried,
      pausedSubmitTried, applyTried, orphanAppend, illegalApply, staleRetrySent
     >>

ApplyPendingChange ==
  /\ ~surfaceBusy
  /\ inFlight = "none"
  /\ applyTried' = TRUE
  /\ IF pendingChange = "pending" /\ ~changesPaused
     THEN
       /\ surfaceBusy' = TRUE
       /\ inFlight' = "apply"
       /\ inFlightEpoch' = epoch
       /\ illegalApply' = illegalApply
     ELSE
       /\ IF ApplyRequiresPendingOrMatchingRetry
          THEN UNCHANGED << surfaceBusy, inFlight, inFlightEpoch, illegalApply >>
          ELSE /\ illegalApply' = TRUE
               /\ UNCHANGED << surfaceBusy, inFlight, inFlightEpoch >>
  /\ UNCHANGED <<
      planVersion, libraryVersion, changesPaused, surfaceOpen, textRouting,
      epoch, pendingChange, attemptVersion, previewBeforeMin, previewAfterMin,
      epochChangedDuringFlight, previewRejected, previewRetried,
      pausedSubmitTried, orphanAppend, staleRetrySent
     >>

FinishApplySuccess ==
  /\ inFlight = "apply"
  /\ inFlight' = "none"
  /\ IF epoch = inFlightEpoch
     THEN
       /\ surfaceBusy' = FALSE
       /\ textRouting' = FALSE
       /\ pendingChange' = "applied"
       /\ planVersion' = 2
       /\ libraryVersion' = 2
     ELSE
       /\ surfaceBusy' = IF PlanChangeClearsBusyOnEpochChange THEN FALSE ELSE surfaceBusy
       /\ UNCHANGED << textRouting, pendingChange, planVersion, libraryVersion >>
  /\ UNCHANGED <<
      changesPaused, surfaceOpen, inFlightEpoch, epoch, attemptVersion,
      previewBeforeMin, previewAfterMin, epochChangedDuringFlight,
      previewRejected, previewRetried, pausedSubmitTried, applyTried,
      orphanAppend, illegalApply, staleRetrySent
     >>

Done ==
  /\ inFlight = "none"
  /\ pendingChange \in {"applied", "cancelled"}
  /\ UNCHANGED vars

Next ==
  \/ SyncBecomesStale
  \/ OpenPlanChangeFromCalendar
  \/ ClosePlanChange
  \/ SubmitTextWhilePaused
  \/ StartChoicePreview
  \/ RetryChoicePreview
  \/ ChatTurnStartsDuringFlight
  \/ FinishChoicePreviewSuccess
  \/ FinishChoicePreviewRejected
  \/ FinishChoicePreviewTransportError
  \/ ApplyPendingChange
  \/ FinishApplySuccess
  \/ Done

Spec == Init /\ [][Next]_vars

\* --- Invariants (rules) ---

FlexibleChoicePreservesPlanTotals ==
  (pendingChange = "pending") => (previewBeforeMin = previewAfterMin)

PlanChangeBusyAlwaysSettles ==
  (inFlight = "none") => ~surfaceBusy

TextRoutingMatchesVisibleCancelBar ==
  (inFlight = "none" /\ textRouting) => (surfaceOpen \/ pendingChange = "pending")

PreviewRetryUsesFreshVersionAfterRefresh ==
  ~staleRetrySent

PausedOrInvalidTextNeverAppendsOrphanMessage ==
  ~orphanAppend

ApplyNeverFiresWithoutPendingOrRetry ==
  ~illegalApply

\* --- Reachability witnesses (each must fail) ---

WitnessChoicePreviewed == pendingChange /= "pending"
WitnessEpochBumpedDuringFlight == ~epochChangedDuringFlight
WitnessPreviewRejected == ~previewRejected
WitnessPreviewRetried == ~previewRetried
WitnessPausedSubmitTried == ~pausedSubmitTried
WitnessApplyTried == ~applyTried
===============================================================================
