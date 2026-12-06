---------------------- MODULE LifeHappenedController ----------------------
\* The Calendar's Life happened controller in the renderer:
\* apps/desktop-renderer/src/calendar/life-happened-controller.ts and
\* apps/desktop-renderer/src/calendar/life-happened-wiring.ts.
\*
\* One step per synchronous stretch of code. run() is split at its two
\* awaits: the RPC (call, preview or apply) and deps.refresh(). Everything
\* before the first await belongs to the step that starts the action.
\*
\* `pending` is the one status='preview' row the coach daemon keeps per Plan,
\* as the Calendar shows it: a confirm under today's workout ("today": a tap
\* that needs the intervals.icu confirm, or Keep it easy) or the I feel
\* better confirm under the banner ("banner").

CONSTANTS
  SurfaceSwitchWaitsForRun,
  FeelBetterChecksBusyFirst,
  RunGuardsBusy,
  ConfirmRoutesBySurface,
  DisposeUnbindsActions

VARIABLES
  open,
  busy,
  error,
  stage,
  runKind,
  runSurface,
  runCloses,
  outcome,
  pending,
  disposed,
  wrongSurface,
  overlap,
  confirmIgnored,
  rpcAfterDispose,
  switchedWhileBusy,
  feelBetterWhileBusy,
  confirmPressed

vars == <<
  open, busy, error, stage, runKind, runSurface, runCloses, outcome,
  pending, disposed, wrongSurface, overlap, confirmIgnored, rpcAfterDispose,
  switchedWhileBusy, feelBetterWhileBusy, confirmPressed
>>

Ghosts == <<
  wrongSurface, overlap, confirmIgnored, rpcAfterDispose,
  switchedWhileBusy, feelBetterWhileBusy, confirmPressed
>>

Run == << busy, error, stage, runKind, runSurface, runCloses, outcome >>

Surfaces == {"none", "today", "banner"}

TypeOK ==
  /\ open \in Surfaces
  /\ busy \in BOOLEAN
  /\ error \in BOOLEAN
  /\ stage \in {"idle", "rpc", "refresh"}
  /\ runKind \in {"none", "tap", "keepEasy", "feelBetter", "approve", "notNow"}
  /\ runSurface \in Surfaces
  /\ runCloses \in BOOLEAN
  /\ outcome \in {"none", "ok", "failed"}
  /\ pending \in Surfaces
  /\ disposed \in BOOLEAN
  /\ wrongSurface \in BOOLEAN
  /\ overlap \in BOOLEAN
  /\ confirmIgnored \in BOOLEAN
  /\ rpcAfterDispose \in BOOLEAN
  /\ switchedWhileBusy \in BOOLEAN
  /\ feelBetterWhileBusy \in BOOLEAN
  /\ confirmPressed \in BOOLEAN

Init ==
  /\ open = "none"
  /\ busy = FALSE
  /\ error = FALSE
  /\ stage = "idle"
  /\ runKind = "none"
  /\ runSurface = "none"
  /\ runCloses = FALSE
  /\ outcome = "none"
  /\ pending \in Surfaces
  /\ disposed = FALSE
  /\ wrongSurface = FALSE
  /\ overlap = FALSE
  /\ confirmIgnored = FALSE
  /\ rpcAfterDispose = FALSE
  /\ switchedWhileBusy = FALSE
  /\ feelBetterWhileBusy = FALSE
  /\ confirmPressed = FALSE

\* The UI reaches the controller only through store.lifeHappenedActions,
\* which dispose() sets to null.
ActionsBound == ~disposed \/ ~DisposeUnbindsActions

\* run(work, after): `if (state.busy) return; patch({ busy: true, error: null })`,
\* then work() up to its RPC. `surface` is state.open at that moment.
StartRun(kind, surface, closes) ==
  IF busy /\ RunGuardsBusy
  THEN UNCHANGED << Run, overlap, rpcAfterDispose >>
  ELSE
    /\ overlap' = (overlap \/ busy)
    /\ rpcAfterDispose' = (rpcAfterDispose \/ disposed)
    /\ busy' = TRUE
    /\ error' = FALSE
    /\ stage' = "rpc"
    /\ runKind' = kind
    /\ runSurface' = surface
    /\ runCloses' = closes
    /\ outcome' = "none"

\* LifeHappenedCard's Popover onOpenChange(true) calls actions.open("today").
AthleteOpensToday ==
  /\ ActionsBound
  /\ open # "today"
  /\ open' = "today"
  /\ error' = FALSE
  /\ switchedWhileBusy' = (switchedWhileBusy \/ busy)
  /\ UNCHANGED << busy, stage, runKind, runSurface, runCloses, outcome, pending, disposed,
                  wrongSurface, overlap, confirmIgnored, rpcAfterDispose,
                  feelBetterWhileBusy, confirmPressed >>

\* Either Popover's onOpenChange(false) calls actions.close().
AthleteCloses ==
  /\ ActionsBound
  /\ (open # "none" \/ error)
  /\ open' = "none"
  /\ error' = FALSE
  /\ UNCHANGED << busy, stage, runKind, runSurface, runCloses, outcome, pending, disposed,
                  Ghosts >>

\* KeepingEasyBanner's Popover onOpenChange(true) calls actions.feelBetter():
\* `patch({ open: "banner", error: null })`, return when a confirm is already
\* there, otherwise run() the end-no-hard-training preview. The trigger is
\* never disabled, so this also runs while busy.
AthleteFeelsBetter ==
  /\ ActionsBound
  /\ open # "banner"
  /\ feelBetterWhileBusy' = (feelBetterWhileBusy \/ busy)
  /\ IF FeelBetterChecksBusyFirst /\ busy
     THEN UNCHANGED << open, Run, overlap, rpcAfterDispose, switchedWhileBusy >>
     ELSE
       /\ open' = "banner"
       /\ switchedWhileBusy' = (switchedWhileBusy \/ busy)
       /\ IF pending = "banner"
          THEN /\ error' = FALSE
               /\ UNCHANGED << busy, stage, runKind, runSurface, runCloses, outcome,
                               overlap, rpcAfterDispose >>
          ELSE IF busy /\ RunGuardsBusy
               THEN /\ error' = FALSE
                    /\ UNCHANGED << busy, stage, runKind, runSurface, runCloses, outcome,
                                    overlap, rpcAfterDispose >>
               ELSE StartRun("feelBetter", "banner", FALSE)
  /\ UNCHANGED << pending, disposed, wrongSurface, confirmIgnored, confirmPressed >>

\* The option buttons, the Keep it easy offer, Approve and Not now are disabled
\* while busy, so only feelBetter() reaches run() while busy.
AthleteTaps ==
  /\ ActionsBound
  /\ open = "today"
  /\ pending # "today"
  /\ ~busy
  /\ StartRun("tap", open, FALSE)
  /\ UNCHANGED << open, pending, disposed, wrongSurface, confirmIgnored,
                  switchedWhileBusy, feelBetterWhileBusy, confirmPressed >>

AthleteKeepsEasy ==
  /\ ActionsBound
  /\ open = "today"
  /\ pending # "today"
  /\ ~busy
  /\ StartRun("keepEasy", open, FALSE)
  /\ UNCHANGED << open, pending, disposed, wrongSurface, confirmIgnored,
                  switchedWhileBusy, feelBetterWhileBusy, confirmPressed >>

\* approve() and notNow() pick the change with confirmOpen() at call time:
\* bannerConfirm() on the banner, todayConfirm() otherwise. Approve closes the
\* popover except after a tap confirm; Not now closes only on the banner.
Routed(surface) == IF ConfirmRoutesBySurface THEN surface ELSE "today"

ClosesAfter(kind) ==
  IF open = "banner" THEN {TRUE} ELSE IF kind = "notNow" THEN {FALSE} ELSE BOOLEAN

AthleteConfirms(kind) ==
  /\ ActionsBound
  /\ open \in {"today", "banner"}
  /\ pending = open
  /\ ~busy
  /\ confirmPressed' = TRUE
  /\ IF pending # Routed(open)
     THEN /\ confirmIgnored' = TRUE
          /\ UNCHANGED << Run, overlap, rpcAfterDispose >>
     ELSE /\ confirmIgnored' = confirmIgnored
          /\ \E closes \in ClosesAfter(kind) : StartRun(kind, open, closes)
  /\ UNCHANGED << open, pending, disposed, wrongSurface, switchedWhileBusy,
                  feelBetterWhileBusy >>

\* The awaited RPC settles. One preview row per Plan: a preview from one
\* surface replaces the other surface's confirm.
RpcSettles ==
  /\ stage = "rpc"
  /\ \E ok \in BOOLEAN, needsConfirm \in BOOLEAN :
       /\ (runKind # "tap" => ~needsConfirm)
       /\ outcome' = IF ok THEN "ok" ELSE "failed"
       /\ pending' =
            IF ~ok THEN pending
            ELSE CASE runKind = "tap" -> (IF needsConfirm THEN "today" ELSE "none")
                   [] runKind = "keepEasy" -> "today"
                   [] runKind = "feelBetter" -> "banner"
                   [] OTHER -> "none"
  /\ stage' = "refresh"
  /\ UNCHANGED << open, busy, error, runKind, runSurface, runCloses, disposed, Ghosts >>

\* `await deps.refresh()` settles and run() makes its last patch:
\* `patch(error === null ? { busy: false, error, ...after } : { busy: false, error })`.
RunEnds ==
  /\ stage = "refresh"
  /\ \E refreshFails \in BOOLEAN :
       LET failed == outcome = "failed" \/ refreshFails
           elsewhere == open \notin {"none", runSurface}
           kept == SurfaceSwitchWaitsForRun /\ elsewhere
       IN
         /\ busy' = FALSE
         /\ error' = IF kept THEN error ELSE failed
         /\ open' = IF ~kept /\ ~failed /\ runCloses THEN "none" ELSE open
         /\ wrongSurface' = (wrongSurface \/ (elsewhere /\ (failed \/ runCloses) /\ ~kept))
  /\ stage' = "idle"
  /\ runKind' = "none"
  /\ runSurface' = "none"
  /\ runCloses' = FALSE
  /\ outcome' = "none"
  /\ UNCHANGED << pending, disposed, overlap, confirmIgnored, rpcAfterDispose,
                  switchedWhileBusy, feelBetterWhileBusy, confirmPressed >>

\* startCalendar()'s disposer, which boot.ts runs on pagehide.
Dispose ==
  /\ ~disposed
  /\ disposed' = TRUE
  /\ UNCHANGED << open, Run, pending, Ghosts >>

Next ==
  \/ AthleteOpensToday
  \/ AthleteCloses
  \/ AthleteFeelsBetter
  \/ AthleteTaps
  \/ AthleteKeepsEasy
  \/ AthleteConfirms("approve")
  \/ AthleteConfirms("notNow")
  \/ RpcSettles
  \/ RunEnds
  \/ Dispose

Spec == Init /\ [][Next]_vars

\* --- Rules ---

\* LH-1: a finishing action closes or shows its error only on the surface
\* it started from.
RunEndsOnItsOwnSurface == ~wrongSurface

\* LH-2: an open, idle banner has its I feel better confirm, or an error
\* says why it has none.
FeelBetterAlwaysGetsItsConfirm == ~(open = "banner" /\ ~busy /\ pending # "banner" /\ ~error)

OneActionAtATime == ~overlap

ConfirmActsOnShownSurface == ~confirmIgnored

NoActionAfterDispose == ~rpcAfterDispose

\* --- Witnesses: each must be reachable, so each must fail ---

WitnessSwitchWhileBusy == ~switchedWhileBusy
WitnessFeelBetterWhileBusy == ~feelBetterWhileBusy
WitnessConfirmPressed == ~confirmPressed
WitnessBusyAfterDispose == ~(disposed /\ busy)
=============================================================================
