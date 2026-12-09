------------------------- MODULE RendererTurnQueue -------------------------
(*
 * Desktop Chat renderer turn lifecycle, split boot readiness (canType vs canDrain),
 * queue probe lifecycle, queue drain, stop/interrupt recovery, and cross-subsystem
 * modal/decision locking.
 *
 * Mirrors:
 *   apps/desktop-renderer/src/boot.ts
 *     - bootRenderer() chatController.start(), disposeSetupReadiness, onLifecycle
 *   apps/desktop-renderer/src/state/onboarding-slice.ts
 *     - canType(), setupReady()
 *   apps/desktop-renderer/src/chat/controller.ts
 *     - start(), resume(), submit(), removeQueued()
 *     - run(), canDrainState(), drain(), queueRunBlocked()
 *     - runQueuedCommand(), retryQueuedTurn(), retryInterrupted(), discardRetry()
 *     - continueDecision()
 *   apps/desktop-renderer/src/ui/chat/QueuedMessages.tsx
 *     - Run (setupReady) vs Remove (canType)
 *   apps/desktop-renderer/src/ui/chat/Notice.tsx
 *     - RetryBar (setupReady) vs DiscardRetryButton (canType)
 *   apps/desktop-renderer/src/ui/chat/Transcript.tsx
 *     - FailedAthleteLine Retry (setupReady) vs Discard (canType)
 *   apps/desktop-renderer/src/turn-state.ts
 *     - reduceChatState() ("submit", "interrupt", "complete", "fail", "queue-snapshot")
 *)
EXTENDS Naturals

CONSTANTS
  RetryInterruptedChecksDecisionMutationAndRetryRequired, \* Finding TQ-1 (FALSE in current code)
  ManualQueueAndDecisionCheckActiveTask,                  \* Finding TQ-2 (FALSE in current code)
  DiscardRetryChecksDecisionAndCreationLocks,             \* Finding TQ-3 (FALSE in current code)
  AutoDrainSkipsRestoredSlashCommand,                     \* Holding guard (TRUE in current code)
  QueueSnapshotRejectsStaleRevision,                      \* Holding guard (TRUE in current code)
  StartRunsOnCanType,                                     \* Holding guard (TRUE in current code)
  SubmitAndRemoveUseCanType,                              \* Holding guard (TRUE in current code)
  DrainAndManualRunRequireCanDrain,                       \* Holding guard (TRUE in current code)
  RetryButtonsDisableWithoutCanDrain,                     \* Holding guard (TRUE in current code)
  SetupReadyRequiresCanType,                              \* Holding guard (TRUE in current code)
  BootSubscribesReadinessAndRecoversOnReady               \* Holding guard (TRUE in current code)

VARIABLES
  status,                         \* "idle" | "streaming" | "interrupted"
  activeTaskInFlight,             \* BOOLEAN: true during RPC AND finally { await refreshTrainingContext() }
  decisionBlocked,                \* BOOLEAN: decisionBlocksWork() is true
  planCreationBlocked,            \* BOOLEAN: planCreationFlow.blocksWork() is true
  queueMutationInFlight,          \* BOOLEAN: queueMutationCount > 0
  retryRequired,                  \* BOOLEAN: state.retryRequired != null
  queuedHeadKind,                 \* "none" | "ordinary" | "restored_cmd"
  queueRevision,                  \* 0..1 (1 represents an advanced revision; stale 0 snapshot tests rewind)
  retryPending,                   \* BOOLEAN: queuedRetry awaiting currentTask.then(...)
  canType,                        \* BOOLEAN: canType(state) = languageDone(state)
  canDrain,                       \* BOOLEAN: setupReady(state)
  queueProbe,                     \* "idle" | "loading" | "loaded" | "failed"
  didCleanDiscardRetry,           \* BOOLEAN: witness for clean discardRetry
  didRemoveQueuedWithoutAi,       \* BOOLEAN: witness for removing queued message without AI
  violatedRetryInterruptedGuard,  \* BOOLEAN: TQ-1 violated
  concurrentActiveTasks,          \* BOOLEAN: TQ-2 violated (second turn starts while activeTaskInFlight)
  violatedDiscardRetryGuard,      \* BOOLEAN: TQ-3 violated
  ranRestoredSlashCommandAuto,    \* BOOLEAN: holding guard violated
  rewoundQueueRevision,           \* BOOLEAN: holding guard violated
  calledModelWithoutCanDrain,     \* BOOLEAN: holding guard violated
  queueBlockedWithoutAi,          \* BOOLEAN: holding guard violated
  retryClickSilentlyDropped       \* BOOLEAN: holding guard violated

vars == <<
  status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
  queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
  retryPending, canType, canDrain, queueProbe,
  didCleanDiscardRetry, didRemoveQueuedWithoutAi,
  violatedRetryInterruptedGuard, concurrentActiveTasks,
  violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision,
  calledModelWithoutCanDrain, queueBlockedWithoutAi, retryClickSilentlyDropped
>>

coreTurnVars == <<
  status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
  queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision, retryPending
>>

bootVars == <<canType, canDrain, queueProbe>>

witnessVars == <<didCleanDiscardRetry, didRemoveQueuedWithoutAi>>

legacyFaultVars == <<
  violatedRetryInterruptedGuard, concurrentActiveTasks,
  violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision
>>

readinessFaultVars == <<
  calledModelWithoutCanDrain, queueBlockedWithoutAi, retryClickSilentlyDropped
>>

TypeOK ==
  /\ status \in {"idle", "streaming", "interrupted"}
  /\ activeTaskInFlight \in BOOLEAN
  /\ decisionBlocked \in BOOLEAN
  /\ planCreationBlocked \in BOOLEAN
  /\ queueMutationInFlight \in BOOLEAN
  /\ retryRequired \in BOOLEAN
  /\ queuedHeadKind \in {"none", "ordinary", "restored_cmd"}
  /\ queueRevision \in {0, 1}
  /\ retryPending \in BOOLEAN
  /\ canType \in BOOLEAN
  /\ canDrain \in BOOLEAN
  /\ queueProbe \in {"idle", "loading", "loaded", "failed"}
  /\ didCleanDiscardRetry \in BOOLEAN
  /\ didRemoveQueuedWithoutAi \in BOOLEAN
  /\ violatedRetryInterruptedGuard \in BOOLEAN
  /\ concurrentActiveTasks \in BOOLEAN
  /\ violatedDiscardRetryGuard \in BOOLEAN
  /\ ranRestoredSlashCommandAuto \in BOOLEAN
  /\ rewoundQueueRevision \in BOOLEAN
  /\ calledModelWithoutCanDrain \in BOOLEAN
  /\ queueBlockedWithoutAi \in BOOLEAN
  /\ retryClickSilentlyDropped \in BOOLEAN

Init ==
  /\ status = "idle"
  /\ activeTaskInFlight = FALSE
  /\ decisionBlocked = FALSE
  /\ planCreationBlocked = FALSE
  /\ queueMutationInFlight = FALSE
  /\ retryRequired = FALSE
  /\ queuedHeadKind = "none"
  /\ queueRevision = 0
  /\ retryPending = FALSE
  /\ canType = FALSE
  /\ canDrain = FALSE
  /\ queueProbe = "idle"
  /\ didCleanDiscardRetry = FALSE
  /\ didRemoveQueuedWithoutAi = FALSE
  /\ violatedRetryInterruptedGuard = FALSE
  /\ concurrentActiveTasks = FALSE
  /\ violatedDiscardRetryGuard = FALSE
  /\ ranRestoredSlashCommandAuto = FALSE
  /\ rewoundQueueRevision = FALSE
  /\ calledModelWithoutCanDrain = FALSE
  /\ queueBlockedWithoutAi = FALSE
  /\ retryClickSilentlyDropped = FALSE

\* --- Split boot readiness & queue probe lifecycle ---

LanguageGateCompletes ==
  /\ ~canType
  /\ canType' = TRUE
  /\ UNCHANGED <<coreTurnVars, canDrain, queueProbe, witnessVars, legacyFaultVars, readinessFaultVars>>

\* boot.ts calls chatController.start() at boot (when language is already ready)
\* or from disposeSetupReadiness when canType transitions FALSE -> TRUE.
StartChatProbes ==
  /\ queueProbe = "idle"
  /\ canType
  /\ IF BootSubscribesReadinessAndRecoversOnReady /\ (StartRunsOnCanType \/ canDrain)
       THEN /\ queueProbe' = "loading"
            /\ UNCHANGED queueBlockedWithoutAi
       ELSE /\ queueBlockedWithoutAi' = TRUE
            /\ UNCHANGED queueProbe
  /\ UNCHANGED <<coreTurnVars, canType, canDrain, witnessVars, legacyFaultVars,
                 calledModelWithoutCanDrain, retryClickSilentlyDropped>>

QueueProbeSucceeds ==
  /\ queueProbe = "loading"
  /\ queueProbe' = "loaded"
  /\ UNCHANGED <<coreTurnVars, canType, canDrain, witnessVars, legacyFaultVars, readinessFaultVars>>

QueueProbeFails ==
  /\ queueProbe = "loading"
  /\ queueProbe' = "failed"
  /\ UNCHANGED <<coreTurnVars, canType, canDrain, witnessVars, legacyFaultVars, readinessFaultVars>>

\* boot.ts onLifecycle: enduragent-lifecycle "ready" calls chatController.start() to retry failed probes.
DaemonLifecycleReady ==
  /\ queueProbe = "failed"
  /\ canType
  /\ IF BootSubscribesReadinessAndRecoversOnReady /\ (StartRunsOnCanType \/ canDrain)
       THEN /\ queueProbe' = "loading"
            /\ UNCHANGED queueBlockedWithoutAi
       ELSE /\ queueBlockedWithoutAi' = TRUE
            /\ UNCHANGED queueProbe
  /\ UNCHANGED <<coreTurnVars, canType, canDrain, witnessVars, legacyFaultVars,
                 calledModelWithoutCanDrain, retryClickSilentlyDropped>>

\* onboarding.open() / AI setup sets setupReady(state) = TRUE; boot.ts calls chatController.resume().
OnboardingBecomesReady ==
  /\ ~canDrain
  /\ (SetupReadyRequiresCanType => canType)
  /\ canDrain' = TRUE
  /\ queueProbe' =
       IF BootSubscribesReadinessAndRecoversOnReady
            /\ queueProbe \in {"idle", "failed"}
            /\ (StartRunsOnCanType => canType)
         THEN "loading"
         ELSE queueProbe
  /\ UNCHANGED <<coreTurnVars, canType, witnessVars, legacyFaultVars, readinessFaultVars>>

\* Provider removed or credential needs repair; setupReady(state) flips back to FALSE.
OnboardingLosesProvider ==
  /\ canDrain
  /\ canDrain' = FALSE
  /\ UNCHANGED <<coreTurnVars, canType, queueProbe, witnessVars, legacyFaultVars, readinessFaultVars>>

\* --- Queue submissions, removal, and environment locks ---

EnqueueOrdinaryMessage ==
  /\ queueProbe = "loaded"
  /\ canType
  /\ (~SubmitAndRemoveUseCanType => canDrain)
  /\ queuedHeadKind = "none"
  /\ queuedHeadKind' = "ordinary"
  /\ queueRevision' = 1
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, retryPending,
                 bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

RestoreSlashCommandInQueue ==
  /\ queueProbe = "loaded"
  /\ queuedHeadKind = "none"
  /\ queuedHeadKind' = "restored_cmd"
  /\ queueRevision' = 1
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, retryPending,
                 bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

\* QueuedMessages.tsx Remove button -> controller.removeQueued()
RemoveQueuedMessage ==
  /\ queueProbe = "loaded"
  /\ canType
  /\ ~queueMutationInFlight
  /\ queuedHeadKind # "none"
  /\ IF SubmitAndRemoveUseCanType \/ canDrain
       THEN /\ queuedHeadKind' = "none"
            /\ didRemoveQueuedWithoutAi' = (didRemoveQueuedWithoutAi \/ ~canDrain)
            /\ UNCHANGED queueBlockedWithoutAi
       ELSE /\ queueBlockedWithoutAi' = TRUE
            /\ UNCHANGED <<queuedHeadKind, didRemoveQueuedWithoutAi>>
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queueRevision, retryPending,
                 bootVars, didCleanDiscardRetry, legacyFaultVars,
                 calledModelWithoutCanDrain, retryClickSilentlyDropped>>

ToggleDecisionBlocked ==
  /\ queueProbe = "loaded"
  /\ status # "streaming"
  /\ decisionBlocked' = ~decisionBlocked
  /\ UNCHANGED <<status, activeTaskInFlight, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

TogglePlanCreationBlocked ==
  /\ queueProbe = "loaded"
  /\ status # "streaming"
  /\ planCreationBlocked' = ~planCreationBlocked
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

ToggleQueueMutation ==
  /\ queueProbe = "loaded"
  /\ queueMutationInFlight' = ~queueMutationInFlight
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 retryRequired, queuedHeadKind, queueRevision, retryPending,
                 bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

\* --- Turn execution, draining, and recovery ---

\* Auto-drain (canDrainState + drain)
AutoDrainTick ==
  /\ queueProbe = "loaded"
  /\ status = "idle"
  /\ ~activeTaskInFlight
  /\ ~decisionBlocked
  /\ ~planCreationBlocked
  /\ ~queueMutationInFlight
  /\ ~retryRequired
  /\ queuedHeadKind # "none"
  /\ (DrainAndManualRunRequireCanDrain => canDrain)
  /\ (AutoDrainSkipsRestoredSlashCommand => queuedHeadKind = "ordinary")
  /\ status' = "streaming"
  /\ activeTaskInFlight' = TRUE
  /\ queuedHeadKind' = "none"
  /\ ranRestoredSlashCommandAuto' =
       (ranRestoredSlashCommandAuto \/ queuedHeadKind = "restored_cmd")
  /\ calledModelWithoutCanDrain' = (calledModelWithoutCanDrain \/ ~canDrain)
  /\ UNCHANGED <<decisionBlocked, planCreationBlocked, queueMutationInFlight,
                 retryRequired, queueRevision, retryPending, bootVars, witnessVars,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, rewoundQueueRevision,
                 queueBlockedWithoutAi, retryClickSilentlyDropped>>

\* Active turn finishes streaming and enters finally { await refreshTrainingContext() }
TurnStreamFinishesEnterFinally ==
  /\ status = "streaming"
  /\ activeTaskInFlight
  /\ status' = "idle"
  /\ UNCHANGED <<activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

\* Active turn is interrupted (disconnect / protocol error) and enters finally
TurnStreamInterruptedEnterFinally ==
  /\ status = "streaming"
  /\ activeTaskInFlight
  /\ status' = "interrupted"
  /\ UNCHANGED <<activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

\* Active turn's finally block completes and clears activeTask = undefined
TurnFinallyFinishes ==
  /\ activeTaskInFlight
  /\ status # "streaming"
  /\ activeTaskInFlight' = FALSE
  /\ UNCHANGED <<status, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

\* Queue snapshot arrives with retryRequired claim (e.g. from catch getChatQueue or daemon reconcile)
ReceiveRecoveryClaimSnapshot ==
  /\ queueProbe = "loaded"
  /\ ~retryRequired
  /\ retryRequired' = TRUE
  /\ queueRevision' = 1
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, queuedHeadKind, retryPending,
                 bootVars, witnessVars, legacyFaultVars, readinessFaultVars>>

\* Stale queue snapshot (revision 0) arrives while streaming at revision 1
ReceiveStaleQueueSnapshot ==
  /\ queueRevision = 1
  /\ status = "streaming"
  /\ ~QueueSnapshotRejectsStaleRevision
  /\ queueRevision' = 0
  /\ rewoundQueueRevision' = TRUE
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, retryPending,
                 bootVars, witnessVars,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto,
                 readinessFaultVars>>

\* TQ-2: Manual runQueuedCommand / retryQueuedTurn / continueDecision checks state.status
\* but NOT activeTask !== undefined, allowing overlap while prior turn awaits refreshTrainingContext()
ManualStartTurnWhileIdle ==
  /\ queueProbe = "loaded"
  /\ status = "idle"
  /\ ~decisionBlocked
  /\ ~planCreationBlocked
  /\ ~queueMutationInFlight
  /\ (queuedHeadKind = "restored_cmd" \/ retryRequired)
  /\ (DrainAndManualRunRequireCanDrain => canDrain)
  /\ (ManualQueueAndDecisionCheckActiveTask => ~activeTaskInFlight)
  /\ status' = "streaming"
  /\ activeTaskInFlight' = TRUE
  /\ concurrentActiveTasks' = (concurrentActiveTasks \/ activeTaskInFlight)
  /\ calledModelWithoutCanDrain' = (calledModelWithoutCanDrain \/ ~canDrain)
  /\ queuedHeadKind' = IF queuedHeadKind = "restored_cmd" THEN "none" ELSE queuedHeadKind
  /\ retryRequired' = IF queuedHeadKind = "restored_cmd" THEN retryRequired ELSE FALSE
  /\ UNCHANGED <<decisionBlocked, planCreationBlocked, queueMutationInFlight,
                 queueRevision, retryPending, bootVars, witnessVars,
                 violatedRetryInterruptedGuard, violatedDiscardRetryGuard,
                 ranRestoredSlashCommandAuto, rewoundQueueRevision,
                 queueBlockedWithoutAi, retryClickSilentlyDropped>>

\* TQ-1 (immediate): retryInterrupted() omits decisionBlocksWork() and queueMutationCount > 0
RetryInterruptedImmediate ==
  /\ queueProbe = "loaded"
  /\ status = "interrupted"
  /\ ~retryRequired
  /\ ~planCreationBlocked
  /\ ~activeTaskInFlight
  /\ (DrainAndManualRunRequireCanDrain => canDrain)
  /\ (RetryInterruptedChecksDecisionMutationAndRetryRequired =>
        (~decisionBlocked /\ ~queueMutationInFlight))
  /\ status' = "streaming"
  /\ activeTaskInFlight' = TRUE
  /\ retryPending' = FALSE
  /\ violatedRetryInterruptedGuard' =
       (violatedRetryInterruptedGuard \/ decisionBlocked \/ queueMutationInFlight)
  /\ calledModelWithoutCanDrain' = (calledModelWithoutCanDrain \/ ~canDrain)
  /\ UNCHANGED <<decisionBlocked, planCreationBlocked, queueMutationInFlight,
                 retryRequired, queuedHeadKind, queueRevision, bootVars, witnessVars,
                 concurrentActiveTasks, violatedDiscardRetryGuard,
                 ranRestoredSlashCommandAuto, rewoundQueueRevision,
                 queueBlockedWithoutAi, retryClickSilentlyDropped>>

\* TQ-1 (deferred): retryInterrupted() while activeTask is still in finally schedules currentTask.then(...)
ScheduleDeferredRetryInterrupted ==
  /\ queueProbe = "loaded"
  /\ status = "interrupted"
  /\ ~retryRequired
  /\ ~planCreationBlocked
  /\ activeTaskInFlight
  /\ ~retryPending
  /\ (DrainAndManualRunRequireCanDrain => canDrain)
  /\ (RetryInterruptedChecksDecisionMutationAndRetryRequired =>
        (~decisionBlocked /\ ~queueMutationInFlight))
  /\ retryPending' = TRUE
  /\ violatedRetryInterruptedGuard' =
       (violatedRetryInterruptedGuard \/ decisionBlocked \/ queueMutationInFlight)
  /\ calledModelWithoutCanDrain' = (calledModelWithoutCanDrain \/ ~canDrain)
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 bootVars, witnessVars,
                 concurrentActiveTasks, violatedDiscardRetryGuard,
                 ranRestoredSlashCommandAuto, rewoundQueueRevision,
                 queueBlockedWithoutAi, retryClickSilentlyDropped>>

\* TQ-1 (deferred callback): currentTask.then(...) omits state.retryRequired != null (and decision/mutation checks)
DeferredRetryInterruptedFires ==
  /\ retryPending
  /\ ~activeTaskInFlight
  /\ status = "interrupted"
  /\ ~planCreationBlocked
  /\ (DrainAndManualRunRequireCanDrain => canDrain)
  /\ (RetryInterruptedChecksDecisionMutationAndRetryRequired =>
        (~retryRequired /\ ~decisionBlocked /\ ~queueMutationInFlight))
  /\ status' = "streaming"
  /\ activeTaskInFlight' = TRUE
  /\ retryPending' = FALSE
  /\ violatedRetryInterruptedGuard' =
       (violatedRetryInterruptedGuard \/ retryRequired \/ decisionBlocked \/ queueMutationInFlight)
  /\ calledModelWithoutCanDrain' = (calledModelWithoutCanDrain \/ ~canDrain)
  /\ UNCHANGED <<decisionBlocked, planCreationBlocked, queueMutationInFlight,
                 retryRequired, queuedHeadKind, queueRevision, bootVars, witnessVars,
                 concurrentActiveTasks, violatedDiscardRetryGuard,
                 ranRestoredSlashCommandAuto, rewoundQueueRevision,
                 queueBlockedWithoutAi, retryClickSilentlyDropped>>

\* TQ-3: discardRetry() omits decisionBlocksWork() and planCreationFlow.blocksWork()
\* Discard is allowed on canType (without canDrain), matching Notice.tsx / Transcript.tsx.
DiscardRetry ==
  /\ queueProbe = "loaded"
  /\ canType
  /\ retryRequired
  /\ status # "streaming"
  /\ ~queueMutationInFlight
  /\ (DiscardRetryChecksDecisionAndCreationLocks =>
        (~decisionBlocked /\ ~planCreationBlocked))
  /\ retryRequired' = FALSE
  /\ retryPending' = FALSE
  /\ didCleanDiscardRetry' =
       (didCleanDiscardRetry \/ (~decisionBlocked /\ ~planCreationBlocked))
  /\ violatedDiscardRetryGuard' =
       (violatedDiscardRetryGuard \/ decisionBlocked \/ planCreationBlocked)
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, queuedHeadKind, queueRevision,
                 bootVars, didRemoveQueuedWithoutAi,
                 violatedRetryInterruptedGuard,
                 concurrentActiveTasks, ranRestoredSlashCommandAuto, rewoundQueueRevision,
                 readinessFaultVars>>

\* Notice.tsx RetryBar / Transcript.tsx FailedAthleteLine Retry button clicked while ~canDrain.
\* When RetryButtonsDisableWithoutCanDrain = TRUE, the UI disables the button so no click occurs.
\* When FALSE, the button is enabled while ~canDrain and the click is either silently dropped
\* (if controller checks canDrain) or launches a model turn without canDrain.
ClickRetryMessageButton ==
  /\ queueProbe = "loaded"
  /\ (status = "interrupted" \/ retryRequired)
  /\ status # "streaming"
  /\ ~canDrain
  /\ ~RetryButtonsDisableWithoutCanDrain
  /\ retryClickSilentlyDropped' =
       (retryClickSilentlyDropped \/ DrainAndManualRunRequireCanDrain)
  /\ calledModelWithoutCanDrain' =
       (calledModelWithoutCanDrain \/ ~DrainAndManualRunRequireCanDrain)
  /\ UNCHANGED <<coreTurnVars, bootVars, witnessVars, legacyFaultVars, queueBlockedWithoutAi>>

Next ==
  \/ LanguageGateCompletes
  \/ StartChatProbes
  \/ QueueProbeSucceeds
  \/ QueueProbeFails
  \/ DaemonLifecycleReady
  \/ OnboardingBecomesReady
  \/ OnboardingLosesProvider
  \/ EnqueueOrdinaryMessage
  \/ RestoreSlashCommandInQueue
  \/ RemoveQueuedMessage
  \/ ToggleDecisionBlocked
  \/ TogglePlanCreationBlocked
  \/ ToggleQueueMutation
  \/ AutoDrainTick
  \/ TurnStreamFinishesEnterFinally
  \/ TurnStreamInterruptedEnterFinally
  \/ TurnFinallyFinishes
  \/ ReceiveRecoveryClaimSnapshot
  \/ ReceiveStaleQueueSnapshot
  \/ ManualStartTurnWhileIdle
  \/ RetryInterruptedImmediate
  \/ ScheduleDeferredRetryInterrupted
  \/ DeferredRetryInterruptedFires
  \/ DiscardRetry
  \/ ClickRetryMessageButton

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
AutoDrainNeverRunsRestoredSlashCommand == ~ranRestoredSlashCommandAuto
StaleQueueSnapshotNeverRewindsState == ~rewoundQueueRevision
NeverDrainsOrCallsModelWithoutCanDrain == ~calledModelWithoutCanDrain
QueuedMessagesRemovableWithoutAi == ~queueBlockedWithoutAi
EnabledRetryMessageButtonNeverSilentlyDrops == ~retryClickSilentlyDropped
SetupReadyImpliesCanType == canDrain => canType

\* --- Finding invariants ---
RetryInterruptedRespectsLocksAndRecoveryClaim == ~violatedRetryInterruptedGuard
AtMostOneActiveTurnTaskAtATime == ~concurrentActiveTasks
DiscardRetryRespectsModalAndDecisionLocks == ~violatedDiscardRetryGuard

\* --- Witness invariants (each must be VIOLATED to prove reachability) ---
WitnessAutoDrain == ~(status = "streaming" /\ queuedHeadKind = "none" /\ activeTaskInFlight)
WitnessStaleQueueWindow == ~(queueRevision = 1 /\ status = "streaming")
WitnessQueuedWithoutCanDrain == ~(canType /\ ~canDrain /\ queueProbe = "loaded" /\ queuedHeadKind = "ordinary")
WitnessRemoveQueuedWithoutAi == ~didRemoveQueuedWithoutAi
WitnessRetryVisibleWithoutCanDrain ==
  ~(queueProbe = "loaded" /\ (status = "interrupted" \/ retryRequired) /\ status # "streaming" /\ ~canDrain)
WitnessSetupReadyWithCanType == ~(canDrain /\ canType)
WitnessRetryInterrupted == ~(retryPending /\ ~violatedRetryInterruptedGuard)
WitnessFinallyWindow == ~(status = "idle" /\ activeTaskInFlight)
WitnessCleanDiscardRetry == ~didCleanDiscardRetry
=============================================================================
