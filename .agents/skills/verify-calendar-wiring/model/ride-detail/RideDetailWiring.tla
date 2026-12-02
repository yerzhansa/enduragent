---- MODULE RideDetailWiring ----
EXTENDS Naturals

\* Renderer controller/store wiring for Activity review's ride planned-vs-done detail,
\* lap-read polling, file-landing refresh, and laps-landed notifications.
\*
\* Code anchors (sync commit 0a46c925a):
\*   - apps/desktop-renderer/src/activity-review/ride-detail-controller.ts:
\*       createRideDetailController (show, reopen, refresh, dispose, read, LAP_READ_FAILED_POLLS)
\*   - apps/desktop-renderer/src/activity-review/wiring.ts:
\*       startActivityReview (review.publish waitedForFile -> detail.refresh,
\*       detail.publish lapsReadingFor -> review.refresh + ftp.load,
\*       decide -> detail.reopen, store.subscribe shownRideId -> detail.show)
\*   - apps/desktop-renderer/src/page-wiring.ts:
\*       refreshOpenCalendarPage -> activityReviewActions.refresh -> detail.refresh

CONSTANTS
  DetailChecksGenAndDisposed, \* ride-detail-controller.ts:88 checks disposed || mine !== generation
  DetailStopsAtFailedCap,     \* ride-detail-controller.ts:99 stops polling at LAP_READ_FAILED_POLLS
  DetailCancelsPollOnAgain,   \* ride-detail-controller.ts:111,120,141 cancels prior timer via stopPolling()
  LapsLandedGuardsTransition, \* activity-review/wiring.ts:95-96 checks reading === null && lapsReadingFor === next.activityId
  DetailRefreshSkipsLoading   \* ride-detail-controller.ts:135 returns early when state.kind === "loading"

Rides == {"r1", "r2"}
MaxGen == 4
MaxFailedPolls == 2

VARIABLES
  shown,              \* "none" | "r1" | "r2": shownRideId(state) in activity-review/wiring.ts
  disposed,           \* BOOLEAN: controller disposed
  coachDetail,        \* [Rides -> {"pre-file", "reading", "settled"}]
  detailKind,         \* "none" | "loading" | "unavailable" | "ready"
  detailRide,         \* "none" | "r1" | "r2"
  detailVal,          \* "none" | "pre-file" | "reading" | "settled" | "failed"
  gen,                \* 0..MaxGen: generation counter
  failedPolls,        \* 0..(MaxFailedPolls + 1)
  pollTimer,          \* [armed: BOOLEAN, ride: {"none", "r1", "r2"}, mine: 0..MaxGen]
  extraTimerLeaked,   \* TRUE if a second poll timer was armed while one was already armed
  inFlight,           \* SUBSET [ride: Rides, mine: 0..MaxGen, snapshot: {"pre-file", "reading", "settled"}]
  lapsReadingFor,     \* "none" | "r1" | "r2": lapsReadingFor in activity-review/wiring.ts
  lapsNotified,       \* BOOLEAN: at least one valid lapsLanded fired (for witness)
  spuriousLapsNotify, \* TRUE if lapsLanded fired across a ride switch or while still reading
  fileOrSyncArrived,  \* [Rides -> BOOLEAN]: fileLanded or sync updated ride on coach and called detail.refresh()
  refreshRpcFailed    \* [Rides -> BOOLEAN]: a post-file/sync refresh RPC itself failed on the network

vars == <<
  shown, disposed, coachDetail, detailKind, detailRide, detailVal, gen,
  failedPolls, pollTimer, extraTimerLeaked, inFlight, lapsReadingFor,
  lapsNotified, spuriousLapsNotify, fileOrSyncArrived, refreshRpcFailed
>>

IdleTimer == [armed |-> FALSE, ride |-> "none", mine |-> 0]

RequestDomain == [ride: Rides, mine: 0..MaxGen, snapshot: {"pre-file", "reading", "settled"}]

TypeOK ==
  /\ shown \in {"none"} \cup Rides
  /\ disposed \in BOOLEAN
  /\ coachDetail \in [Rides -> {"pre-file", "reading", "settled"}]
  /\ detailKind \in {"none", "loading", "unavailable", "ready"}
  /\ detailRide \in {"none"} \cup Rides
  /\ detailVal \in {"none", "pre-file", "reading", "settled", "failed"}
  /\ gen \in 0..MaxGen
  /\ failedPolls \in 0..(MaxFailedPolls + 1)
  /\ pollTimer.armed \in BOOLEAN
  /\ pollTimer.ride \in {"none"} \cup Rides
  /\ pollTimer.mine \in 0..MaxGen
  /\ extraTimerLeaked \in BOOLEAN
  /\ inFlight \subseteq RequestDomain
  /\ lapsReadingFor \in {"none"} \cup Rides
  /\ lapsNotified \in BOOLEAN
  /\ spuriousLapsNotify \in BOOLEAN
  /\ fileOrSyncArrived \in [Rides -> BOOLEAN]
  /\ refreshRpcFailed \in [Rides -> BOOLEAN]

Init ==
  /\ shown = "none"
  /\ disposed = FALSE
  /\ coachDetail \in {
       [r \in Rides |-> IF r = "r1" THEN "pre-file" ELSE "reading"],
       [r \in Rides |-> IF r = "r1" THEN "reading" ELSE "settled"]
     }
  /\ detailKind = "none"
  /\ detailRide = "none"
  /\ detailVal = "none"
  /\ gen = 0
  /\ failedPolls = 0
  /\ pollTimer = IdleTimer
  /\ extraTimerLeaked = FALSE
  /\ inFlight = {}
  /\ lapsReadingFor = "none"
  /\ lapsNotified = FALSE
  /\ spuriousLapsNotify = FALSE
  /\ fileOrSyncArrived = [r \in Rides |-> FALSE]
  /\ refreshRpcFailed = [r \in Rides |-> FALSE]

\* Activity review shows ride r (activity-review/wiring.ts:174-178 -> detail.show(r)).
ShowRide ==
  \E r \in Rides :
    /\ ~disposed
    /\ shown /= r
    /\ gen < MaxGen
    /\ shown' = r
    /\ gen' = gen + 1
    /\ failedPolls' = 0
    /\ pollTimer' = IF DetailCancelsPollOnAgain THEN IdleTimer ELSE pollTimer
    /\ detailKind' = "loading"
    /\ detailRide' = r
    /\ detailVal' = "none"
    /\ lapsReadingFor' = "none"
    /\ inFlight' = inFlight \cup {[ride |-> r, mine |-> gen + 1, snapshot |-> coachDetail[r]]}
    /\ refreshRpcFailed' = [refreshRpcFailed EXCEPT ![r] = FALSE]
    /\ UNCHANGED <<
         disposed, coachDetail, extraTimerLeaked, lapsNotified,
         spuriousLapsNotify, fileOrSyncArrived
       >>

\* Athlete leaves Activity review or no ride is selected (detail.show(null)).
HideView ==
  /\ ~disposed
  /\ shown /= "none"
  /\ gen < MaxGen
  /\ shown' = "none"
  /\ gen' = gen + 1
  /\ failedPolls' = 0
  /\ pollTimer' = IF DetailCancelsPollOnAgain THEN IdleTimer ELSE pollTimer
  /\ detailKind' = "none"
  /\ detailRide' = "none"
  /\ detailVal' = "none"
  /\ lapsReadingFor' = "none"
  /\ UNCHANGED <<
       disposed, coachDetail, extraTimerLeaked, inFlight, lapsNotified,
       spuriousLapsNotify, fileOrSyncArrived, refreshRpcFailed
     >>

\* Coach finishes parsing laps for ride r.
CoachLapsSettle ==
  \E r \in Rides :
    /\ coachDetail[r] = "reading"
    /\ coachDetail' = [coachDetail EXCEPT ![r] = "settled"]
    /\ UNCHANGED <<
         shown, disposed, detailKind, detailRide, detailVal, gen, failedPolls,
         pollTimer, extraTimerLeaked, inFlight, lapsReadingFor, lapsNotified,
         spuriousLapsNotify, fileOrSyncArrived, refreshRpcFailed
       >>

\* File check lands ride r's file (wiring.ts:76-79) or sync finishes (page-wiring.ts:28 -> wiring.ts:144),
\* updating coach state from "pre-file" to "settled" and calling detail.refresh().
FileOrSyncLands ==
  \E r \in Rides :
    /\ ~disposed
    /\ shown = r
    /\ coachDetail[r] = "pre-file"
    /\ gen < MaxGen
    /\ coachDetail' = [coachDetail EXCEPT ![r] = "settled"]
    /\ fileOrSyncArrived' = [fileOrSyncArrived EXCEPT ![r] = TRUE]
    /\ refreshRpcFailed' = [refreshRpcFailed EXCEPT ![r] = FALSE]
    /\ IF DetailRefreshSkipsLoading THEN
         IF detailKind \notin {"ready", "unavailable"} THEN
           \* ride-detail-controller.ts:135 returns early during "loading", dropping the refresh!
           UNCHANGED <<gen, pollTimer, inFlight>>
         ELSE
           /\ gen' = gen + 1
           /\ pollTimer' = IF DetailCancelsPollOnAgain THEN IdleTimer ELSE pollTimer
           /\ inFlight' = inFlight \cup {[ride |-> detailRide, mine |-> gen + 1, snapshot |-> "settled"]}
       ELSE
         IF detailKind = "none" THEN
           UNCHANGED <<gen, pollTimer, inFlight>>
         ELSE
           /\ gen' = gen + 1
           /\ pollTimer' = IF DetailCancelsPollOnAgain THEN IdleTimer ELSE pollTimer
           /\ inFlight' = inFlight \cup {[ride |-> detailRide, mine |-> gen + 1, snapshot |-> "settled"]}
    /\ UNCHANGED <<
         shown, disposed, detailKind, detailRide, detailVal, failedPolls,
         extraTimerLeaked, lapsReadingFor, lapsNotified, spuriousLapsNotify
       >>

\* Sync refreshes an already-reading ride without changing its ride id (wiring.ts:105 -> detail.refresh()).
RefreshWhileReading ==
  /\ ~disposed
  /\ shown /= "none"
  /\ detailKind = "ready"
  /\ detailVal = "reading"
  /\ gen < MaxGen
  /\ gen' = gen + 1
  /\ pollTimer' = IF DetailCancelsPollOnAgain THEN IdleTimer ELSE pollTimer
  /\ inFlight' = inFlight \cup {[ride |-> detailRide, mine |-> gen + 1, snapshot |-> coachDetail[detailRide]]}
  /\ UNCHANGED <<
       shown, disposed, coachDetail, detailKind, detailRide, detailVal,
       failedPolls, extraTimerLeaked, lapsReadingFor, lapsNotified,
       spuriousLapsNotify, fileOrSyncArrived, refreshRpcFailed
     >>

\* Armed 1.5s lap-read poll timer fires (ride-detail-controller.ts:103-106).
PollTimerFires ==
  /\ pollTimer.armed
  /\ pollTimer.ride \in Rides
  /\ pollTimer' = IdleTimer
  /\ inFlight' = inFlight \cup {[
       ride |-> pollTimer.ride,
       mine |-> pollTimer.mine,
       snapshot |-> coachDetail[pollTimer.ride]
     ]}
  /\ UNCHANGED <<
       shown, disposed, coachDetail, detailKind, detailRide, detailVal, gen,
       failedPolls, extraTimerLeaked, lapsReadingFor, lapsNotified,
       spuriousLapsNotify, fileOrSyncArrived, refreshRpcFailed
     >>

\* An in-flight ride-plan-detail RPC resolves with status = "ride-plan-detail".
ReadResolvesOk ==
  \E req \in inFlight :
    /\ inFlight' = inFlight \ {req}
    /\ IF DetailChecksGenAndDisposed /\ (disposed \/ req.mine /= gen) THEN
         UNCHANGED <<
           detailKind, detailRide, detailVal, failedPolls, pollTimer,
           extraTimerLeaked, lapsReadingFor, lapsNotified, spuriousLapsNotify
         >>
       ELSE
         LET
           readingNow == IF req.snapshot = "reading" THEN req.ride ELSE "none"
           landed ==
             IF LapsLandedGuardsTransition THEN
               readingNow = "none" /\ lapsReadingFor = req.ride
             ELSE
               lapsReadingFor /= "none"
           spurious == landed /\ (readingNow /= "none" \/ lapsReadingFor /= req.ride)
         IN
           /\ failedPolls' = 0
           /\ detailKind' = "ready"
           /\ detailRide' = req.ride
           /\ detailVal' = req.snapshot
           /\ lapsReadingFor' = readingNow
           /\ lapsNotified' = (lapsNotified \/ (landed /\ ~spurious))
           /\ spuriousLapsNotify' = (spuriousLapsNotify \/ spurious)
           /\ IF req.snapshot = "reading" THEN
                /\ extraTimerLeaked' = (extraTimerLeaked \/ pollTimer.armed)
                /\ pollTimer' = [armed |-> TRUE, ride |-> req.ride, mine |-> req.mine]
              ELSE
                /\ UNCHANGED <<pollTimer, extraTimerLeaked>>
    /\ UNCHANGED <<shown, disposed, coachDetail, gen, fileOrSyncArrived, refreshRpcFailed>>

\* An in-flight ride-plan-detail RPC rejects or returns non-detail (ride-detail-controller.ts:93-106).
ReadResolvesFail ==
  \E req \in inFlight :
    /\ inFlight' = inFlight \ {req}
    /\ IF DetailChecksGenAndDisposed /\ (disposed \/ req.mine /= gen) THEN
         UNCHANGED <<
           detailKind, detailRide, detailVal, failedPolls, pollTimer,
           extraTimerLeaked, lapsReadingFor, lapsNotified, spuriousLapsNotify,
           refreshRpcFailed
         >>
       ELSE
         /\ refreshRpcFailed' =
              IF fileOrSyncArrived[req.ride] /\ req.snapshot = "settled" THEN
                [refreshRpcFailed EXCEPT ![req.ride] = TRUE]
              ELSE
                refreshRpcFailed
         /\ IF detailKind /= "ready" \/ detailRide /= req.ride THEN
              /\ detailKind' = "unavailable"
              /\ detailRide' = req.ride
              /\ detailVal' = "none"
              /\ lapsReadingFor' = "none"
              /\ UNCHANGED <<failedPolls, pollTimer, extraTimerLeaked, lapsNotified, spuriousLapsNotify>>
            ELSE IF detailVal = "reading" THEN
              LET nextFailed == IF failedPolls <= MaxFailedPolls THEN failedPolls + 1 ELSE failedPolls IN
                IF DetailStopsAtFailedCap /\ nextFailed >= MaxFailedPolls THEN
                  /\ failedPolls' = nextFailed
                  /\ detailVal' = "failed"
                  /\ lapsReadingFor' = "none"
                  /\ lapsNotified' = (lapsNotified \/ lapsReadingFor = req.ride)
                  /\ UNCHANGED <<detailKind, detailRide, pollTimer, extraTimerLeaked, spuriousLapsNotify>>
                ELSE
                  /\ failedPolls' = nextFailed
                  /\ extraTimerLeaked' = (extraTimerLeaked \/ pollTimer.armed)
                  /\ pollTimer' = [armed |-> TRUE, ride |-> req.ride, mine |-> req.mine]
                  /\ UNCHANGED <<detailKind, detailRide, detailVal, lapsReadingFor, lapsNotified, spuriousLapsNotify>>
            ELSE
              UNCHANGED <<
                detailKind, detailRide, detailVal, failedPolls, pollTimer,
                extraTimerLeaked, lapsReadingFor, lapsNotified, spuriousLapsNotify
              >>
    /\ UNCHANGED <<shown, disposed, coachDetail, gen, fileOrSyncArrived>>

\* Activity review wiring disposes (activity-review/wiring.ts:183 -> detail.dispose()).
DisposeController ==
  /\ ~disposed
  /\ disposed' = TRUE
  /\ gen' = IF gen < MaxGen THEN gen + 1 ELSE gen
  /\ pollTimer' = IF DetailCancelsPollOnAgain THEN IdleTimer ELSE pollTimer
  /\ UNCHANGED <<
       shown, coachDetail, detailKind, detailRide, detailVal, failedPolls,
       extraTimerLeaked, inFlight, lapsReadingFor, lapsNotified,
       spuriousLapsNotify, fileOrSyncArrived, refreshRpcFailed
     >>

Next ==
  \/ ShowRide
  \/ HideView
  \/ CoachLapsSettle
  \/ FileOrSyncLands
  \/ RefreshWhileReading
  \/ PollTimerFires
  \/ ReadResolvesOk
  \/ ReadResolvesFail
  \/ DisposeController

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Rule 1 (holds on 96031cc80):
\* Displayed detail and any armed poll timer always match the currently shown ride,
\* and are cleared when hidden or disposed.
DetailMatchesShownRide ==
  /\ (~disposed /\ shown = "none") => (detailKind = "none" /\ ~pollTimer.armed)
  /\ (~disposed /\ shown /= "none" /\ detailKind \in {"ready", "unavailable"}) => (detailRide = shown)
  /\ pollTimer.armed => (~disposed /\ pollTimer.ride = shown /\ detailKind = "ready" /\ detailVal = "reading")

\* Rule 2 (holds on 96031cc80):
\* At most one lap-poll timer is armed, only while reading, and consecutive poll failures
\* stop polling and transition to failed once the cap is reached.
LapPollingBoundedAndIdleWhenSettled ==
  /\ ~extraTimerLeaked
  /\ failedPolls <= MaxFailedPolls
  /\ (detailKind = "ready" /\ detailVal = "reading") => (failedPolls < MaxFailedPolls)
  /\ (detailKind /= "ready" \/ detailVal /= "reading") => ~pollTimer.armed

\* Rule 3 (holds on 96031cc80):
\* lapsLanded triggers review.refresh() + ftp.load() only when the same ride transitions
\* out of reading, never on intermediate polls or across a ride switch.
LapsLandedNotifiesOncePerRide ==
  ~spuriousLapsNotify

\* Rule 4 (REAL FINDING on 96031cc80 - detail.refresh() returns early during "loading"):
\* Once a ride's file lands or a sync updates it (and the post-file refresh RPC did not
\* fail on the network) and all reads settle, a ready ride detail never stays on "pre-file".
DetailCatchesUpAfterFileOrSync ==
  \A r \in Rides :
    (~disposed /\ shown = r /\ fileOrSyncArrived[r] /\ ~refreshRpcFailed[r] /\
      inFlight = {} /\ ~pollTimer.armed /\ detailKind = "ready" /\ detailRide = r) =>
      (detailVal /= "pre-file")

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessSwitchedBetweenRides ==
  ~(shown = "r2" /\ detailKind = "ready" /\ detailRide = "r2" /\ detailVal = "settled")

WitnessPollFailedCapReached ==
  ~(detailKind = "ready" /\ detailVal = "failed")

WitnessLapsLandedFired ==
  ~lapsNotified

WitnessFileOrSyncSettled ==
  ~(shown = "r1" /\ fileOrSyncArrived["r1"] /\ inFlight = {} /\ detailKind = "ready")

====
