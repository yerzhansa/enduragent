---------------------------- MODULE RideRetirement ----------------------------
(***************************************************************************)
(* Rides deleted on intervals.icu leaving the app. Each sync's reference  *)
(* capture lists the activities in its window, the last 84 days, with one *)
(* request. When that list is complete, the coach retires every stored    *)
(* ride dated in the window that the list no longer has, and every later  *)
(* rebuild of the store's derived rows leaves retired rides out.          *)
(*                                                                         *)
(* Each action names the code it models. The coverage table in SKILL.md   *)
(* gives the file and function for every action. Each CONSTANT is one     *)
(* fact about the code; scripts/check.ts reads it from the code before it *)
(* runs TLC, so the model runs with what the code does today.             *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS
    \* coach/src/capture.ts: the capture reconciles the window it fetched
    \* (reconcileUpstreamWindow) before it imports the listed rides.
    ReconcilesWindow,
    \* capture.ts reconciles only when the activity inventory is complete, and
    \* sync-intervals-icu activity-inventory.ts calls a list complete only
    \* when it is an array and every row carries an id.
    CompleteFetchOnly,
    \* kernel upstream-retirement.ts planRetirement: only stored rides dated
    \* inside the window retire.
    WindowBounded,
    \* kernel dedup-rekey.ts runGlobalReplan: every rebuild of the derived
    \* rows leaves retired rides and their own FIT files out, and an import
    \* that brings a retired id or a retired file's bytes takes that rebuild
    \* (kernel-node import-files.ts importWith).
    ReplanHonoursRetirement,
    \* runGlobalReplan clears the verdict, note, file read and plan match of
    \* every ride a reconcile removes, and moves a kept ride's verdict, note
    \* and plan match to its new key (settleRideStateInTransaction). A ride
    \* here is the athlete's ride, whatever session key it has.
    ClearsVanishedReviews

\* Bounds. Each actor acts at most this often in one behavior.
MaxSyncs == 3     \* reference captures (Sync now or a scheduled sync)
MaxRebuilds == 1  \* later rebuilds of the derived rows

\* "ride" and "typed" are dated inside the capture's window, "old" before it.
\* "typed" is a ride the athlete typed in on intervals.icu. "retyped" is the
\* same ride typed in again after the athlete deleted it, under a new id.
Rides == {"ride", "typed", "retyped", "old"}
InWindow == {"ride", "typed", "retyped"}

VARIABLES
    upstream,   \* rides intervals.icu has
    stored,     \* rides the store has a source record for (source_record)
    retired,    \* rides with a retirement row (source_record_retirement)
    shown,      \* rides with a session row: Calendar, Activity review, the coach's history
    reviewed,   \* rides with a verdict or a note (activity_review)
    phase,      \* the running capture: "idle" | "fetched"
    fetchKind,  \* the last fetch of the window: "none" | "complete" | "partial" | "failed"
    listing,    \* the rides the last fetch listed with an id
    gone,       \* stored rides in the window that the last complete fetch did not list
    syncs,      \* captures run so far
    rebuilds    \* later rebuilds so far

vars == <<upstream, stored, retired, shown, reviewed, phase, fetchKind, listing, gone,
          syncs, rebuilds>>

\* What a rebuild of the derived rows (runGlobalReplan) shows.
Rebuilt(rides, retiredRides) ==
    IF ReplanHonoursRetirement THEN rides \ retiredRides ELSE rides

(* The athlete, on intervals.icu and in the app. *)

AthleteDeletesRide ==
    \E r \in upstream :
        /\ upstream' = upstream \ {r}
        /\ UNCHANGED <<stored, retired, shown, reviewed, phase, fetchKind, listing, gone,
                       syncs, rebuilds>>

\* The athlete types the deleted ride in again; intervals.icu gives it a new id.
AthleteRetypesRide ==
    /\ "typed" \notin upstream
    /\ "retyped" \notin upstream \cup stored
    /\ upstream' = upstream \cup {"retyped"}
    /\ UNCHANGED <<stored, retired, shown, reviewed, phase, fetchKind, listing, gone,
                   syncs, rebuilds>>

\* Activity review: a verdict or a note on a ride the app shows.
AthleteWritesVerdict ==
    \E r \in shown \ reviewed :
        /\ reviewed' = reviewed \cup {r}
        /\ UNCHANGED <<upstream, stored, retired, shown, phase, fetchKind, listing, gone,
                       syncs, rebuilds>>

(* The coach's reference capture. *)

\* reference-capture-source.ts: one GET /activities?oldest&newest for the
\* whole window. A non-200 or oversize answer throws (failed). Rows with no
\* usable id make the inventory partial; the rest are still imported.
SyncFetches ==
    /\ phase = "idle"
    /\ syncs < MaxSyncs
    /\ \/ /\ fetchKind' = "complete"
          /\ listing' = upstream \cap InWindow
       \/ /\ fetchKind' = "partial"
          /\ listing' \in SUBSET (upstream \cap InWindow)
          /\ listing' # upstream \cap InWindow
       \/ /\ fetchKind' = "failed"
          /\ listing' = {}
    /\ phase' = "fetched"
    /\ syncs' = syncs + 1
    /\ UNCHANGED <<upstream, stored, retired, shown, reviewed, gone, rebuilds>>

\* capture.ts: reconcile the window (retire what the list no longer has,
\* restore what it lists again, rebuild and clear the removed rides' review
\* rows), then import the listed rides. A failed fetch persists nothing.
SyncStores ==
    /\ phase = "fetched"
    /\ LET reconciles == /\ ReconcilesWindow
                         /\ fetchKind # "failed"
                         /\ (fetchKind = "complete" \/ ~CompleteFetchOnly)
           scope == IF WindowBounded THEN stored \cap InWindow ELSE stored
           nowRetired == IF reconciles THEN (retired \ listing) \cup (scope \ listing)
                         ELSE retired
           afterReconcile == IF reconciles /\ nowRetired # retired
                             THEN Rebuilt(stored, nowRetired)
                             ELSE shown
       IN /\ retired' = nowRetired
          /\ reviewed' = IF reconciles /\ ClearsVanishedReviews
                         THEN reviewed \cap afterReconcile
                         ELSE reviewed
          /\ IF fetchKind = "failed"
             THEN UNCHANGED <<stored, shown>>
             ELSE /\ stored' = stored \cup listing
                  /\ shown' = afterReconcile \cup listing
          /\ gone' = IF fetchKind = "complete" THEN (stored \cap InWindow) \ listing ELSE gone
    /\ phase' = "idle"
    /\ UNCHANGED <<upstream, fetchKind, listing, syncs, rebuilds>>

\* Any later full rebuild: a rename or re-key, an import on the slow path,
\* or an import that carries a retired id (import-files.ts importWith).
StoreRebuilds ==
    /\ rebuilds < MaxRebuilds
    /\ phase = "idle"
    /\ shown' = Rebuilt(stored, retired)
    /\ rebuilds' = rebuilds + 1
    /\ UNCHANGED <<upstream, stored, retired, reviewed, phase, fetchKind, listing, gone, syncs>>

AllSettled ==
    /\ phase = "idle"
    /\ UNCHANGED vars

Init ==
    /\ upstream = {"ride", "typed", "old"}
    /\ stored = upstream
    /\ retired = {}
    /\ shown = upstream
    /\ reviewed = {}
    /\ phase = "idle"
    /\ fetchKind = "none"
    /\ listing = {}
    /\ gone = {}
    /\ syncs = 0
    /\ rebuilds = 0

Next ==
    \/ AthleteDeletesRide
    \/ AthleteRetypesRide
    \/ AthleteWritesVerdict
    \/ SyncFetches
    \/ SyncStores
    \/ StoreRebuilds
    \/ AllSettled

Spec == Init /\ [][Next]_vars

(* Rules. *)

\* A ride intervals.icu still has never leaves the app: not after a partial
\* or failed fetch, and not when it is dated before the fetched window.
RideOnIntervalsIsNeverRetired ==
    retired \cap upstream = {}

\* Once a sync has fully fetched the window, no ride intervals.icu no longer
\* has in that window is shown, and none keeps a verdict or a note.
DeletedRideLeavesAfterFullSync ==
    gone \cap (shown \cup reviewed) = {}

(* Witnesses. TLC must find each of these false, or the rule above it is   *)
(* about a state the model never reaches.                                   *)

WitnessRideRetired ==
    retired = {}

WitnessGoneRide ==
    gone = {}

TypeOK ==
    /\ upstream \subseteq Rides
    /\ stored \subseteq Rides
    /\ retired \subseteq stored
    /\ shown \subseteq stored
    /\ reviewed \subseteq Rides
    /\ phase \in {"idle", "fetched"}
    /\ fetchKind \in {"none", "complete", "partial", "failed"}
    /\ listing \subseteq InWindow
    /\ gone \subseteq InWindow
    /\ syncs \in 0..MaxSyncs
    /\ rebuilds \in 0..MaxRebuilds
=============================================================================
