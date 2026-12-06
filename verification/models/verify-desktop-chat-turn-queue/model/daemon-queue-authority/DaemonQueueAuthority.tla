------------------------- MODULE DaemonQueueAuthority -------------------------
(*
 * Daemon-side chat queue serialization, attachment acceptance atomicity,
 * live claim reconciliation, decision gating, and the ADR-0093 history erase.
 *
 * Mirrors:
 *   packages/engine/src/index.ts
 *     - snapshot() -> reconcileChatQueue(), runQueue(), enqueueChatMessage(), getChatQueue(),
 *       discardQueuedTurn()
 *   packages/coach/src/daemon/rpc-server.ts
 *     - invocationKey assignment for queue vs decision RPCs
 *   packages/core/src/agent/conversation-store.ts
 *     - getChatQueue() only reads the queue; reconcileChatQueue() reconciles it
 *   packages/core/src/agent/chat-queue-store.ts
 *     - reconcile(): a claim whose turn is terminal is completed; a "claimed" claim
 *       whose turn is not terminal becomes retry-required
 *   packages/coach/src/coach-timeline/delete-history.ts
 *     - deleteConversationHistory(): turnRunning() BUSY check, then withLock, then
 *       queuedMessages() > 0 BUSY check, then completeErasure()
 *   packages/coach/src/coach-timeline/wiring.ts
 *     - queuedMessages / removeChatQueueIfEmpty read the queue with getChatQueue()
 *     - withLock = lockPausingWriters -> withSessionLock (not the queue authority)
 *
 * runQueue phases while it holds the queue authority (turnPhase):
 *   "pre"    claimed; awaiting attachment preparation before agent.chat takes the
 *            session lock (withConversationTurn)
 *   "locked" agent.chat holds the session lock
 *   "post"   agent.chat recorded turn-completed (the turn is terminal) and released
 *            the session lock; awaiting completeQueuedTurn before completeChatQueueClaim
 *)
EXTENDS Naturals

CONSTANTS
  GetChatQueueAcquiresQueueAuthority,                   \* Finding TQ-4 (FALSE in current code)
  EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance, \* Finding TQ-5 (FALSE in current code)
  RunQueueRefusesWhileDecisionPending,                  \* Holding guard (TRUE in current code)
  DiscardQueuedTurnAcquiresQueueAuthority,              \* Holding guard (TRUE in current code)
  EraseHistoryLeavesLiveQueueClaimAlone                 \* Holding guard, fixed TQ-6 (TRUE in current code)

VARIABLES
  queueItem,                    \* "none" | "unaccepted" | "accepted"
  claimStatus,                  \* "none" | "claimed" | "retry_required"
  claimTurnTerminal,            \* BOOLEAN: the claim's turnId is in the terminal turn set
  activeRunInFlight,            \* BOOLEAN: runQueue owns withQueueAuthority / queueRuns has chatId
  turnPhase,                    \* "none" | "pre" | "locked" | "post"
  pendingDecision,              \* BOOLEAN: unanswered decision or pending continuation
  didReconcileCrashedClaim,     \* BOOLEAN: witness for legitimate crash reconciliation
  didCleanDiscard,              \* BOOLEAN: witness for legitimate discardQueuedTurn
  didCleanComplete,             \* BOOLEAN: witness for legitimate run completion
  didCleanErase,                \* BOOLEAN: witness for an erase after a crashed run's claim was settled
  corruptedLiveClaim,           \* BOOLEAN: TQ-4 violated
  claimedUnacceptedItem,        \* BOOLEAN: TQ-5 violated
  claimedDuringPendingDecision, \* BOOLEAN: holding guard 1 violated
  discardRacedLiveRun,          \* BOOLEAN: holding guard 2 violated
  eraseCorruptedLiveClaim       \* BOOLEAN: holding guard 3 (fixed TQ-6) violated

vars == <<
  queueItem, claimStatus, claimTurnTerminal, activeRunInFlight, turnPhase, pendingDecision,
  didReconcileCrashedClaim, didCleanDiscard, didCleanComplete, didCleanErase,
  corruptedLiveClaim, claimedUnacceptedItem,
  claimedDuringPendingDecision, discardRacedLiveRun, eraseCorruptedLiveClaim
>>

witnesses == <<didReconcileCrashedClaim, didCleanDiscard, didCleanComplete, didCleanErase>>
violations == <<corruptedLiveClaim, claimedUnacceptedItem, claimedDuringPendingDecision,
                discardRacedLiveRun, eraseCorruptedLiveClaim>>

TypeOK ==
  /\ queueItem \in {"none", "unaccepted", "accepted"}
  /\ claimStatus \in {"none", "claimed", "retry_required"}
  /\ claimTurnTerminal \in BOOLEAN
  /\ activeRunInFlight \in BOOLEAN
  /\ turnPhase \in {"none", "pre", "locked", "post"}
  /\ pendingDecision \in BOOLEAN
  /\ didReconcileCrashedClaim \in BOOLEAN
  /\ didCleanDiscard \in BOOLEAN
  /\ didCleanComplete \in BOOLEAN
  /\ didCleanErase \in BOOLEAN
  /\ corruptedLiveClaim \in BOOLEAN
  /\ claimedUnacceptedItem \in BOOLEAN
  /\ claimedDuringPendingDecision \in BOOLEAN
  /\ discardRacedLiveRun \in BOOLEAN
  /\ eraseCorruptedLiveClaim \in BOOLEAN

Init ==
  /\ queueItem = "none"
  /\ claimStatus = "none"
  /\ claimTurnTerminal = FALSE
  /\ activeRunInFlight = FALSE
  /\ turnPhase = "none"
  /\ pendingDecision = FALSE
  /\ didReconcileCrashedClaim = FALSE
  /\ didCleanDiscard = FALSE
  /\ didCleanComplete = FALSE
  /\ didCleanErase = FALSE
  /\ corruptedLiveClaim = FALSE
  /\ claimedUnacceptedItem = FALSE
  /\ claimedDuringPendingDecision = FALSE
  /\ discardRacedLiveRun = FALSE
  /\ eraseCorruptedLiveClaim = FALSE

\* ChatQueueStore.reconcile() applied to the current claim.
ReconciledClaim ==
  IF claimStatus = "none" THEN "none"
  ELSE IF claimTurnTerminal THEN "none"
  ELSE IF claimStatus = "claimed" THEN "retry_required"
  ELSE claimStatus
ReconciledItem ==
  IF claimStatus # "none" /\ claimTurnTerminal THEN "none" ELSE queueItem
ReconcileChangesClaim == ReconciledClaim # claimStatus

\* Athlete enqueues a message carrying attachments
EnqueueWithAttachment ==
  /\ queueItem = "none"
  /\ (EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance => ~activeRunInFlight)
  /\ queueItem' = IF EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance
                    THEN "accepted"
                    ELSE "unaccepted"
  /\ UNCHANGED <<claimStatus, claimTurnTerminal, activeRunInFlight, turnPhase,
                 pendingDecision, witnesses, violations>>

\* acceptQueuedMessage succeeds after enqueueChatMessage wrote to ChatQueueStore
AcceptQueuedAttachmentSucceeds ==
  /\ queueItem = "unaccepted"
  /\ queueItem' = "accepted"
  /\ UNCHANGED <<claimStatus, claimTurnTerminal, activeRunInFlight, turnPhase,
                 pendingDecision, witnesses, violations>>

\* acceptQueuedMessage fails and attempts removeQueuedChatMessage rollback
AcceptQueuedAttachmentFails ==
  /\ queueItem = "unaccepted"
  /\ IF claimStatus = "none"
       THEN /\ queueItem' = "none"
            /\ UNCHANGED claimedUnacceptedItem
       ELSE /\ queueItem' = "unaccepted"
            /\ claimedUnacceptedItem' = TRUE
  /\ UNCHANGED <<claimStatus, claimTurnTerminal, activeRunInFlight, turnPhase,
                 pendingDecision, witnesses, corruptedLiveClaim,
                 claimedDuringPendingDecision, discardRacedLiveRun, eraseCorruptedLiveClaim>>

\* Coach decision becomes pending or resolves while idle
TogglePendingDecision ==
  /\ ~activeRunInFlight
  /\ pendingDecision' = ~pendingDecision
  /\ UNCHANGED <<queueItem, claimStatus, claimTurnTerminal, activeRunInFlight, turnPhase,
                 witnesses, violations>>

\* runQueue acquires withQueueAuthority and claims queue head
RunQueueClaimHead ==
  /\ ~activeRunInFlight
  /\ claimStatus = "none"
  /\ queueItem # "none"
  /\ (RunQueueRefusesWhileDecisionPending => ~pendingDecision)
  /\ activeRunInFlight' = TRUE
  /\ turnPhase' = "pre"
  /\ claimStatus' = "claimed"
  /\ claimTurnTerminal' = FALSE
  /\ claimedUnacceptedItem' = (claimedUnacceptedItem \/ queueItem = "unaccepted")
  /\ claimedDuringPendingDecision' = (claimedDuringPendingDecision \/ pendingDecision)
  /\ UNCHANGED <<queueItem, pendingDecision, witnesses, corruptedLiveClaim,
                 discardRacedLiveRun, eraseCorruptedLiveClaim>>

\* runQueue enters withQueueAuthority to retry a recovery claim (before retryChatQueueClaim flips status)
RunQueueEnterRetryAuthority ==
  /\ ~activeRunInFlight
  /\ claimStatus = "retry_required"
  /\ (RunQueueRefusesWhileDecisionPending => ~pendingDecision)
  /\ activeRunInFlight' = TRUE
  /\ claimedDuringPendingDecision' = (claimedDuringPendingDecision \/ pendingDecision)
  /\ UNCHANGED <<queueItem, claimStatus, claimTurnTerminal, turnPhase, pendingDecision,
                 witnesses, corruptedLiveClaim, claimedUnacceptedItem,
                 discardRacedLiveRun, eraseCorruptedLiveClaim>>

\* runQueue finishes flipping recovery claim back to claimed, then awaits attachment prep
RunQueuePromoteRetryToClaimed ==
  /\ activeRunInFlight
  /\ turnPhase = "none"
  /\ claimStatus = "retry_required"
  /\ claimStatus' = "claimed"
  /\ turnPhase' = "pre"
  /\ UNCHANGED <<queueItem, claimTurnTerminal, activeRunInFlight, pendingDecision,
                 witnesses, violations>>

\* agent.chat -> withConversationTurn takes the session lock
RunQueueTakesSessionLock ==
  /\ activeRunInFlight
  /\ turnPhase = "pre"
  /\ turnPhase' = "locked"
  /\ UNCHANGED <<queueItem, claimStatus, claimTurnTerminal, activeRunInFlight,
                 pendingDecision, witnesses, violations>>

\* agent.chat appends turn-completed (terminalTurnIds gains the turnId) and releases the lock
RunQueueTurnRecorded ==
  /\ activeRunInFlight
  /\ turnPhase = "locked"
  /\ turnPhase' = "post"
  /\ claimTurnTerminal' = (claimStatus # "none")
  /\ UNCHANGED <<queueItem, claimStatus, activeRunInFlight, pendingDecision,
                 witnesses, violations>>

\* completeChatQueueClaim finds its claim id (complete() does not check the status) and
\* deletes the claimed item
RunQueueCompletes ==
  /\ activeRunInFlight
  /\ turnPhase = "post"
  /\ claimStatus # "none"
  /\ activeRunInFlight' = FALSE
  /\ turnPhase' = "none"
  /\ claimStatus' = "none"
  /\ claimTurnTerminal' = FALSE
  /\ queueItem' = "none"
  /\ didCleanComplete' = TRUE
  /\ UNCHANGED <<pendingDecision, didReconcileCrashedClaim, didCleanDiscard, didCleanErase,
                 violations>>

\* completeChatQueueClaim throws "The queue claim changed before completion."; the catch's
\* requireChatQueueRetry throws "...before recovery." and runQueue rethrows.
RunQueueClaimVanished ==
  /\ activeRunInFlight
  /\ turnPhase = "post"
  /\ claimStatus = "none"
  /\ activeRunInFlight' = FALSE
  /\ turnPhase' = "none"
  /\ UNCHANGED <<queueItem, claimStatus, claimTurnTerminal, pendingDecision,
                 witnesses, violations>>

\* Daemon crashes mid-run leaving an orphaned "claimed" record on disk
DaemonCrashMidRun ==
  /\ activeRunInFlight
  /\ claimStatus # "none"
  /\ activeRunInFlight' = FALSE
  /\ turnPhase' = "none"
  /\ UNCHANGED <<queueItem, claimStatus, claimTurnTerminal, pendingDecision,
                 witnesses, violations>>

\* getChatQueue -> snapshot() -> ChatQueueStore.reconcile()
\* Legitimately reconciles orphaned claims after a crash; corrupts LIVE claims if unserialized!
GetChatQueueReconcile ==
  /\ ReconcileChangesClaim
  /\ (GetChatQueueAcquiresQueueAuthority => ~activeRunInFlight)
  /\ claimStatus' = ReconciledClaim
  /\ queueItem' = ReconciledItem
  /\ claimTurnTerminal' = (claimTurnTerminal /\ ReconciledClaim # "none")
  /\ IF activeRunInFlight
       THEN /\ corruptedLiveClaim' = TRUE
            /\ UNCHANGED didReconcileCrashedClaim
       ELSE /\ didReconcileCrashedClaim' = TRUE
            /\ UNCHANGED corruptedLiveClaim
  /\ UNCHANGED <<activeRunInFlight, turnPhase, pendingDecision,
                 didCleanDiscard, didCleanComplete, didCleanErase, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun, eraseCorruptedLiveClaim>>

\* discardQueuedTurn removes a retry_required claim
DiscardQueuedTurn ==
  /\ claimStatus = "retry_required"
  /\ (DiscardQueuedTurnAcquiresQueueAuthority => ~activeRunInFlight)
  /\ claimStatus' = "none"
  /\ claimTurnTerminal' = FALSE
  /\ queueItem' = "none"
  /\ didCleanDiscard' = (didCleanDiscard \/ ~activeRunInFlight)
  /\ discardRacedLiveRun' = (discardRacedLiveRun \/ activeRunInFlight)
  /\ UNCHANGED <<activeRunInFlight, turnPhase, pendingDecision, didReconcileCrashedClaim,
                 didCleanComplete, didCleanErase, corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision, eraseCorruptedLiveClaim>>

\* Settings > Delete everything (or a dated scope). turnRunning() returns BUSY while the
\* session lock is held, and withLock waits for it, so the erase runs only outside "locked".
\* Under the lock, queuedMessages() reads the queue; the erase returns BUSY while an item is
\* queued (a claimed item stays queued until completeChatQueueClaim), or erases
\* (removeChatQueueIfEmpty) when the queue is empty.
\*   EraseHistoryLeavesLiveQueueClaimAlone = TRUE: getChatQueue() only reads, so a BUSY erase
\*     changes nothing (a stutter step, left out) and an erase runs only on an empty queue.
\*     A crashed run's claim is settled first by the getChatQueue RPC (GetChatQueueReconcile).
\*   FALSE (TQ-6 before the fix): getChatQueue() reconciled the claim first, settling or
\*     failing a live run's claim outside withQueueAuthority.
EraseHistory ==
  /\ turnPhase # "locked"
  /\ IF EraseHistoryLeavesLiveQueueClaimAlone
       THEN /\ queueItem = "none"
            /\ claimStatus = "none"
            /\ didCleanErase' = (didCleanErase \/ didReconcileCrashedClaim)
            /\ UNCHANGED <<queueItem, claimStatus, claimTurnTerminal, eraseCorruptedLiveClaim,
                           didReconcileCrashedClaim>>
       ELSE /\ claimStatus' = ReconciledClaim
            /\ queueItem' = ReconciledItem
            /\ claimTurnTerminal' = (claimTurnTerminal /\ ReconciledClaim # "none")
            /\ eraseCorruptedLiveClaim' =
                 (eraseCorruptedLiveClaim \/ (activeRunInFlight /\ ReconcileChangesClaim))
            /\ didReconcileCrashedClaim' =
                 (didReconcileCrashedClaim \/ (~activeRunInFlight /\ ReconcileChangesClaim))
            /\ didCleanErase' = (didCleanErase \/
                                 (~activeRunInFlight /\ ReconcileChangesClaim /\ ReconciledItem = "none"))
  /\ UNCHANGED <<activeRunInFlight, turnPhase, pendingDecision, didCleanDiscard,
                 didCleanComplete, corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun>>

Next ==
  \/ EnqueueWithAttachment
  \/ AcceptQueuedAttachmentSucceeds
  \/ AcceptQueuedAttachmentFails
  \/ TogglePendingDecision
  \/ RunQueueClaimHead
  \/ RunQueueEnterRetryAuthority
  \/ RunQueuePromoteRetryToClaimed
  \/ RunQueueTakesSessionLock
  \/ RunQueueTurnRecorded
  \/ RunQueueCompletes
  \/ RunQueueClaimVanished
  \/ DaemonCrashMidRun
  \/ GetChatQueueReconcile
  \/ DiscardQueuedTurn
  \/ EraseHistory

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
PendingDecisionPreventsNewQueueClaim == ~claimedDuringPendingDecision
DiscardNeverRacesActiveClaim == ~discardRacedLiveRun
EraseHistoryNeverCorruptsLiveClaim == ~eraseCorruptedLiveClaim

\* --- Finding invariants ---
GetChatQueueNeverCorruptsLiveClaim == ~corruptedLiveClaim
EnqueueNeverExposesUnacceptedAttachmentsToClaim == ~claimedUnacceptedItem

\* --- Witness invariants ---
WitnessCleanComplete == ~didCleanComplete
WitnessCleanDiscard == ~didCleanDiscard
WitnessReconcileCrashedClaim == ~didReconcileCrashedClaim
WitnessCleanErase == ~didCleanErase
=============================================================================
