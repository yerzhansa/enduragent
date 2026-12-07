------------------------- MODULE QueueRevisionAfterErase -------------------------
(*
 * The daemon chat queue revision across Settings > Delete everything, and the
 * renderer's stale-revision filter for queue snapshots.
 *
 * Mirrors:
 *   packages/coach/src/coach-timeline/delete-history.ts
 *     - completeErasure(): scope "everything" -> removeChatQueueIfEmpty()
 *   packages/coach/src/coach-timeline/wiring.ts
 *     - removeChatQueueIfEmpty: rmSync(chatQueuePath(root)) when the queue is empty
 *   packages/core/src/agent/chat-queue-store.ts
 *     - read(): a missing queue file is emptyQueue() at revision 0; enqueue, claim and
 *       complete each commit revision + 1
 *   apps/desktop-renderer/src/chat/controller.ts
 *     - submit(): applyQueueSnapshot(acknowledged) after enqueueChatMessage
 *     - historyErased(): history-erased reducer (before any await), refreshDecision,
 *       hydrator.reload()
 *   apps/desktop-renderer/src/turn-state.ts
 *     - "queue-snapshot": drops revision < queueRevision, except revision 0 while idle
 *       with no active claims
 *     - "history-erased": drops queueRevision first, whatever the chat status, so the next snapshot is
 *       accepted whatever its revision (modeled as rendererRevision = the daemon's new
 *       revision, which is 0 after Delete everything)
 *
 * The renderer drains only what state.queued shows, so a dropped enqueue snapshot leaves
 * the athlete's message queued in the daemon and never sent.
 *)
EXTENDS Naturals

CONSTANTS
  QueueSnapshotDropsOlderRevisionWhileIdle, \* Holding (TRUE in current code): the reducer's stale filter
  EraseKeepsQueueRevision,                  \* Finding TQ-7 cause (FALSE in current code)
  RendererResyncsQueueAfterErase            \* Holding, fixed TQ-7 (TRUE in current code)

MaxRevision == 6

VARIABLES
  daemonRevision,     \* 0..MaxRevision: ChatQueueStore revision on disk
  rendererRevision,   \* 0..MaxRevision: state.queueRevision in the renderer
  daemonQueued,       \* BOOLEAN: the athlete's message is in the daemon queue
  rendererQueued,     \* BOOLEAN: state.queued shows it, so drain() will send it
  erased,             \* BOOLEAN: Delete everything has run
  didSendAfterErase,  \* witness: a message sent after an erase reached the coach
  messageHidden       \* holding rule (fixed TQ-7) violated: an accepted message never reached state.queued

vars == <<daemonRevision, rendererRevision, daemonQueued, rendererQueued, erased,
          didSendAfterErase, messageHidden>>

TypeOK ==
  /\ daemonRevision \in 0..MaxRevision
  /\ rendererRevision \in 0..MaxRevision
  /\ daemonQueued \in BOOLEAN
  /\ rendererQueued \in BOOLEAN
  /\ erased \in BOOLEAN
  /\ didSendAfterErase \in BOOLEAN
  /\ messageHidden \in BOOLEAN

Init ==
  /\ daemonRevision = 0
  /\ rendererRevision = 0
  /\ daemonQueued = FALSE
  /\ rendererQueued = FALSE
  /\ erased = FALSE
  /\ didSendAfterErase = FALSE
  /\ messageHidden = FALSE

\* The reducer keeps a snapshot unless it is older than queueRevision. Snapshots that carry
\* the athlete's message are at revision >= 1, so the revision-0 exception never applies.
Accepts(revision) ==
  ~QueueSnapshotDropsOlderRevisionWhileIdle \/ ~(revision < rendererRevision)

\* submit(): enqueueChatMessage commits revision + 1; the renderer applies the acknowledgement.
SendMessage ==
  /\ ~daemonQueued
  /\ daemonRevision < MaxRevision
  /\ daemonRevision' = daemonRevision + 1
  /\ daemonQueued' = TRUE
  /\ IF Accepts(daemonRevision + 1)
       THEN /\ rendererRevision' = daemonRevision + 1
            /\ rendererQueued' = TRUE
            /\ UNCHANGED messageHidden
       ELSE /\ messageHidden' = TRUE
            /\ UNCHANGED <<rendererRevision, rendererQueued>>
  /\ UNCHANGED <<erased, didSendAfterErase>>

\* drain(): resumeChatQueue claims (+1) and completes (+1); the run's snapshot is applied.
DrainQueuedMessage ==
  /\ daemonQueued
  /\ rendererQueued
  /\ daemonRevision + 2 <= MaxRevision
  /\ daemonRevision' = daemonRevision + 2
  /\ rendererRevision' = daemonRevision + 2
  /\ daemonQueued' = FALSE
  /\ rendererQueued' = FALSE
  /\ didSendAfterErase' = (didSendAfterErase \/ erased)
  /\ UNCHANGED <<erased, messageHidden>>

\* Delete everything. queuedMessages() > 0 returns BUSY, so it runs with an empty queue.
\* removeChatQueueIfEmpty() deletes the queue file; the next read starts again at revision 0.
\* boot.ts afterErase -> historyErased() runs the history-erased reducer, which forgets
\* queueRevision when RendererResyncsQueueAfterErase, then reloads the timeline and decision.
EraseEverything ==
  /\ ~daemonQueued
  /\ LET next == IF EraseKeepsQueueRevision THEN daemonRevision ELSE 0
     IN /\ daemonRevision' = next
        /\ rendererRevision' = IF RendererResyncsQueueAfterErase THEN next ELSE rendererRevision
  /\ erased' = TRUE
  /\ UNCHANGED <<daemonQueued, rendererQueued, didSendAfterErase, messageHidden>>

Next ==
  \/ SendMessage
  \/ DrainQueuedMessage
  \/ EraseEverything

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
AcceptedMessageAlwaysReachesRenderer == ~messageHidden

\* --- Witness invariants ---
WitnessSendAfterErase == ~didSendAfterErase
=============================================================================
