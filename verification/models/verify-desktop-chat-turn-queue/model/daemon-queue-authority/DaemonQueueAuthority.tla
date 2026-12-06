------------------------- MODULE DaemonQueueAuthority -------------------------
(*
 * Daemon-side chat queue serialization, attachment acceptance atomicity,
 * live claim reconciliation, and decision gating.
 *
 * Mirrors:
 *   packages/engine/src/index.ts
 *     - snapshot(), runQueue(), enqueueChatMessage(), getChatQueue(), discardQueuedTurn()
 *   packages/coach/src/daemon/rpc-server.ts
 *     - invocationKey assignment for queue vs decision RPCs
 *   packages/core/src/agent/conversation-store.ts
 *     - getChatQueue() -> reconcileChatQueue()
 *   packages/core/src/agent/chat-queue-store.ts
 *     - reconcile()
 *)
EXTENDS Naturals

CONSTANTS
  GetChatQueueAcquiresQueueAuthority,                   \* Finding TQ-4 (FALSE in current code)
  EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance, \* Finding TQ-5 (FALSE in current code)
  RunQueueRefusesWhileDecisionPending,                  \* Holding guard (TRUE in current code)
  DiscardQueuedTurnAcquiresQueueAuthority               \* Holding guard (TRUE in current code)

VARIABLES
  queueItem,                    \* "none" | "unaccepted" | "accepted"
  claimStatus,                  \* "none" | "claimed" | "retry_required"
  activeRunInFlight,            \* BOOLEAN: runQueue owns withQueueAuthority / queueRuns has chatId
  pendingDecision,              \* BOOLEAN: unanswered decision or pending continuation
  didReconcileCrashedClaim,     \* BOOLEAN: witness for legitimate crash reconciliation
  didCleanDiscard,              \* BOOLEAN: witness for legitimate discardQueuedTurn
  didCleanComplete,             \* BOOLEAN: witness for legitimate run completion
  corruptedLiveClaim,           \* BOOLEAN: TQ-4 violated
  claimedUnacceptedItem,        \* BOOLEAN: TQ-5 violated
  claimedDuringPendingDecision, \* BOOLEAN: holding guard 1 violated
  discardRacedLiveRun           \* BOOLEAN: holding guard 2 violated

vars == <<
  queueItem, claimStatus, activeRunInFlight, pendingDecision,
  didReconcileCrashedClaim, didCleanDiscard, didCleanComplete,
  corruptedLiveClaim, claimedUnacceptedItem,
  claimedDuringPendingDecision, discardRacedLiveRun
>>

TypeOK ==
  /\ queueItem \in {"none", "unaccepted", "accepted"}
  /\ claimStatus \in {"none", "claimed", "retry_required"}
  /\ activeRunInFlight \in BOOLEAN
  /\ pendingDecision \in BOOLEAN
  /\ didReconcileCrashedClaim \in BOOLEAN
  /\ didCleanDiscard \in BOOLEAN
  /\ didCleanComplete \in BOOLEAN
  /\ corruptedLiveClaim \in BOOLEAN
  /\ claimedUnacceptedItem \in BOOLEAN
  /\ claimedDuringPendingDecision \in BOOLEAN
  /\ discardRacedLiveRun \in BOOLEAN

Init ==
  /\ queueItem = "none"
  /\ claimStatus = "none"
  /\ activeRunInFlight = FALSE
  /\ pendingDecision = FALSE
  /\ didReconcileCrashedClaim = FALSE
  /\ didCleanDiscard = FALSE
  /\ didCleanComplete = FALSE
  /\ corruptedLiveClaim = FALSE
  /\ claimedUnacceptedItem = FALSE
  /\ claimedDuringPendingDecision = FALSE
  /\ discardRacedLiveRun = FALSE

\* Athlete enqueues a message carrying attachments
EnqueueWithAttachment ==
  /\ queueItem = "none"
  /\ (EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance => ~activeRunInFlight)
  /\ queueItem' = IF EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance
                    THEN "accepted"
                    ELSE "unaccepted"
  /\ UNCHANGED <<claimStatus, activeRunInFlight, pendingDecision,
                 didReconcileCrashedClaim, didCleanDiscard, didCleanComplete,
                 corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun>>

\* acceptQueuedMessage succeeds after enqueueChatMessage wrote to ChatQueueStore
AcceptQueuedAttachmentSucceeds ==
  /\ queueItem = "unaccepted"
  /\ queueItem' = "accepted"
  /\ UNCHANGED <<claimStatus, activeRunInFlight, pendingDecision,
                 didReconcileCrashedClaim, didCleanDiscard, didCleanComplete,
                 corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun>>

\* acceptQueuedMessage fails and attempts removeQueuedChatMessage rollback
AcceptQueuedAttachmentFails ==
  /\ queueItem = "unaccepted"
  /\ IF claimStatus = "none"
       THEN /\ queueItem' = "none"
            /\ UNCHANGED claimedUnacceptedItem
       ELSE /\ queueItem' = "unaccepted"
            /\ claimedUnacceptedItem' = TRUE
  /\ UNCHANGED <<claimStatus, activeRunInFlight, pendingDecision,
                 didReconcileCrashedClaim, didCleanDiscard, didCleanComplete,
                 corruptedLiveClaim, claimedDuringPendingDecision, discardRacedLiveRun>>

\* Coach decision becomes pending or resolves while idle
TogglePendingDecision ==
  /\ ~activeRunInFlight
  /\ pendingDecision' = ~pendingDecision
  /\ UNCHANGED <<queueItem, claimStatus, activeRunInFlight,
                 didReconcileCrashedClaim, didCleanDiscard, didCleanComplete,
                 corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun>>

\* runQueue acquires withQueueAuthority and claims queue head
RunQueueClaimHead ==
  /\ ~activeRunInFlight
  /\ claimStatus = "none"
  /\ queueItem # "none"
  /\ (RunQueueRefusesWhileDecisionPending => ~pendingDecision)
  /\ activeRunInFlight' = TRUE
  /\ claimStatus' = "claimed"
  /\ claimedUnacceptedItem' = (claimedUnacceptedItem \/ queueItem = "unaccepted")
  /\ claimedDuringPendingDecision' = (claimedDuringPendingDecision \/ pendingDecision)
  /\ UNCHANGED <<queueItem, pendingDecision, didReconcileCrashedClaim,
                 didCleanDiscard, didCleanComplete, corruptedLiveClaim, discardRacedLiveRun>>

\* runQueue enters withQueueAuthority to retry a recovery claim (before retryChatQueueClaim flips status)
RunQueueEnterRetryAuthority ==
  /\ ~activeRunInFlight
  /\ claimStatus = "retry_required"
  /\ (RunQueueRefusesWhileDecisionPending => ~pendingDecision)
  /\ activeRunInFlight' = TRUE
  /\ claimedDuringPendingDecision' = (claimedDuringPendingDecision \/ pendingDecision)
  /\ UNCHANGED <<queueItem, claimStatus, pendingDecision, didReconcileCrashedClaim,
                 didCleanDiscard, didCleanComplete, corruptedLiveClaim,
                 claimedUnacceptedItem, discardRacedLiveRun>>

\* runQueue finishes flipping recovery claim back to claimed
RunQueuePromoteRetryToClaimed ==
  /\ activeRunInFlight
  /\ claimStatus = "retry_required"
  /\ claimStatus' = "claimed"
  /\ UNCHANGED <<queueItem, activeRunInFlight, pendingDecision,
                 didReconcileCrashedClaim, didCleanDiscard, didCleanComplete,
                 corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun>>

\* Live run completes and deletes claimed item
RunQueueCompletes ==
  /\ activeRunInFlight
  /\ claimStatus = "claimed"
  /\ activeRunInFlight' = FALSE
  /\ claimStatus' = "none"
  /\ queueItem' = "none"
  /\ didCleanComplete' = TRUE
  /\ UNCHANGED <<pendingDecision, didReconcileCrashedClaim, didCleanDiscard,
                 corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun>>

\* Daemon crashes mid-run leaving an orphaned "claimed" record on disk
DaemonCrashMidRun ==
  /\ activeRunInFlight
  /\ claimStatus = "claimed"
  /\ activeRunInFlight' = FALSE
  /\ UNCHANGED <<queueItem, claimStatus, pendingDecision,
                 didReconcileCrashedClaim, didCleanDiscard, didCleanComplete,
                 corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun>>

\* getChatQueue -> snapshot() -> ChatQueueStore.reconcile()
\* Legitimately reconciles orphaned claims after a crash; corrupts LIVE claims if unserialized!
GetChatQueueReconcile ==
  /\ claimStatus = "claimed"
  /\ (GetChatQueueAcquiresQueueAuthority => ~activeRunInFlight)
  /\ claimStatus' = "retry_required"
  /\ IF activeRunInFlight
       THEN /\ corruptedLiveClaim' = TRUE
            /\ UNCHANGED didReconcileCrashedClaim
       ELSE /\ didReconcileCrashedClaim' = TRUE
            /\ UNCHANGED corruptedLiveClaim
  /\ UNCHANGED <<queueItem, activeRunInFlight, pendingDecision,
                 didCleanDiscard, didCleanComplete, claimedUnacceptedItem,
                 claimedDuringPendingDecision, discardRacedLiveRun>>

\* discardQueuedTurn removes a retry_required claim
DiscardQueuedTurn ==
  /\ claimStatus = "retry_required"
  /\ (DiscardQueuedTurnAcquiresQueueAuthority => ~activeRunInFlight)
  /\ claimStatus' = "none"
  /\ queueItem' = "none"
  /\ didCleanDiscard' = (didCleanDiscard \/ ~activeRunInFlight)
  /\ discardRacedLiveRun' = (discardRacedLiveRun \/ activeRunInFlight)
  /\ UNCHANGED <<activeRunInFlight, pendingDecision, didReconcileCrashedClaim,
                 didCleanComplete, corruptedLiveClaim, claimedUnacceptedItem,
                 claimedDuringPendingDecision>>

Next ==
  \/ EnqueueWithAttachment
  \/ AcceptQueuedAttachmentSucceeds
  \/ AcceptQueuedAttachmentFails
  \/ TogglePendingDecision
  \/ RunQueueClaimHead
  \/ RunQueueEnterRetryAuthority
  \/ RunQueuePromoteRetryToClaimed
  \/ RunQueueCompletes
  \/ DaemonCrashMidRun
  \/ GetChatQueueReconcile
  \/ DiscardQueuedTurn

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
PendingDecisionPreventsNewQueueClaim == ~claimedDuringPendingDecision
DiscardNeverRacesActiveClaim == ~discardRacedLiveRun

\* --- Finding invariants ---
GetChatQueueNeverCorruptsLiveClaim == ~corruptedLiveClaim
EnqueueNeverExposesUnacceptedAttachmentsToClaim == ~claimedUnacceptedItem

\* --- Witness invariants ---
WitnessCleanComplete == ~didCleanComplete
WitnessCleanDiscard == ~didCleanDiscard
WitnessReconcileCrashedClaim == ~didReconcileCrashedClaim
=============================================================================
