---------------------------- MODULE RideRetirement ----------------------------
(***************************************************************************)
(* Rides deleted on intervals.icu leaving the app. Each sync's reference  *)
(* capture lists the activities in its window, the last 84 days, with one *)
(* request. When that list is complete, the coach retires every stored    *)
(* ride dated in the window that the list no longer has, and every later  *)
(* rebuild of the store's derived rows leaves retired rides out. A        *)
(* retired ride's verdict and note are kept aside, and any later answer   *)
(* from intervals.icu that carries the ride brings it back with them. A   *)
(* deleted ride's file uploaded again takes them when the store imports   *)
(* the upload before it retires the deleted ride.                         *)
(*                                                                         *)
(* Each action names the code it models. The coverage table in SKILL.md   *)
(* gives the file and function for every action. Each CONSTANT is one     *)
(* fact about the code; scripts/check.ts reads it from the code before it *)
(* runs TLC, so the model runs with what the code does today.             *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS
    \* coach/src/capture.ts: the capture reconciles the window it fetched
    \* (reconcileUpstreamWindow).
    ReconcilesWindow,
    \* capture.ts imports the listed rides and stores the rest of the capture
    \* before it reconciles, so the reconcile is its last store step.
    ImportBeforeReconcile,
    \* capture.ts reconciles only when the activity inventory is complete, and
    \* sync-intervals-icu activity-inventory.ts calls a list complete only
    \* when it is an array and every row carries an id.
    CompleteFetchOnly,
    \* kernel upstream-retirement.ts planRetirement: only stored rides whose
    \* stored date is inside the window retire.
    WindowBounded,
    \* planRetirement retires nothing from an empty list while rides are
    \* stored in the window (retirementSkip "empty-list").
    SkipsEmptyList,
    \* An import whose batch carries a retired id restores it: planRetirement
    \* with answeredExternalIds, written in the import's own rebuild, and
    \* kernel-node import-files.ts importWith sends that import to it.
    ImportRestoresRetired,
    \* kernel dedup-rekey.ts runGlobalReplan: every rebuild of the derived
    \* rows leaves retired rides and their own FIT files out, and an import
    \* that brings a retired id or a retired file's bytes takes that rebuild.
    ReplanHonoursRetirement,
    \* Every rebuild and every import takes the verdict and note off a ride
    \* that left (settleRideStateInTransaction, from runGlobalReplan and from
    \* settled-import.ts importArtifactsSettlingRides).
    SettlesReviews,
    \* It keeps them aside with the ride's candidates (parkRide,
    \* parked_ride_review) instead of deleting them, and lands them on the
    \* ride when one of its candidates shows again.
    ParksReviews

\* Bounds. Each actor acts at most this often in one behavior.
MaxSyncs == 3     \* reference captures (Sync now or a scheduled sync)
MaxRebuilds == 1  \* later rebuilds of the derived rows
MaxAudits == 1    \* answers that list rides outside the window (the history audit)
MaxMoves == 1     \* date moves and window advances

\* "ride" and "typed" start dated inside the capture's window, "old" before
\* it. "typed" is a ride the athlete typed in on intervals.icu. "reupload" is
\* the file of "ride" uploaded again after the athlete deleted "ride": a new
\* id, the same bytes. The store keys both to one ride (Group) only when it
\* imports the upload while the deleted ride is still in view: the upload's
\* record then joins the ride's FIT file. Once the deleted ride is retired,
\* its FIT file is left out of every rebuild, and the sync's bulk FIT
\* backfill never downloads the upload's file (its cursor moves forward by
\* date), so nothing joins the upload to the ride.
Rides == {"ride", "reupload", "typed", "old"}
Reviewable == {"ride", "typed"}
Group(r, l) == IF l /\ r \in {"ride", "reupload"} THEN {"ride", "reupload"} ELSE {r}

VARIABLES
    upstream,   \* rides intervals.icu has
    upIn,       \* rides intervals.icu dates inside the window
    stored,     \* rides the store has a source record for (source_record)
    storedIn,   \* stored rides whose stored date is inside the window
    retired,    \* rides with a retirement row (source_record_retirement)
    shown,      \* rides with a session row: Calendar, Activity review, the coach's history
    note,       \* the verdict or note written on each ride: "none" | "shown" | "parked" | "lost"
    phase,      \* the running capture: "idle" | "fetched" | "imported" | "reconciled"
    fetchKind,  \* the last fetch: "none" | "complete" | "incident" | "partial" | "failed"
    listing,    \* the rides the last fetch listed with an id
    answered,   \* the rides the last import carried an intervals.icu answer for
    gone,       \* rides intervals.icu deleted that the last full sync found stored in the window
    retiredNow, \* the rides the running capture's reconcile retired
    linked,     \* the store imported "reupload" while "ride" was still in view
    quickReupload, \* the athlete uploaded "ride" again between syncs before it was
                   \* retired, and no list since left rides out
    partialRetired, outsideRetired, emptyRetired, failedRetired, \* what a reconcile ever did
    captureFailed, restoredByAnswer,
    syncs, rebuilds, audits, moves

vars == <<upstream, upIn, stored, storedIn, retired, shown, note, phase, fetchKind, listing,
          answered, gone, retiredNow, linked, quickReupload, partialRetired, outsideRetired, emptyRetired,
          failedRetired, captureFailed, restoredByAnswer, syncs, rebuilds, audits, moves>>

ghosts == <<partialRetired, outsideRetired, emptyRetired, failedRetired, captureFailed,
            restoredByAnswer>>

\* What a rebuild of the derived rows (runGlobalReplan) shows.
Rebuilt(rides, retiredRides) ==
    IF ReplanHonoursRetirement THEN rides \ retiredRides ELSE rides

\* Where each verdict or note is once the store shows `s`.
Settled(n, s, l) ==
    [w \in Reviewable |->
        IF n[w] = "shown" /\ Group(w, l) \cap s = {} /\ SettlesReviews
        THEN IF ParksReviews THEN "parked" ELSE "lost"
        ELSE IF n[w] = "parked" /\ Group(w, l) \cap s # {} THEN "shown"
        ELSE n[w]]

\* An import stores "reupload" while "ride" is still in view.
Links(newly) == linked \/ ("reupload" \in newly \ stored /\ "ride" \notin retired)

(* The athlete, on intervals.icu and in the app. *)

AthleteDeletesRide ==
    \E r \in upstream :
        /\ upstream' = upstream \ {r}
        /\ UNCHANGED <<upIn, stored, storedIn, retired, shown, note, phase, fetchKind, listing,
                       answered, gone, retiredNow, linked, quickReupload, ghosts, syncs,
                       rebuilds, audits, moves>>

\* The athlete uploads the deleted ride's file again; intervals.icu gives it a new id.
AthleteUploadsAgain ==
    /\ "ride" \notin upstream
    /\ "reupload" \notin upstream \cup stored
    /\ upstream' = upstream \cup {"reupload"}
    /\ upIn' = upIn \cup {"reupload"}
    /\ quickReupload' = ("ride" \notin retired /\ phase = "idle")
    /\ UNCHANGED <<stored, storedIn, retired, shown, note, phase, fetchKind, listing,
                   answered, gone, retiredNow, linked, ghosts, syncs, rebuilds, audits, moves>>

\* The athlete moves a ride's date on intervals.icu to before the window.
AthleteMovesRideOut ==
    /\ moves < MaxMoves
    /\ \E r \in upstream \cap upIn \cap Reviewable :
        /\ upIn' = upIn \ {r}
        /\ moves' = moves + 1
        /\ UNCHANGED <<upstream, stored, storedIn, retired, shown, note, phase, fetchKind,
                       listing, answered, gone, retiredNow, linked, quickReupload, ghosts,
                       syncs, rebuilds, audits>>

\* Days pass: a ride ages out of the window, upstream and in the store alike.
WindowAdvances ==
    /\ moves < MaxMoves
    /\ \E r \in (upIn \cup storedIn) \cap Reviewable :
        /\ upIn' = upIn \ {r}
        /\ storedIn' = storedIn \ {r}
        /\ moves' = moves + 1
        /\ UNCHANGED <<upstream, stored, retired, shown, note, phase, fetchKind, listing,
                       answered, gone, retiredNow, linked, quickReupload, ghosts, syncs,
                       rebuilds, audits>>

\* Activity review: a verdict or a note on a ride the app shows.
AthleteWritesVerdict ==
    \E r \in shown \cap Reviewable :
        /\ note[r] = "none"
        /\ note' = [note EXCEPT ![r] = "shown"]
        /\ UNCHANGED <<upstream, upIn, stored, storedIn, retired, shown, phase, fetchKind,
                       listing, answered, gone, retiredNow, linked, quickReupload, ghosts,
                       syncs, rebuilds, audits, moves>>

(* The coach's reference capture. *)

\* reference-capture-source.ts: one GET /activities?oldest&newest for the
\* whole window. A non-200 or oversize answer throws, and the capture stores
\* nothing (failed). Rows with no usable id make the inventory partial. An
\* incident is a complete-looking list that leaves rides out.
SyncFetches ==
    /\ phase = "idle"
    /\ syncs < MaxSyncs
    /\ LET truth == upstream \cap upIn
       IN \/ /\ fetchKind' = "complete"
             /\ listing' = truth
          \/ /\ fetchKind' \in {"incident", "partial"}
             /\ listing' \in SUBSET truth
             /\ listing' # truth
          \/ /\ fetchKind' = "failed"
             /\ listing' = {}
    /\ phase' = IF fetchKind' = "failed" THEN "idle" ELSE "fetched"
    /\ syncs' = syncs + 1
    /\ retiredNow' = {}
    /\ quickReupload' = (quickReupload /\ fetchKind' # "incident")
    /\ UNCHANGED <<upstream, upIn, stored, storedIn, retired, shown, note, answered, gone,
                   linked, ghosts, rebuilds, audits, moves>>

\* capture.ts: import the listed rides (importBatchWithReport), and store
\* the settings, wellness and streams.
SyncImports ==
    /\ \/ ImportBeforeReconcile /\ phase = "fetched"
       \/ ~ImportBeforeReconcile /\ phase = "reconciled"
    /\ LET restored == IF ImportRestoresRetired THEN retired \cap listing ELSE {}
           left == retired \ restored
           now == stored \cup listing
           seen == IF restored # {} THEN Rebuilt(now, left) ELSE shown \cup (listing \ left)
       IN /\ retired' = left
          /\ stored' = now
          /\ storedIn' = storedIn \cup listing
          /\ shown' = seen
          /\ linked' = Links(listing)
          /\ note' = Settled(note, seen, linked')
          /\ answered' = listing
          /\ restoredByAnswer' = (restoredByAnswer \/ restored # {})
    /\ phase' = IF ImportBeforeReconcile THEN "imported" ELSE "idle"
    /\ UNCHANGED <<upstream, upIn, fetchKind, listing, gone, retiredNow, quickReupload,
                   partialRetired,
                   outsideRetired, emptyRetired, failedRetired, captureFailed, syncs,
                   rebuilds, audits, moves>>

\* capture.ts: reconcile the window (reconcileUpstreamWindow): retire what
\* the list no longer has, restore what it lists again, and rebuild.
SyncReconciles ==
    /\ \/ ImportBeforeReconcile /\ phase = "imported"
       \/ ~ImportBeforeReconcile /\ phase = "fetched"
    /\ LET reconciles == ReconcilesWindow /\ (fetchKind # "partial" \/ ~CompleteFetchOnly)
           scope == (IF WindowBounded THEN stored \cap storedIn ELSE stored) \ retired
           skip == SkipsEmptyList /\ listing = {} /\ scope # {}
           newly == IF reconciles /\ ~skip THEN scope \ listing ELSE {}
           restored == IF reconciles THEN retired \cap listing ELSE {}
           left == (retired \ restored) \cup newly
           seen == IF left # retired THEN Rebuilt(stored, left) ELSE shown
       IN /\ retired' = left
          /\ shown' = seen
          /\ note' = Settled(note, seen, linked)
          /\ retiredNow' = newly
          /\ partialRetired' = (partialRetired \/ (fetchKind = "partial" /\ newly # {}))
          /\ outsideRetired' = (outsideRetired \/ newly \ storedIn # {})
          /\ emptyRetired' = (emptyRetired \/ (listing = {} /\ newly # {}))
          /\ gone' = IF fetchKind = "complete" /\ listing # {}
                     THEN gone \cup (((stored \cap storedIn) \ listing) \ upstream)
                     ELSE gone
    /\ phase' = IF ImportBeforeReconcile THEN "idle" ELSE "reconciled"
    /\ UNCHANGED <<upstream, upIn, stored, storedIn, fetchKind, listing, answered, linked,
                   quickReupload, failedRetired, captureFailed, restoredByAnswer, syncs,
                   rebuilds, audits, moves>>

\* A store step fails partway: the capture throws ReferenceCaptureRunError
\* ("persistence") and skips the rest of its steps.
CaptureFails ==
    /\ phase \in {"imported", "reconciled"}
    /\ phase' = "idle"
    /\ failedRetired' = (failedRetired \/ retiredNow # {})
    /\ captureFailed' = TRUE
    /\ UNCHANGED <<upstream, upIn, stored, storedIn, retired, shown, note, fetchKind, listing,
                   answered, gone, retiredNow, linked, quickReupload, partialRetired,
                   outsideRetired, emptyRetired, restoredByAnswer, syncs, rebuilds, audits,
                   moves>>

(* Other answers and rebuilds. *)

\* An answer that lists rides outside the window: the history audit
\* (coach backfill.ts runActivityAuditPages, CLI only), which imports every ride intervals.icu has.
AuditLists ==
    /\ phase = "idle"
    /\ audits < MaxAudits
    /\ LET restored == IF ImportRestoresRetired THEN retired \cap upstream ELSE {}
           left == retired \ restored
           now == stored \cup upstream
           seen == IF restored # {} THEN Rebuilt(now, left) ELSE shown \cup (upstream \ left)
       IN /\ retired' = left
          /\ stored' = now
          /\ storedIn' = (storedIn \ upstream) \cup (upstream \cap upIn)
          /\ shown' = seen
          /\ linked' = Links(upstream)
          /\ note' = Settled(note, seen, linked')
          /\ answered' = upstream
          /\ restoredByAnswer' = (restoredByAnswer \/ restored # {})
    /\ audits' = audits + 1
    /\ UNCHANGED <<upstream, upIn, phase, fetchKind, listing, gone, retiredNow, quickReupload,
                   partialRetired,
                   outsideRetired, emptyRetired, failedRetired, captureFailed, syncs,
                   rebuilds, moves>>

\* Any later full rebuild: a rename or re-key, or an import on the slow path.
StoreRebuilds ==
    /\ rebuilds < MaxRebuilds
    /\ phase = "idle"
    /\ shown' = Rebuilt(stored, retired)
    /\ note' = Settled(note, shown', linked)
    /\ rebuilds' = rebuilds + 1
    /\ UNCHANGED <<upstream, upIn, stored, storedIn, retired, phase, fetchKind, listing,
                   answered, gone, retiredNow, linked, quickReupload, ghosts, syncs, audits,
                   moves>>

AllSettled ==
    /\ phase = "idle"
    /\ UNCHANGED vars

Init ==
    /\ upstream = {"ride", "typed", "old"}
    /\ upIn = {"ride", "typed"}
    /\ stored = upstream
    /\ storedIn = upIn
    /\ retired = {}
    /\ shown = upstream
    /\ note = [w \in Reviewable |-> "none"]
    /\ phase = "idle"
    /\ fetchKind = "none"
    /\ listing = {}
    /\ answered = {}
    /\ gone = {}
    /\ retiredNow = {}
    /\ linked = FALSE
    /\ quickReupload = FALSE
    /\ partialRetired = FALSE
    /\ outsideRetired = FALSE
    /\ emptyRetired = FALSE
    /\ failedRetired = FALSE
    /\ captureFailed = FALSE
    /\ restoredByAnswer = FALSE
    /\ syncs = 0
    /\ rebuilds = 0
    /\ audits = 0
    /\ moves = 0

Next ==
    \/ AthleteDeletesRide
    \/ AthleteUploadsAgain
    \/ AthleteMovesRideOut
    \/ WindowAdvances
    \/ AthleteWritesVerdict
    \/ SyncFetches
    \/ SyncImports
    \/ SyncReconciles
    \/ CaptureFails
    \/ AuditLists
    \/ StoreRebuilds
    \/ AllSettled

Spec == Init /\ [][Next]_vars

(* Rules. *)

\* Once a sync has fully fetched a list of the window with a ride on it, no
\* ride intervals.icu deleted from that window is shown, and none shows a
\* verdict or a note, unless its file came back as a new upload.
DeletedRideLeavesAfterFullSync ==
    /\ gone \cap shown = {}
    /\ \A w \in Reviewable \cap gone : note[w] = "shown" => Group(w, linked) \cap shown # {}

\* A verdict or note is deleted only with a ride intervals.icu no longer
\* has, in any upload: a wrong list or a date move only hides it.
ReviewIsNeverLost ==
    \A w \in Reviewable : note[w] = "lost" => Group(w, linked) \cap upstream = {}

\* Once an import has stored an answer from intervals.icu, no ride it
\* carried is retired.
AnsweredRideIsNotRetired ==
    phase = "idle" => retired \cap answered = {}

\* A partial list retires nothing.
PartialListRetiresNothing ==
    ~partialRetired

\* A reconcile retires only rides whose stored date is in its window.
ReconcileStaysInItsWindow ==
    ~outsideRetired

\* An empty list retires nothing while rides are stored in the window.
EmptyListRetiresNothing ==
    ~emptyRetired

\* A capture whose store steps fail retires nothing.
FailedCaptureRetiresNothing ==
    ~failedRetired

\* A deleted ride's verdict and note show on its file uploaded again between
\* syncs, before a sync retired the deleted ride.
ReuploadKeepsReview ==
    (quickReupload /\ "reupload" \in shown /\ note["ride"] # "none" /\ phase = "idle")
        => note["ride"] = "shown"

(* Witnesses. TLC must find each of these false, or the rule it belongs to *)
(* is about a state the model never reaches.                               *)

WitnessGoneRide ==
    gone = {}

WitnessHiddenReview ==
    \A w \in Reviewable :
        ~(note[w] # "none" /\ Group(w, linked) \cap upstream # {} /\ Group(w, linked) \cap shown = {})

WitnessAnswerRestores ==
    ~restoredByAnswer

WitnessPartialList ==
    fetchKind # "partial"

WitnessRideRetired ==
    retired = {}

WitnessEmptyList ==
    ~(fetchKind = "incident" /\ listing = {})

WitnessCaptureFails ==
    ~captureFailed

WitnessReuploadShown ==
    ~(quickReupload /\ "reupload" \in shown /\ note["ride"] # "none")

TypeOK ==
    /\ upstream \subseteq Rides
    /\ upIn \subseteq Rides
    /\ stored \subseteq Rides
    /\ storedIn \subseteq stored
    /\ retired \subseteq stored
    /\ shown \subseteq stored
    /\ note \in [Reviewable -> {"none", "shown", "parked", "lost"}]
    /\ phase \in {"idle", "fetched", "imported", "reconciled"}
    /\ fetchKind \in {"none", "complete", "incident", "partial", "failed"}
    /\ listing \subseteq Rides
    /\ answered \subseteq Rides
    /\ gone \subseteq Rides
    /\ retiredNow \subseteq Rides
    /\ linked \in BOOLEAN
    /\ quickReupload \in BOOLEAN
    /\ partialRetired \in BOOLEAN
    /\ outsideRetired \in BOOLEAN
    /\ emptyRetired \in BOOLEAN
    /\ failedRetired \in BOOLEAN
    /\ captureFailed \in BOOLEAN
    /\ restoredByAnswer \in BOOLEAN
    /\ syncs \in 0..MaxSyncs
    /\ rebuilds \in 0..MaxRebuilds
    /\ audits \in 0..MaxAudits
    /\ moves \in 0..MaxMoves
=============================================================================
