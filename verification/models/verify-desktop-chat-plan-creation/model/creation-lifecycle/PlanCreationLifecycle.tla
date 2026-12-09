------------------------ MODULE PlanCreationLifecycle -------------------------
EXTENDS Naturals

CONSTANTS
  InstallNullInvalidatesOpenActivate,
  StartClearsCommandIdOnReceiveOrDiscard,
  SlashPlanChecksCreationBlocksWorkAndCheck,
  OpenActivateRequiresNonEmptyDraft,
  ConfirmActivateChecksOutputFingerprint,
  PlanCreationStartsOnCanType

VARIABLES
  canDrain,
  serverStatus,
  serverDraft,
  serverFingerprint,
  uiModel,
  uiDraft,
  uiFingerprint,
  confirmation,
  openActivateInFlight,
  startCmdCached,
  startCmdReplayed,
  changeCheckPending,
  zombieResurrected,
  ghostActivateOpened,
  slashPlanBypassedLock,
  emptyDraftActivated,
  driftedDraftActivated,
  emptyActivateTried,
  driftActivateTried,
  slashPlanTried,
  discardedOnce,
  startedWithoutAi,
  startBlockedWithoutAi

vars == <<
  canDrain, serverStatus, serverDraft, serverFingerprint, uiModel, uiDraft,
  uiFingerprint, confirmation, openActivateInFlight, startCmdCached,
  startCmdReplayed, changeCheckPending, zombieResurrected,
  ghostActivateOpened, slashPlanBypassedLock, emptyDraftActivated,
  driftedDraftActivated, emptyActivateTried, driftActivateTried,
  slashPlanTried, discardedOnce, startedWithoutAi, startBlockedWithoutAi
>>

TypeOK ==
  /\ canDrain \in BOOLEAN
  /\ serverStatus \in {"none", "in-progress", "draft", "discarded", "activated"}
  /\ serverDraft \in {"none", "empty", "valid"}
  /\ serverFingerprint \in 0..2
  /\ uiModel \in {"none", "in-progress", "draft"}
  /\ uiDraft \in {"none", "empty", "valid"}
  /\ uiFingerprint \in 0..2
  /\ confirmation \in {"none", "discard", "activate"}
  /\ openActivateInFlight \in BOOLEAN
  /\ startCmdCached \in BOOLEAN
  /\ startCmdReplayed \in BOOLEAN
  /\ changeCheckPending \in BOOLEAN
  /\ zombieResurrected \in BOOLEAN
  /\ ghostActivateOpened \in BOOLEAN
  /\ slashPlanBypassedLock \in BOOLEAN
  /\ emptyDraftActivated \in BOOLEAN
  /\ driftedDraftActivated \in BOOLEAN
  /\ emptyActivateTried \in BOOLEAN
  /\ driftActivateTried \in BOOLEAN
  /\ slashPlanTried \in BOOLEAN
  /\ discardedOnce \in BOOLEAN
  /\ startedWithoutAi \in BOOLEAN
  /\ startBlockedWithoutAi \in BOOLEAN

Init ==
  /\ canDrain = FALSE
  /\ serverStatus = "none"
  /\ serverDraft = "none"
  /\ serverFingerprint = 0
  /\ uiModel = "none"
  /\ uiDraft = "none"
  /\ uiFingerprint = 0
  /\ confirmation = "none"
  /\ openActivateInFlight = FALSE
  /\ startCmdCached = FALSE
  /\ startCmdReplayed = FALSE
  /\ changeCheckPending = FALSE
  /\ zombieResurrected = FALSE
  /\ ghostActivateOpened = FALSE
  /\ slashPlanBypassedLock = FALSE
  /\ emptyDraftActivated = FALSE
  /\ driftedDraftActivated = FALSE
  /\ emptyActivateTried = FALSE
  /\ driftActivateTried = FALSE
  /\ slashPlanTried = FALSE
  /\ discardedOnce = FALSE
  /\ startedWithoutAi = FALSE
  /\ startBlockedWithoutAi = FALSE

OnboardingBecomesReady ==
  /\ ~canDrain
  /\ canDrain' = TRUE
  /\ UNCHANGED <<
      serverStatus, serverDraft, serverFingerprint, uiModel, uiDraft,
      uiFingerprint, confirmation, openActivateInFlight, startCmdCached,
      startCmdReplayed, changeCheckPending, zombieResurrected,
      ghostActivateOpened, slashPlanBypassedLock, emptyDraftActivated,
      driftedDraftActivated, emptyActivateTried, driftActivateTried,
      slashPlanTried, discardedOnce, startedWithoutAi, startBlockedWithoutAi
     >>

OnboardingLosesProvider ==
  /\ canDrain
  /\ canDrain' = FALSE
  /\ UNCHANGED <<
      serverStatus, serverDraft, serverFingerprint, uiModel, uiDraft,
      uiFingerprint, confirmation, openActivateInFlight, startCmdCached,
      startCmdReplayed, changeCheckPending, zombieResurrected,
      ghostActivateOpened, slashPlanBypassedLock, emptyDraftActivated,
      driftedDraftActivated, emptyActivateTried, driftActivateTried,
      slashPlanTried, discardedOnce, startedWithoutAi, startBlockedWithoutAi
     >>

StartPlanCreationClean ==
  /\ serverStatus = "none"
  /\ uiModel = "none"
  /\ ~startCmdCached
  /\ IF canDrain \/ PlanCreationStartsOnCanType
     THEN
       /\ serverStatus' = "in-progress"
       /\ uiModel' = "in-progress"
       /\ startedWithoutAi' = (startedWithoutAi \/ ~canDrain)
       /\ UNCHANGED startBlockedWithoutAi
     ELSE
       /\ startBlockedWithoutAi' = TRUE
       /\ UNCHANGED << serverStatus, uiModel, startedWithoutAi >>
  /\ UNCHANGED <<
      canDrain, serverDraft, serverFingerprint, uiDraft, uiFingerprint, confirmation,
      openActivateInFlight, startCmdCached, startCmdReplayed,
      changeCheckPending, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried, discardedOnce
     >>

StartPlanCreationTransportDrop ==
  /\ serverStatus = "none"
  /\ uiModel = "none"
  /\ ~startCmdCached
  /\ (canDrain \/ PlanCreationStartsOnCanType)
  /\ serverStatus' = "in-progress"
  /\ startCmdCached' = TRUE
  /\ UNCHANGED <<
      canDrain, serverDraft, serverFingerprint, uiModel, uiDraft, uiFingerprint,
      confirmation, openActivateInFlight, startCmdReplayed,
      changeCheckPending, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

ReceiveServerCreation ==
  /\ serverStatus \in {"in-progress", "draft"}
  /\ uiModel = "none"
  /\ uiModel' = serverStatus
  /\ uiDraft' = serverDraft
  /\ uiFingerprint' = serverFingerprint
  /\ startCmdCached' =
       IF StartClearsCommandIdOnReceiveOrDiscard THEN FALSE ELSE startCmdCached
  /\ UNCHANGED <<
      canDrain, serverStatus, serverDraft, serverFingerprint, confirmation,
      openActivateInFlight, startCmdReplayed, changeCheckPending,
      zombieResurrected, ghostActivateOpened, slashPlanBypassedLock,
      emptyDraftActivated, driftedDraftActivated, emptyActivateTried,
      driftActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

CompleteInputsToEmptyDraft ==
  /\ serverStatus = "in-progress"
  /\ uiModel = "in-progress"
  /\ serverStatus' = "draft"
  /\ serverDraft' = "empty"
  /\ serverFingerprint' = 1
  /\ uiModel' = "draft"
  /\ uiDraft' = "empty"
  /\ uiFingerprint' = 1
  /\ UNCHANGED <<
      canDrain, confirmation, openActivateInFlight, startCmdCached, startCmdReplayed,
      changeCheckPending, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

CompleteInputsToValidDraft ==
  /\ serverStatus = "in-progress"
  /\ uiModel = "in-progress"
  /\ serverStatus' = "draft"
  /\ serverDraft' = "valid"
  /\ serverFingerprint' = 1
  /\ uiModel' = "draft"
  /\ uiDraft' = "valid"
  /\ uiFingerprint' = 1
  /\ UNCHANGED <<
      canDrain, confirmation, openActivateInFlight, startCmdCached, startCmdReplayed,
      changeCheckPending, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

TryActivateEmptyDraft ==
  /\ uiModel = "draft"
  /\ uiDraft = "empty"
  /\ confirmation = "none"
  /\ ~openActivateInFlight
  /\ emptyActivateTried' = TRUE
  /\ IF OpenActivateRequiresNonEmptyDraft
     THEN UNCHANGED << emptyDraftActivated, confirmation >>
     ELSE /\ emptyDraftActivated' = TRUE
          /\ confirmation' = "activate"
  /\ UNCHANGED <<
      canDrain, serverStatus, serverDraft, serverFingerprint, uiModel, uiDraft,
      uiFingerprint, openActivateInFlight, startCmdCached, startCmdReplayed,
      changeCheckPending, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, driftedDraftActivated, driftActivateTried,
      slashPlanTried, discardedOnce, startedWithoutAi, startBlockedWithoutAi
     >>

BeginOpenActivate ==
  /\ uiModel = "draft"
  /\ uiDraft = "valid"
  /\ confirmation = "none"
  /\ ~openActivateInFlight
  /\ openActivateInFlight' = TRUE
  /\ UNCHANGED <<
      canDrain, serverStatus, serverDraft, serverFingerprint, uiModel, uiDraft,
      uiFingerprint, confirmation, startCmdCached, startCmdReplayed,
      changeCheckPending, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

BackgroundSyncReceivesNull ==
  /\ openActivateInFlight
  /\ serverStatus' = "discarded"
  /\ serverDraft' = "none"
  /\ uiModel' = "none"
  /\ uiDraft' = "none"
  /\ uiFingerprint' = 0
  /\ confirmation' = "none"
  /\ discardedOnce' = TRUE
  /\ startCmdCached' =
       IF StartClearsCommandIdOnReceiveOrDiscard THEN FALSE ELSE startCmdCached
  /\ UNCHANGED <<
      canDrain, serverFingerprint, openActivateInFlight, startCmdReplayed, changeCheckPending,
      zombieResurrected, ghostActivateOpened, slashPlanBypassedLock,
      emptyDraftActivated, driftedDraftActivated, emptyActivateTried,
      driftActivateTried, slashPlanTried, startedWithoutAi, startBlockedWithoutAi
     >>

FinishOpenActivate ==
  /\ openActivateInFlight
  /\ openActivateInFlight' = FALSE
  /\ IF InstallNullInvalidatesOpenActivate /\ (uiModel = "none" \/ uiDraft /= "valid")
     THEN UNCHANGED << confirmation, ghostActivateOpened >>
     ELSE /\ confirmation' = "activate"
          /\ ghostActivateOpened' = (uiModel = "none" \/ uiDraft /= "valid")
  /\ UNCHANGED <<
      canDrain, serverStatus, serverDraft, serverFingerprint, uiModel, uiDraft,
      uiFingerprint, startCmdCached, startCmdReplayed, changeCheckPending,
      zombieResurrected, slashPlanBypassedLock, emptyDraftActivated,
      driftedDraftActivated, emptyActivateTried, driftActivateTried,
      slashPlanTried, discardedOnce, startedWithoutAi, startBlockedWithoutAi
     >>

ServerDraftDriftsBeforeConfirm ==
  /\ confirmation = "activate"
  /\ serverStatus = "draft"
  /\ serverFingerprint = 1
  /\ serverFingerprint' = 2
  /\ UNCHANGED <<
      canDrain, serverStatus, serverDraft, uiModel, uiDraft, uiFingerprint,
      confirmation, openActivateInFlight, startCmdCached, startCmdReplayed,
      changeCheckPending, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

ConfirmActivate ==
  /\ confirmation = "activate"
  /\ uiModel = "draft"
  /\ uiDraft = "valid"
  /\ serverStatus = "draft"
  /\ IF serverFingerprint = uiFingerprint
     THEN
       /\ serverStatus' = "activated"
       /\ uiModel' = "none"
       /\ uiDraft' = "none"
       /\ confirmation' = "none"
       /\ UNCHANGED << driftActivateTried, driftedDraftActivated, uiFingerprint >>
     ELSE
       /\ driftActivateTried' = TRUE
       /\ IF ConfirmActivateChecksOutputFingerprint
          THEN
            /\ confirmation' = "none"
            /\ uiFingerprint' = serverFingerprint
            /\ UNCHANGED << serverStatus, uiModel, uiDraft, driftedDraftActivated >>
          ELSE
            /\ serverStatus' = "activated"
            /\ uiModel' = "none"
            /\ uiDraft' = "none"
            /\ confirmation' = "none"
            /\ driftedDraftActivated' = TRUE
            /\ UNCHANGED uiFingerprint
  /\ UNCHANGED <<
      canDrain, serverDraft, serverFingerprint, openActivateInFlight, startCmdCached,
      startCmdReplayed, changeCheckPending, zombieResurrected,
      ghostActivateOpened, slashPlanBypassedLock, emptyDraftActivated,
      emptyActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

OpenAndConfirmDiscard ==
  /\ uiModel \in {"in-progress", "draft"}
  /\ confirmation = "none"
  /\ ~openActivateInFlight
  /\ serverStatus' = "discarded"
  /\ serverDraft' = "none"
  /\ uiModel' = "none"
  /\ uiDraft' = "none"
  /\ uiFingerprint' = 0
  /\ discardedOnce' = TRUE
  /\ startCmdCached' =
       IF StartClearsCommandIdOnReceiveOrDiscard THEN FALSE ELSE startCmdCached
  /\ UNCHANGED <<
      canDrain, serverFingerprint, confirmation, openActivateInFlight, startCmdReplayed,
      changeCheckPending, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried,
      startedWithoutAi, startBlockedWithoutAi
     >>

StartPlanCreationAgainAfterDiscard ==
  /\ serverStatus = "discarded"
  /\ uiModel = "none"
  /\ confirmation = "none"
  /\ ~openActivateInFlight
  /\ ~startCmdReplayed
  /\ (canDrain \/ PlanCreationStartsOnCanType)
  /\ startCmdReplayed' = TRUE
  /\ IF startCmdCached /\ ~StartClearsCommandIdOnReceiveOrDiscard
     THEN
       /\ uiModel' = "in-progress"
       /\ startCmdCached' = FALSE
       /\ zombieResurrected' = TRUE
       /\ UNCHANGED serverStatus
     ELSE
       /\ serverStatus' = "in-progress"
       /\ uiModel' = "in-progress"
       /\ startCmdCached' = FALSE
       /\ UNCHANGED zombieResurrected
  /\ UNCHANGED <<
      canDrain, serverDraft, serverFingerprint, uiDraft, uiFingerprint, confirmation,
      openActivateInFlight, changeCheckPending, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

OpenPlanChangeCheck ==
  /\ ~changeCheckPending
  /\ uiModel = "none"
  /\ confirmation = "none"
  /\ changeCheckPending' = TRUE
  /\ UNCHANGED <<
      canDrain, serverStatus, serverDraft, serverFingerprint, uiModel, uiDraft,
      uiFingerprint, confirmation, openActivateInFlight, startCmdCached,
      startCmdReplayed, zombieResurrected, ghostActivateOpened,
      slashPlanBypassedLock, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, slashPlanTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

SubmitSlashPlan ==
  /\ ~slashPlanTried
  /\ (confirmation /= "none" \/ changeCheckPending)
  /\ slashPlanTried' = TRUE
  /\ IF SlashPlanChecksCreationBlocksWorkAndCheck
     THEN UNCHANGED slashPlanBypassedLock
     ELSE slashPlanBypassedLock' = TRUE
  /\ UNCHANGED <<
      canDrain, serverStatus, serverDraft, serverFingerprint, uiModel, uiDraft,
      uiFingerprint, confirmation, openActivateInFlight, startCmdCached,
      startCmdReplayed, changeCheckPending, zombieResurrected,
      ghostActivateOpened, emptyDraftActivated, driftedDraftActivated,
      emptyActivateTried, driftActivateTried, discardedOnce,
      startedWithoutAi, startBlockedWithoutAi
     >>

Done ==
  /\ serverStatus \in {"activated", "discarded"}
  /\ uiModel = "none"
  /\ ~openActivateInFlight
  /\ UNCHANGED vars

Next ==
  \/ OnboardingBecomesReady
  \/ OnboardingLosesProvider
  \/ StartPlanCreationClean
  \/ StartPlanCreationTransportDrop
  \/ ReceiveServerCreation
  \/ CompleteInputsToEmptyDraft
  \/ CompleteInputsToValidDraft
  \/ TryActivateEmptyDraft
  \/ BeginOpenActivate
  \/ BackgroundSyncReceivesNull
  \/ FinishOpenActivate
  \/ ServerDraftDriftsBeforeConfirm
  \/ ConfirmActivate
  \/ OpenAndConfirmDiscard
  \/ StartPlanCreationAgainAfterDiscard
  \/ OpenPlanChangeCheck
  \/ SubmitSlashPlan
  \/ Done

Spec == Init /\ [][Next]_vars

\* --- Invariants (rules) ---

ActivateDialogNeverOpensWithoutDraft ==
  ~ghostActivateOpened

DiscardedCreationNeverResurrectedByStartReplay ==
  ~zombieResurrected

SlashPlanRespectsModalAndChangeCheckLocks ==
  ~slashPlanBypassedLock

EmptyDraftNeverActivates ==
  ~emptyDraftActivated

DriftedDraftRequiresFreshReview ==
  ~driftedDraftActivated

PlanCreationStartsWithoutAiSetup ==
  ~startBlockedWithoutAi

\* --- Reachability witnesses (each must fail) ---

WitnessBackgroundNullDuringOpenActivate == ~(openActivateInFlight /\ serverStatus = "discarded")
WitnessStartReplayedAfterDiscard == ~startCmdReplayed
WitnessSlashPlanTriedUnderLock == ~slashPlanTried
WitnessEmptyActivateTried == ~emptyActivateTried
WitnessDriftActivateTried == ~driftActivateTried
WitnessStartedWithoutAi == ~startedWithoutAi
===============================================================================
