---------------------------- MODULE RideRetirement ----------------------------
(***************************************************************************)
(* Rides deleted on intervals.icu leaving the app. Each sync's reference  *)
(* capture lists the activities in its window, the last 84 days, with one *)
(* request. When that list is complete, the coach asks intervals.icu      *)
(* about the stored rides dated in the window that the list no longer has *)
(* (GET /activity/{id}), a few each sync, and retires only the rides it   *)
(* answers are not found. A ride it still has is stored again on its new  *)
(* date; a ride it did not ask about waits for a later sync. Every        *)
(* later rebuild of the store's derived rows leaves retired rides out. A  *)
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
EXTENDS Naturals, FiniteSets

CONSTANTS
    \* coach/src/capture.ts: the capture reconciles the window it fetched
    \* (reconcileConfirmedWindow, then reconcileUpstreamWindow).
    ReconcilesWindow,
    \* capture.ts imports the listed rides and stores the rest of the capture
    \* before it reconciles, so the reconcile is its last store step.
    ImportBeforeReconcile,
    \* capture.ts reconciles only when the activity inventory is complete, and
    \* sync-intervals-icu activity-inventory.ts calls a list complete only
    \* when it is an array and every row carries an id.
    CompleteFetchOnly,
    \* kernel upstream-retirement.ts planRetirement and missingFromList: only
    \* stored rides whose stored date is inside the window retire.
    WindowBounded,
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
    \* ride when one of its candidates shows again. KeptAsideReview.tla models
    \* what can hold the ride's place by then.
    ParksReviews,
    \* coach confirmed-window.ts reconcileConfirmedWindow: before it retires a
    \* ride, the capture asks intervals.icu about it (sync-intervals-icu
    \* activity-presence.ts confirmActivities) and retires it only on a
    \* not-found answer (isActivityNotFound). Any other answer keeps it this
    \* sync, and a ride intervals.icu answers with is imported on its date.
    \* planRetirement retires only the ids in the deleted set it is given.
    ConfirmsMissing,
    \* confirmed-window.ts activityChecks: one sync asks about at most
    \* MAX_ACTIVITY_CHECKS of the rides the list left out; the rest wait.
    CapsChecks

\* Bounds. Each actor acts at most this often in one behavior.
MaxSyncs == 3     \* reference captures (Sync now or a scheduled sync)
MaxRebuilds == 1  \* later rebuilds of the derived rows
MaxAudits == 1    \* answers that list rides outside the window (the history audit)
MaxMoves == 1     \* date moves and window advances
MaxWrongAnswers == 1 \* not-found answers for a ride intervals.icu still has
MaxChecks == 1    \* rides one reconcile asks about (the code's MAX_ACTIVITY_CHECKS is 8)

Min(a, b) == IF a < b THEN a ELSE b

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
    partialRetired, outsideRetired, failedRetired, \* what a reconcile ever did
    captureFailed, restoredByAnswer,
    notFound,      \* rides intervals.icu ever answered not found for
    wrongNotFound, \* the rides among them it still had (an intervals.icu fault)
    askedPresent,  \* intervals.icu answered with a ride the list left out
    askFailed,     \* asking about a deleted ride failed, so it stayed
    overAsked,     \* a reconcile asked about more than MaxChecks rides
    deferredAny,   \* a reconcile left rides it did not ask about for a later sync
    syncs, rebuilds, audits, moves

asked == <<notFound, wrongNotFound, askedPresent, askFailed, overAsked, deferredAny>>

vars == <<upstream, upIn, stored, storedIn, retired, shown, note, phase, fetchKind, listing,
          answered, gone, retiredNow, linked, quickReupload, partialRetired, outsideRetired,
          failedRetired, captureFailed, restoredByAnswer, asked, syncs, rebuilds, audits, moves>>

ghosts == <<partialRetired, outsideRetired, failedRetired, captureFailed,
            restoredByAnswer, asked>>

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
                   outsideRetired, failedRetired, captureFailed, asked, syncs,
                   rebuilds, audits, moves>>

\* capture.ts: reconcile the window (reconcileConfirmedWindow). Ask
\* intervals.icu about the rides the list left out, one GET each and at most
\* MaxChecks of them (checked); the rest wait for a later sync (deferred).
\* Retire the rides it answers not found for, import the ones it answers
\* with on their date, restore what the list has again, and rebuild. Asking
\* skips a ride after most failures and stops after a rate limit, a request
\* error or the budget, so any subset of the rides it asks about may get no
\* clear answer (errs) and stay this sync. A reconcile that throws is caught
\* and changes no retirement, the same as every ride in errs. intervals.icu
\* answers not found for a ride it still has at most MaxWrongAnswers times
\* (wrong). Any subset of the rides it answers with may fail to land and
\* stay on their old date.
SyncReconciles ==
    /\ \/ ImportBeforeReconcile /\ phase = "imported"
       \/ ~ImportBeforeReconcile /\ phase = "fetched"
    /\ LET reconciles == ReconcilesWindow /\ (fetchKind # "partial" \/ ~CompleteFetchOnly)
           scope == (IF WindowBounded THEN stored \cap storedIn ELSE stored) \ retired
           missing == IF reconciles THEN scope \ listing ELSE {}
           asks == ConfirmsMissing /\ missing # {}
           deletedIn == ((stored \cap storedIn) \ listing) \ upstream
       IN \E checked \in (IF asks /\ CapsChecks
                          THEN {c \in SUBSET missing :
                                  Cardinality(c) = Min(MaxChecks, Cardinality(missing))}
                          ELSE {missing}) :
          \E errs \in (IF asks THEN SUBSET checked ELSE {{}}) :
          \E wrong \in (IF asks /\ wrongNotFound = {}
                        THEN {{}} \cup {{r} : r \in (checked \cap upstream) \ errs}
                        ELSE {{}}) :
          \E landed \in (IF asks THEN SUBSET ((checked \cap upstream) \ (errs \cup wrong))
                         ELSE {{}}) :
          LET deferred == missing \ checked
              answeredNotFound == ((checked \ upstream) \ errs) \cup wrong
              newly == IF ConfirmsMissing THEN answeredNotFound ELSE missing
              restored == IF reconciles THEN retired \cap listing ELSE {}
              left == (retired \ restored) \cup newly
              seen == IF left # retired THEN Rebuilt(stored, left) ELSE shown
          IN /\ retired' = left
             /\ shown' = seen
             /\ note' = Settled(note, seen, linked)
             /\ retiredNow' = newly
             /\ storedIn' = (storedIn \ landed) \cup (landed \cap upIn)
             /\ answered' = answered \cup landed
             /\ partialRetired' = (partialRetired \/ (fetchKind = "partial" /\ newly # {}))
             /\ outsideRetired' = (outsideRetired \/ newly \ storedIn # {})
             /\ gone' = IF fetchKind = "complete"
                        THEN gone \cup ((deletedIn \ errs) \ deferred)
                        ELSE gone
             /\ notFound' = notFound \cup (IF asks THEN answeredNotFound ELSE {})
             /\ wrongNotFound' = wrongNotFound \cup wrong
             /\ askedPresent' = (askedPresent \/ ((checked \cap upstream) \ (errs \cup wrong)) # {})
             /\ askFailed' = (askFailed \/ errs \ upstream # {})
             /\ overAsked' = (overAsked \/ (asks /\ Cardinality(checked) > MaxChecks))
             /\ deferredAny' = (deferredAny \/ deferred # {})
    /\ phase' = IF ImportBeforeReconcile THEN "idle" ELSE "reconciled"
    /\ UNCHANGED <<upstream, upIn, stored, fetchKind, listing, linked,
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
                   outsideRetired, restoredByAnswer, asked, syncs, rebuilds,
                   audits, moves>>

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
                   outsideRetired, failedRetired, captureFailed, asked, syncs,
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
    /\ failedRetired = FALSE
    /\ captureFailed = FALSE
    /\ restoredByAnswer = FALSE
    /\ notFound = {}
    /\ wrongNotFound = {}
    /\ askedPresent = FALSE
    /\ askFailed = FALSE
    /\ overAsked = FALSE
    /\ deferredAny = FALSE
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

\* Once a sync has fully fetched a list of the window, and intervals.icu
\* answered not found for each ride it deleted from that window, none of
\* them is shown, and none shows a verdict or a note, unless its file came
\* back as a new upload. A ride whose answer was unclear, or that the sync
\* did not ask about, is in gone only from a later sync that got a clear
\* answer for it.
DeletedRideLeavesAfterFullSync ==
    /\ gone \cap shown = {}
    /\ \A w \in Reviewable \cap gone : note[w] = "shown" => Group(w, linked) \cap shown # {}

\* A verdict or note is deleted only with a ride intervals.icu no longer
\* has, in any upload: a wrong answer only hides it.
ReviewIsNeverLost ==
    \A w \in Reviewable : note[w] = "lost" => Group(w, linked) \cap upstream = {}

\* Once an import has stored an answer from intervals.icu, no ride it
\* carried is retired.
AnsweredRideIsNotRetired ==
    phase = "idle" => retired \cap answered = {}

\* A ride intervals.icu still has never leaves the app: not after a list
\* that leaves it out, and not after its date moved out of the window. The
\* one exception is intervals.icu itself answering that it is not found.
RideOnIntervalsIsNeverRetired ==
    retired \cap upstream \subseteq wrongNotFound

\* A ride leaves only after intervals.icu answered that it is not found: a
\* failed request, a timeout, an error or any other answer retires nothing.
RetiredOnlyOnNotFound ==
    retired \subseteq notFound

\* A partial list retires nothing.
PartialListRetiresNothing ==
    ~partialRetired

\* A reconcile retires only rides whose stored date is in its window.
ReconcileStaysInItsWindow ==
    ~outsideRetired

\* One sync asks intervals.icu about at most MaxChecks rides.
ChecksStayCapped ==
    ~overAsked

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

WitnessDeferredCheck ==
    ~deferredAny

WitnessCaptureFails ==
    ~captureFailed

WitnessReuploadShown ==
    ~(quickReupload /\ "reupload" \in shown /\ note["ride"] # "none")

WitnessPresentAnswer ==
    ~askedPresent

WitnessUnclearAnswer ==
    ~askFailed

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
    /\ failedRetired \in BOOLEAN
    /\ captureFailed \in BOOLEAN
    /\ restoredByAnswer \in BOOLEAN
    /\ notFound \subseteq Rides
    /\ wrongNotFound \subseteq Rides
    /\ Cardinality(wrongNotFound) <= MaxWrongAnswers
    /\ askedPresent \in BOOLEAN
    /\ askFailed \in BOOLEAN
    /\ overAsked \in BOOLEAN
    /\ deferredAny \in BOOLEAN
    /\ syncs \in 0..MaxSyncs
    /\ rebuilds \in 0..MaxRebuilds
    /\ audits \in 0..MaxAudits
    /\ moves \in 0..MaxMoves
=============================================================================
