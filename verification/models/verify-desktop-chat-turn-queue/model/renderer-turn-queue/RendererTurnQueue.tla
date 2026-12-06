------------------------- MODULE RendererTurnQueue -------------------------
(*
 * Desktop Chat renderer turn lifecycle, queue drain, stop/interrupt recovery,
 * and cross-subsystem modal/decision locking.
 *
 * Mirrors:
 *   apps/desktop-renderer/src/chat/controller.ts
 *     - run(), canDrainState(), drain(), queueRunBlocked()
 *     - runQueuedCommand(), retryQueuedTurn(), retryInterrupted(), discardRetry()
 *     - continueDecision()
 *   apps/desktop-renderer/src/turn-state.ts
 *     - reduceChatState() ("submit", "interrupt", "complete", "fail", "queue-snapshot")
 *)
EXTENDS Naturals

CONSTANTS
  RetryInterruptedChecksDecisionMutationAndRetryRequired, \* Finding TQ-1 (FALSE in current code)
  ManualQueueAndDecisionCheckActiveTask,                  \* Finding TQ-2 (FALSE in current code)
  DiscardRetryChecksDecisionAndCreationLocks,             \* Finding TQ-3 (FALSE in current code)
  AutoDrainSkipsRestoredSlashCommand,                     \* Holding guard (TRUE in current code)
  QueueSnapshotRejectsStaleRevision                       \* Holding guard (TRUE in current code)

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
  didCleanDiscardRetry,           \* BOOLEAN: witness for clean discardRetry
  violatedRetryInterruptedGuard,  \* BOOLEAN: TQ-1 violated
  concurrentActiveTasks,          \* BOOLEAN: TQ-2 violated (second turn starts while activeTaskInFlight)
  violatedDiscardRetryGuard,      \* BOOLEAN: TQ-3 violated
  ranRestoredSlashCommandAuto,    \* BOOLEAN: holding guard 1 violated
  rewoundQueueRevision            \* BOOLEAN: holding guard 2 violated

vars == <<
  status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
  queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
  retryPending, didCleanDiscardRetry, violatedRetryInterruptedGuard,
  concurrentActiveTasks, violatedDiscardRetryGuard,
  ranRestoredSlashCommandAuto, rewoundQueueRevision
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
  /\ didCleanDiscardRetry \in BOOLEAN
  /\ violatedRetryInterruptedGuard \in BOOLEAN
  /\ concurrentActiveTasks \in BOOLEAN
  /\ violatedDiscardRetryGuard \in BOOLEAN
  /\ ranRestoredSlashCommandAuto \in BOOLEAN
  /\ rewoundQueueRevision \in BOOLEAN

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
  /\ didCleanDiscardRetry = FALSE
  /\ violatedRetryInterruptedGuard = FALSE
  /\ concurrentActiveTasks = FALSE
  /\ violatedDiscardRetryGuard = FALSE
  /\ ranRestoredSlashCommandAuto = FALSE
  /\ rewoundQueueRevision = FALSE

\* Environment toggles for queue head, locks, and background queue mutations
EnqueueOrdinaryMessage ==
  /\ queuedHeadKind = "none"
  /\ queuedHeadKind' = "ordinary"
  /\ queueRevision' = 1
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

RestoreSlashCommandInQueue ==
  /\ queuedHeadKind = "none"
  /\ queuedHeadKind' = "restored_cmd"
  /\ queueRevision' = 1
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

ToggleDecisionBlocked ==
  /\ status # "streaming"
  /\ decisionBlocked' = ~decisionBlocked
  /\ UNCHANGED <<status, activeTaskInFlight, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

TogglePlanCreationBlocked ==
  /\ status # "streaming"
  /\ planCreationBlocked' = ~planCreationBlocked
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

ToggleQueueMutation ==
  /\ queueMutationInFlight' = ~queueMutationInFlight
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 retryRequired, queuedHeadKind, queueRevision, retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* Auto-drain (canDrainState + drain)
AutoDrainTick ==
  /\ status = "idle"
  /\ ~activeTaskInFlight
  /\ ~decisionBlocked
  /\ ~planCreationBlocked
  /\ ~queueMutationInFlight
  /\ ~retryRequired
  /\ queuedHeadKind # "none"
  /\ (AutoDrainSkipsRestoredSlashCommand => queuedHeadKind = "ordinary")
  /\ status' = "streaming"
  /\ activeTaskInFlight' = TRUE
  /\ queuedHeadKind' = "none"
  /\ ranRestoredSlashCommandAuto' =
       (ranRestoredSlashCommandAuto \/ queuedHeadKind = "restored_cmd")
  /\ UNCHANGED <<decisionBlocked, planCreationBlocked, queueMutationInFlight,
                 retryRequired, queueRevision, retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, rewoundQueueRevision>>

\* Active turn finishes streaming and enters finally { await refreshTrainingContext() }
TurnStreamFinishesEnterFinally ==
  /\ status = "streaming"
  /\ activeTaskInFlight
  /\ status' = "idle"
  /\ UNCHANGED <<activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* Active turn is interrupted (disconnect / protocol error) and enters finally
TurnStreamInterruptedEnterFinally ==
  /\ status = "streaming"
  /\ activeTaskInFlight
  /\ status' = "interrupted"
  /\ UNCHANGED <<activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* Active turn's finally block completes and clears activeTask = undefined
TurnFinallyFinishes ==
  /\ activeTaskInFlight
  /\ status # "streaming"
  /\ activeTaskInFlight' = FALSE
  /\ UNCHANGED <<status, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* Queue snapshot arrives with retryRequired claim (e.g. from catch getChatQueue or daemon reconcile)
ReceiveRecoveryClaimSnapshot ==
  /\ ~retryRequired
  /\ retryRequired' = TRUE
  /\ queueRevision' = 1
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, queuedHeadKind, retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* Stale queue snapshot (revision 0) arrives while streaming at revision 1
ReceiveStaleQueueSnapshot ==
  /\ queueRevision = 1
  /\ status = "streaming"
  /\ ~QueueSnapshotRejectsStaleRevision
  /\ queueRevision' = 0
  /\ rewoundQueueRevision' = TRUE
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, concurrentActiveTasks,
                 violatedDiscardRetryGuard, ranRestoredSlashCommandAuto>>

\* TQ-2: Manual runQueuedCommand / retryQueuedTurn / continueDecision checks state.status
\* but NOT activeTask !== undefined, allowing overlap while prior turn awaits refreshTrainingContext()
ManualStartTurnWhileIdle ==
  /\ status = "idle"
  /\ ~decisionBlocked
  /\ ~planCreationBlocked
  /\ ~queueMutationInFlight
  /\ (queuedHeadKind = "restored_cmd" \/ retryRequired)
  /\ (ManualQueueAndDecisionCheckActiveTask => ~activeTaskInFlight)
  /\ status' = "streaming"
  /\ activeTaskInFlight' = TRUE
  /\ concurrentActiveTasks' = (concurrentActiveTasks \/ activeTaskInFlight)
  /\ queuedHeadKind' = IF queuedHeadKind = "restored_cmd" THEN "none" ELSE queuedHeadKind
  /\ retryRequired' = IF queuedHeadKind = "restored_cmd" THEN retryRequired ELSE FALSE
  /\ UNCHANGED <<decisionBlocked, planCreationBlocked, queueMutationInFlight,
                 queueRevision, retryPending, didCleanDiscardRetry,
                 violatedRetryInterruptedGuard, violatedDiscardRetryGuard,
                 ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* TQ-1 (immediate): retryInterrupted() omits decisionBlocksWork() and queueMutationCount > 0
RetryInterruptedImmediate ==
  /\ status = "interrupted"
  /\ ~retryRequired
  /\ ~planCreationBlocked
  /\ ~activeTaskInFlight
  /\ (RetryInterruptedChecksDecisionMutationAndRetryRequired =>
        (~decisionBlocked /\ ~queueMutationInFlight))
  /\ status' = "streaming"
  /\ activeTaskInFlight' = TRUE
  /\ retryPending' = FALSE
  /\ violatedRetryInterruptedGuard' =
       (violatedRetryInterruptedGuard \/ decisionBlocked \/ queueMutationInFlight)
  /\ UNCHANGED <<decisionBlocked, planCreationBlocked, queueMutationInFlight,
                 retryRequired, queuedHeadKind, queueRevision, didCleanDiscardRetry,
                 concurrentActiveTasks, violatedDiscardRetryGuard,
                 ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* TQ-1 (deferred): retryInterrupted() while activeTask is still in finally schedules currentTask.then(...)
ScheduleDeferredRetryInterrupted ==
  /\ status = "interrupted"
  /\ ~retryRequired
  /\ ~planCreationBlocked
  /\ activeTaskInFlight
  /\ ~retryPending
  /\ (RetryInterruptedChecksDecisionMutationAndRetryRequired =>
        (~decisionBlocked /\ ~queueMutationInFlight))
  /\ retryPending' = TRUE
  /\ violatedRetryInterruptedGuard' =
       (violatedRetryInterruptedGuard \/ decisionBlocked \/ queueMutationInFlight)
  /\ UNCHANGED <<status, activeTaskInFlight, decisionBlocked, planCreationBlocked,
                 queueMutationInFlight, retryRequired, queuedHeadKind, queueRevision,
                 didCleanDiscardRetry,
                 concurrentActiveTasks, violatedDiscardRetryGuard,
                 ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* TQ-1 (deferred callback): currentTask.then(...) omits state.retryRequired != null (and decision/mutation checks)
DeferredRetryInterruptedFires ==
  /\ retryPending
  /\ ~activeTaskInFlight
  /\ status = "interrupted"
  /\ ~planCreationBlocked
  /\ (RetryInterruptedChecksDecisionMutationAndRetryRequired =>
        (~retryRequired /\ ~decisionBlocked /\ ~queueMutationInFlight))
  /\ status' = "streaming"
  /\ activeTaskInFlight' = TRUE
  /\ retryPending' = FALSE
  /\ violatedRetryInterruptedGuard' =
       (violatedRetryInterruptedGuard \/ retryRequired \/ decisionBlocked \/ queueMutationInFlight)
  /\ UNCHANGED <<decisionBlocked, planCreationBlocked, queueMutationInFlight,
                 retryRequired, queuedHeadKind, queueRevision, didCleanDiscardRetry,
                 concurrentActiveTasks, violatedDiscardRetryGuard,
                 ranRestoredSlashCommandAuto, rewoundQueueRevision>>

\* TQ-3: discardRetry() omits decisionBlocksWork() and planCreationFlow.blocksWork()
DiscardRetry ==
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
                 violatedRetryInterruptedGuard,
                 concurrentActiveTasks, ranRestoredSlashCommandAuto, rewoundQueueRevision>>

Next ==
  \/ EnqueueOrdinaryMessage
  \/ RestoreSlashCommandInQueue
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

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
AutoDrainNeverRunsRestoredSlashCommand == ~ranRestoredSlashCommandAuto
StaleQueueSnapshotNeverRewindsState == ~rewoundQueueRevision

\* --- Finding invariants ---
RetryInterruptedRespectsLocksAndRecoveryClaim == ~violatedRetryInterruptedGuard
AtMostOneActiveTurnTaskAtATime == ~concurrentActiveTasks
DiscardRetryRespectsModalAndDecisionLocks == ~violatedDiscardRetryGuard

\* --- Witness invariants (each must be VIOLATED to prove reachability) ---
WitnessAutoDrain == ~(status = "streaming" /\ queuedHeadKind = "none" /\ activeTaskInFlight)
WitnessStaleQueueWindow == ~(queueRevision = 1 /\ status = "streaming")
WitnessRetryInterrupted == ~(retryPending /\ ~violatedRetryInterruptedGuard)
WitnessFinallyWindow == ~(status = "idle" /\ activeTaskInFlight)
WitnessCleanDiscardRetry == ~didCleanDiscardRetry
=============================================================================
