----------------------- MODULE DownloadAfterDisconnect -----------------------
(***************************************************************************)
(* A Disconnect of intervals.icu stops the running download of training    *)
(* data before it knows if it may remove the key. It can then be refused   *)
(* (a reply started, the key comes from the environment) or fail (the      *)
(* settings file cannot be written, its time limit passes, its caller goes *)
(* away). The key stays, so the download has to run again by itself. This  *)
(* module checks that against a second Disconnect, a sync that waits       *)
(* behind the Disconnect, and the end of the coach process.                *)
(*                                                                         *)
(* Left out: a Disconnect that finds a reply running is refused before it  *)
(* stops anything (composition.ts refuseWhileReplying), and a download     *)
(* that fails by itself. A download is one thing here: that it also goes   *)
(* on with older data is in disconnect-keeps-the-download.test.ts.         *)
(* CoachConnection.tla has the way of a Disconnect through the app;        *)
(* SwapLanes.tla in verify-coach-change has the locks.                     *)
(*                                                                         *)
(* Each CONSTANT is one fact about the code; scripts/check.ts reads it     *)
(* from the code before it runs TLC.                                       *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS
    \* operations.ts configureRuntime: every way out of a Disconnect starts the
    \* download again that a Disconnect stopped, when the coach still has a key.
    DownloadsAgain,
    \* store-runtime.ts runWindowInternal: a window reads the key when it starts.
    ReadsKeyAtStart,
    \* The download that starts again ends when the coach process is told to stop.
    StopsAtQuit

MaxSyncs == 2

Disconnects == {"first", "second"}
Downloads == {"sync", "again"}

VARIABLES
    key,      \* the coach's key: "in-use" | "gone"
    lane,     \* who holds the window lane: "free", a download or a Disconnect
    aborted,  \* the download on the lane was told to stop
    queue,    \* who waits for the window lane, in order
    disc,     \* [Disconnects -> "idle" | "waits" | "applies" | "ended" | "done"]
    pending,  \* windowStops: Disconnects that stop each download that gets the lane
    stopped,  \* Disconnects that noted that they stopped a download
    lost,     \* a Disconnect stopped a download, and none has finished since
    syncs,    \* syncs left: the first one, a scheduled one, "Sync now"
    quit,     \* the coach process was told to stop
    late      \* a download started after that

vars == <<key, lane, aborted, queue, disc, pending, stopped, lost, syncs, quit, late>>

-----------------------------------------------------------------------------
(* Downloads *)

SyncStarts ==
    /\ ~quit /\ syncs > 0
    /\ syncs' = syncs - 1
    /\ queue' = Append(queue, "sync")
    /\ UNCHANGED <<key, lane, aborted, disc, pending, stopped, lost, quit, late>>

EndsAtOnce(download) ==
    \/ quit /\ (download = "again" => StopsAtQuit)
    \/ key = "gone" /\ (download = "again" => ReadsKeyAtStart)

\* store-runtime.ts admit(): the next waiter gets the window lane. A download that
\* gets it while a Disconnect is pending is stopped before it starts. The Disconnect
\* that was pressed first notes it; the others find it stopped already.
FirstPending == IF "first" \in pending THEN {"first"} ELSE pending

LaneGrants ==
    /\ lane = "free" /\ queue # <<>>
    /\ queue' = Tail(queue)
    /\ LET next == Head(queue) IN
       CASE next \in Disconnects ->
            /\ lane' = next
            /\ disc' = [disc EXCEPT ![next] = "applies"]
            /\ UNCHANGED <<aborted, stopped, lost, late>>
         [] next \in Downloads /\ EndsAtOnce(next) ->
            UNCHANGED <<lane, disc, aborted, stopped, lost, late>>
         [] OTHER ->
            /\ lane' = next
            /\ aborted' = (pending # {})
            /\ stopped' = stopped \cup FirstPending
            /\ lost' = (lost \/ pending # {})
            /\ late' = (late \/ quit)
            /\ UNCHANGED disc
    /\ UNCHANGED <<key, pending, syncs, quit>>

DownloadLeaves ==
    /\ lane \in Downloads
    /\ lane' = "free"
    /\ aborted' = FALSE
    /\ lost' = (lost /\ aborted)
    /\ UNCHANGED <<key, queue, disc, pending, stopped, syncs, quit, late>>

-----------------------------------------------------------------------------
(* Disconnect *)

\* operations.ts configureRuntime -> store-runtime.ts abortActiveWindow, then
\* runOutsideWindow.
AthleteDisconnects(d) ==
    /\ ~quit /\ key = "in-use" /\ disc[d] = "idle"
    /\ d = "second" => disc["first"] # "idle"
    /\ disc' = [disc EXCEPT ![d] = "waits"]
    /\ pending' = pending \cup {d}
    /\ queue' = Append(queue, d)
    /\ IF lane \in Downloads /\ ~aborted
       THEN aborted' = TRUE /\ stopped' = stopped \cup {d} /\ lost' = TRUE
       ELSE UNCHANGED <<aborted, stopped, lost>>
    /\ UNCHANGED <<key, lane, syncs, quit, late>>

\* The way out of applyRuntimeConfig. Downloads may run again before the lane goes on,
\* also after an error.
DisconnectEnds(d, how) ==
    /\ lane = d
    /\ lane' = "free"
    /\ disc' = [disc EXCEPT ![d] = "ended"]
    /\ key' = IF how \in {"removed", "removed-then-threw"} THEN "gone" ELSE key
    /\ pending' = pending \ {d}
    /\ UNCHANGED <<aborted, queue, stopped, lost, syncs, quit, late>>

\* configured.finally in configureRuntime.
DisconnectLeaves(d) ==
    /\ disc[d] = "ended"
    /\ disc' = [disc EXCEPT ![d] = "done"]
    /\ IF DownloadsAgain
       THEN /\ stopped' = stopped \ {d}
            /\ queue' = IF d \in stopped /\ key = "in-use" /\ ~(quit /\ StopsAtQuit)
                        THEN Append(queue, "again") ELSE queue
       ELSE UNCHANGED <<stopped, queue>>
    /\ UNCHANGED <<key, lane, aborted, pending, lost, syncs, quit, late>>

-----------------------------------------------------------------------------
\* composition.ts close().
CoachQuits ==
    /\ ~quit
    /\ quit' = TRUE
    /\ aborted' = (lane \in Downloads)
    /\ UNCHANGED <<key, lane, queue, disc, pending, stopped, lost, syncs, late>>

\* Steps that happen with no athlete click and no outside event.
Automatic ==
    \/ LaneGrants \/ DownloadLeaves
    \/ \E d \in Disconnects :
         \/ \E how \in {"removed", "refused", "threw", "removed-then-threw"} :
              DisconnectEnds(d, how)
         \/ DisconnectLeaves(d)

Outside == SyncStarts \/ CoachQuits \/ \E d \in Disconnects : AthleteDisconnects(d)

AllSettled ==
    /\ ~ENABLED (Automatic \/ Outside)
    /\ UNCHANGED vars

Init ==
    /\ key = "in-use" /\ lane = "free" /\ aborted = FALSE /\ queue = <<>>
    /\ disc = [d \in Disconnects |-> "idle"] /\ pending = {}
    /\ stopped = {} /\ lost = FALSE /\ syncs = MaxSyncs
    /\ quit = FALSE /\ late = FALSE

Next == Automatic \/ Outside \/ AllSettled

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* The rules. Each states what the athlete is promised. *)

Quiescent == ~ENABLED Automatic

\* 592: once nothing is left to run by itself, no download is lost to a Disconnect
\* that left the key in use.
StoppedDownloadRunsAgain ==
    (Quiescent /\ key = "in-use" /\ ~quit) => ~lost

NoDownloadUsesARemovedKey ==
    lane \in Downloads => key = "in-use"

NoDownloadStartsAfterQuit == ~late

(* Witnesses. TLC must find each of these false, or the rule above it is   *)
(* about a state the model never reaches.                                   *)

WitnessBothDisconnectsStopped ==
    ~(lost /\ key = "in-use" /\ \A d \in Disconnects : disc[d] = "done")

WitnessRemovedAfterAFailure ==
    ~(key = "gone" /\ disc["first"] = "done" /\ lane = "second")

WitnessQuitWithAStoppedDownload ==
    ~(quit /\ "first" \in stopped /\ disc["first"] = "ended")

TypeOK ==
    /\ key \in {"in-use", "gone"}
    /\ lane \in {"free"} \cup Downloads \cup Disconnects
    /\ \A i \in 1..Len(queue) : queue[i] \in Downloads \cup Disconnects
    /\ disc \in [Disconnects -> {"idle", "waits", "applies", "ended", "done"}]
    /\ pending \subseteq Disconnects /\ stopped \subseteq Disconnects
    /\ {aborted, lost, quit, late} \subseteq BOOLEAN
    /\ syncs \in 0..MaxSyncs
=============================================================================
