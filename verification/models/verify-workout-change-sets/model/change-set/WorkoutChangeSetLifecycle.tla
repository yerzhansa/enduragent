---- MODULE WorkoutChangeSetLifecycle ----
EXTENDS Naturals

\* One saved workout set while the coach prepares it: a turn stages a new set or a
\* revision, then the turn is saved, fails or crashes, and a failed revision goes
\* back to the card that the athlete had.
\*
\* What a press on the card does (send, check again, cancel, dismiss) is here only in
\* a short form. verify-desktop-chat (ChatWorkout.tla) proves those steps.
\*
\* Code: packages/core/src/workout-change-sets/service.ts (prepare, settleTurn, rollback)
\*       packages/core/src/workout-change-sets/desktop.ts (recover, whyWaiting, makeRoom,
\*       beforePrepare, closePostedBefore)

CONSTANTS
  StagedPreservesPriorState,        \* a staged revision holds the card it replaces, and rollback() restores it
  DuplicateKeepsPriorState,         \* a second proposal in one turn keeps the card that the first one held
  CompleteStartsFreshFromAbandoned  \* a new complete set does not take the receipts of an abandoned set

VARIABLES
  recState,   \* the kind of the saved state
  finished,   \* 0..1 receipts in the saved set: workouts it says are in the calendar
  priorKind,  \* the state that a staged revision holds: "none" | "review-ready"
  setEpoch,   \* 0..2 complete sets prepared so far
  revised,    \* TRUE after the one revision that a run can make
  card,       \* what the athlete has on the screen and has not decided: "none" | "ready" | "part"
  sent        \* 0..1 workouts of this set that are really in the calendar

vars == <<recState, finished, priorKind, setEpoch, revised, card, sent>>

RecStates == {
  "none", "staged", "incomplete", "review-ready", "retry-ready",
  "abandoned", "completed", "canceled"
}

TypeOK ==
  /\ recState \in RecStates
  /\ finished \in 0..1
  /\ priorKind \in {"none", "review-ready"}
  /\ setEpoch \in 0..2
  /\ revised \in BOOLEAN
  /\ card \in {"none", "ready", "part"}
  /\ sent \in 0..1

Init ==
  /\ recState = "none"
  /\ finished = 0
  /\ priorKind = "none"
  /\ setEpoch = 0
  /\ revised = FALSE
  /\ card = "none"
  /\ sent = 0

\* prepare({ kind: "complete" }) stages a new set when no card is open.
PrepareComplete ==
  /\ setEpoch < 2
  /\ recState \in {"none", "abandoned", "completed", "canceled"}
  /\ recState' = "staged"
  /\ finished' = IF recState = "abandoned" /\ ~CompleteStartsFreshFromAbandoned
                 THEN finished
                 ELSE 0
  /\ priorKind' = "none"
  /\ setEpoch' = setEpoch + 1
  /\ sent' = 0
  /\ UNCHANGED <<revised, card>>

\* prepare({ kind: "revise" | "replace" }) stages a revision over the open card.
\* whyWaiting() refuses it for every other card: sent in part, unsure or expired.
PrepareReviseOrReplace ==
  /\ ~revised
  /\ recState = "review-ready"
  /\ finished = 0
  /\ recState' = "staged"
  /\ priorKind' = IF StagedPreservesPriorState THEN recState ELSE "none"
  /\ revised' = TRUE
  /\ UNCHANGED <<finished, setEpoch, card, sent>>

\* A second prepare() in the same turn marks the set incomplete.
PrepareDuplicateInTurn ==
  /\ recState = "staged"
  /\ recState' = "incomplete"
  /\ priorKind' = IF DuplicateKeepsPriorState THEN priorKind ELSE "none"
  /\ UNCHANGED <<finished, setEpoch, revised, card, sent>>

\* settleTurn({ outcome: "commit" }) shows the staged set as the card.
SettleTurnCommit ==
  /\ recState = "staged"
  /\ recState' = "review-ready"
  /\ priorKind' = "none"
  /\ card' = "ready"
  /\ UNCHANGED <<finished, setEpoch, revised, sent>>

Rollback ==
  /\ recState \in {"staged", "incomplete"}
  /\ recState' = IF priorKind = "none" THEN "abandoned" ELSE priorKind
  /\ priorKind' = "none"
  /\ UNCHANGED <<finished, setEpoch, revised, card, sent>>

\* settleTurn() for a turn that failed, was stopped, or made two proposals.
SettleTurnAbandon == Rollback

\* The app stops in the turn, or a new attempt finds what an old attempt left. recover() runs.
CrashRecoverStaged == Rollback

\* Send puts every workout in the calendar.
CardSent ==
  /\ recState = "review-ready"
  /\ recState' = "completed"
  /\ finished' = 1
  /\ sent' = 1
  /\ card' = "none"
  /\ UNCHANGED <<priorKind, setEpoch, revised>>

\* Send stops after a part of the workouts.
CardSentInPart ==
  /\ recState = "review-ready"
  /\ recState' = "retry-ready"
  /\ finished' = 1
  /\ sent' = 1
  /\ card' = "part"
  /\ UNCHANGED <<priorKind, setEpoch, revised>>

\* The athlete closes the card, or makeRoom() closes an expired one of which nothing was sent.
CardClosed ==
  /\ recState \in {"review-ready", "retry-ready"}
  /\ recState' = "canceled"
  /\ card' = "none"
  /\ UNCHANGED <<finished, priorKind, setEpoch, revised, sent>>

\* Delete history: closePostedBefore() abandons a set whose card was posted, and keeps its
\* receipts. A first set in a running turn has no posted card yet.
HistoryDeleted ==
  /\ \/ recState \in {"review-ready", "retry-ready", "completed", "canceled"}
     \/ recState \in {"staged", "incomplete"} /\ card /= "none"
  /\ recState' = "abandoned"
  /\ priorKind' = "none"
  /\ card' = "none"
  /\ UNCHANGED <<finished, setEpoch, revised, sent>>

Next ==
  \/ PrepareComplete
  \/ PrepareReviseOrReplace
  \/ PrepareDuplicateInTurn
  \/ SettleTurnCommit
  \/ SettleTurnAbandon
  \/ CrashRecoverStaged
  \/ CardSent
  \/ CardSentInPart
  \/ CardClosed
  \/ HistoryDeleted

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* The athlete keeps the card until they decide, or delete the history: it is the saved
\* state, or the staged revision can go back to it.
FailedRevisionPreservesPriorProposal ==
  /\ card = "ready" =>
       \/ recState = "review-ready"
       \/ recState \in {"staged", "incomplete"} /\ priorKind = "review-ready"
  /\ card = "part" => recState = "retry-ready"

\* A set never says that a workout is in the calendar when that workout is from an older set.
FreshSetHasNoOldReceipts == finished <= sent

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessRevisionStagedOverActive ==
  ~(recState = "staged" /\ priorKind /= "none")

WitnessNewSetAfterAbandonedReceipts ==
  ~(recState = "abandoned" /\ finished > 0 /\ setEpoch < 2)

====
