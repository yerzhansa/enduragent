---------------------------- MODULE KeptAsideReview ----------------------------
(***************************************************************************)
(* One ride that leaves the app and comes back, and the rows the app keeps *)
(* under its key: its review (the coach's verdict and the athlete's note)  *)
(* and what the downloads of its file saved. RideRetirement.tla says when  *)
(* a ride leaves and returns; here that is one step, and the rows are      *)
(* modeled one by one.                                                     *)
(*                                                                         *)
(* A text is a review that holds a verdict or a note. Texts are numbered   *)
(* in the order they were written, so a higher number is a newer text.     *)
(*                                                                         *)
(* Not modeled: two rides that merge, split or swap keys. The tests of     *)
(* settleRideStateInTransaction cover them.                                *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
    \* coach ride-in-app.ts saveIfRideInApp, used by every download of a
    \* ride's laps, intervals and streams: it saves only while the ride is in
    \* the app, in the same transaction as the check.
    DownloadChecksRide,
    \* coach plan-calendar-review.ts spend: a verdict that waited for the laps
    \* gets its row only while the ride is in the app.
    VerdictChecksRide,
    \* kernel upstream-retirement.ts settleRideStateInTransaction: a row with
    \* no text (a download's read, a failed attempt, a verdict still being
    \* written) keeps the ride's kept-aside text away from it.
    RowsWithoutTextHoldPlace,
    \* The same step: a verdict or a note on the ride keeps its place.
    TextHoldsPlace,
    \* landingParkedReviews: of several kept-aside texts the newest lands.
    LandsNewest

MaxTexts == 3
MaxSyncs == 4
MaxDownloads == 2
MaxJobs == 2

VARIABLES
    shown,     \* the ride is in the app
    text,      \* the text on the ride's key, 0 for none
    aside,     \* texts kept aside (parked_ride_review)
    row,       \* the review row while it holds no text: "none" | "writing" | "empty"
    reads,     \* a download's row is on the ride's key
    download,  \* a download is on its way
    job,       \* the coach's verdict job: "none" | "waiting" for the laps | "writing"
    written,   \* how many texts were written so far
    cleared,   \* texts the athlete deleted
    lateSave,  \* a job or a download ever saved a row for a ride that is not in the app
    hidden,    \* the last sync left a kept-aside text away from a ride with no text
    returned,  \* the last sync landed a kept-aside text
    syncs, downloads, jobs

vars == <<shown, text, aside, row, reads, download, job, written, cleared, lateSave,
          hidden, returned, syncs, downloads, jobs>>

Newest(texts) == CHOOSE t \in texts : \A other \in texts : other <= t

(* The athlete, in Activity review. *)

AthleteWritesNote ==
    /\ shown
    /\ text = 0
    /\ written < MaxTexts
    /\ written' = written + 1
    /\ text' = written'
    /\ row' = "none"
    /\ UNCHANGED <<shown, aside, reads, download, job, cleared, lateSave, hidden, returned,
                   syncs, downloads, jobs>>

\* The review row stays, with nothing in it.
AthleteClearsNote ==
    /\ shown
    /\ text # 0
    /\ cleared' = cleared \cup {text}
    /\ text' = 0
    /\ row' = "empty"
    /\ UNCHANGED <<shown, aside, reads, download, job, written, lateSave, hidden, returned,
                   syncs, downloads, jobs>>

(* The coach's jobs, which outlive the ride's time in the app. *)

\* ride-rows.ts downloadFile and downloadIntervals, ride-file-laps.ts
\* download, ride-file-streams.ts checkOnce: the request goes out.
DownloadStarts ==
    /\ shown
    /\ ~download
    /\ downloads < MaxDownloads
    /\ download' = TRUE
    /\ downloads' = downloads + 1
    /\ UNCHANGED <<shown, text, aside, row, reads, job, written, cleared, lateSave, hidden,
                   returned, syncs, jobs>>

\* The answer arrives and the coach saves its row.
DownloadSaves ==
    /\ download
    /\ download' = FALSE
    /\ LET saves == shown \/ ~DownloadChecksRide
       IN /\ reads' = (reads \/ saves)
          /\ lateSave' = (lateSave \/ (saves /\ ~shown))
    /\ UNCHANGED <<shown, text, aside, row, job, written, cleared, hidden, returned, syncs,
                   downloads, jobs>>

\* The coach starts the ride's first verdict. While the laps still load, the
\* row waits in memory; otherwise it is saved at once.
VerdictStarts ==
    /\ shown
    /\ text = 0
    /\ row # "writing"
    /\ job = "none"
    /\ jobs < MaxJobs
    /\ jobs' = jobs + 1
    /\ \/ job' = "waiting" /\ row' = row
       \/ job' = "writing" /\ row' = "writing"
    /\ UNCHANGED <<shown, text, aside, reads, download, written, cleared, lateSave, hidden,
                   returned, syncs, downloads>>

\* spend: the wait for the laps is over.
VerdictStopsWaiting ==
    /\ job = "waiting"
    /\ LET saves == text = 0 /\ (shown \/ ~VerdictChecksRide)
       IN /\ job' = IF saves THEN "writing" ELSE "none"
          /\ row' = IF saves THEN "writing" ELSE row
          /\ lateSave' = (lateSave \/ (saves /\ ~shown))
    /\ UNCHANGED <<shown, text, aside, reads, download, written, cleared, hidden, returned,
                   syncs, downloads, jobs>>

\* finish: the model answered or failed. The coach saves only over the row
\* that this job started.
VerdictEnds ==
    /\ job = "writing"
    /\ job' = "none"
    /\ \/ /\ row = "writing"
          /\ written < MaxTexts
          /\ written' = written + 1
          /\ text' = written'
          /\ row' = "none"
       \/ /\ row = "writing"
          /\ row' = "empty"
          /\ UNCHANGED <<text, written>>
       \/ /\ row # "writing"
          /\ UNCHANGED <<text, written, row>>
    /\ UNCHANGED <<shown, aside, reads, download, cleared, lateSave, hidden, returned, syncs,
                   downloads, jobs>>

(* The settle step of a sync or a rebuild. *)

\* parkRide: a text is kept aside, and every other row of the ride goes.
RideLeaves ==
    /\ shown
    /\ syncs < MaxSyncs
    /\ syncs' = syncs + 1
    /\ shown' = FALSE
    /\ aside' = IF text = 0 THEN aside ELSE aside \cup {text}
    /\ text' = 0
    /\ row' = "none"
    /\ reads' = FALSE
    /\ hidden' = FALSE
    /\ returned' = FALSE
    /\ UNCHANGED <<download, job, written, cleared, lateSave, downloads, jobs>>

\* The ride is in the app after the sync: it came back, or it never left.
\* landingParkedReviews.
RideIsBackOrStays ==
    /\ syncs < MaxSyncs
    /\ syncs' = syncs + 1
    /\ shown' = TRUE
    /\ LET taken == \/ TextHoldsPlace /\ text # 0
                    \/ RowsWithoutTextHoldPlace /\ (row # "none" \/ reads)
           lands == aside # {} /\ ~taken
       IN /\ \/ /\ lands
                /\ \E next \in (IF LandsNewest THEN {Newest(aside)} ELSE aside) :
                    /\ text' = next
                    /\ aside' = aside \ {next}
                /\ row' = "none"
                /\ reads' = (reads /\ shown)
             \/ /\ ~lands
                /\ UNCHANGED <<text, aside, row, reads>>
          /\ returned' = lands
    /\ hidden' = (text' = 0 /\ aside' # {})
    /\ UNCHANGED <<download, job, written, cleared, lateSave, downloads, jobs>>

AllSettled ==
    UNCHANGED vars

Init ==
    /\ \/ \* a ride with nothing on it yet
          /\ shown = TRUE
          /\ written = 0
          /\ text = 0
          /\ aside = {}
          /\ row = "none"
          /\ reads = FALSE
       \/ \* what an older version left: a text kept aside, whatever else is on the key
          /\ shown \in BOOLEAN
          /\ written \in {1, 2}
          /\ aside = {1}
          /\ text = IF written = 2 THEN 2 ELSE 0
          /\ row \in (IF text = 0 THEN {"none", "empty"} ELSE {"none"})
          /\ reads \in BOOLEAN
    /\ download = FALSE
    /\ job = "none"
    /\ cleared = {}
    /\ lateSave = FALSE
    /\ hidden = FALSE
    /\ returned = FALSE
    /\ syncs = 0
    /\ downloads = 0
    /\ jobs = 0

Next ==
    \/ AthleteWritesNote
    \/ AthleteClearsNote
    \/ DownloadStarts
    \/ DownloadSaves
    \/ VerdictStarts
    \/ VerdictStopsWaiting
    \/ VerdictEnds
    \/ RideLeaves
    \/ RideIsBackOrStays
    \/ AllSettled

Spec == Init /\ [][Next]_vars

(* Rules. *)

\* After a sync, a ride in the app with no verdict and no note has none kept
\* aside either: it came back on the ride.
KeptAsideTextComesBack ==
    ~hidden

\* A ride that is not in the app gets no new row.
NothingSavedForAGoneRide ==
    ~lateSave

\* Every text is on the ride or kept aside, unless the athlete deleted it.
NoTextIsLost ==
    (1..written) \ cleared \subseteq aside \cup {text}

\* The text on the ride is newer than every text kept aside.
NewestTextShows ==
    text # 0 => \A other \in aside : other < text

(* Witnesses. TLC must find each of these false. *)

WitnessTextComesBack ==
    ~(returned /\ jobs > 0)

WitnessSaveAfterRideLeft ==
    ~(~shown /\ download /\ job = "waiting")

WitnessTwoTextsKept ==
    ~(shown /\ text = 2 /\ aside = {1} /\ syncs > 0)

WitnessNewestLands ==
    ~(returned /\ text = 2 /\ aside = {1})

TypeOK ==
    /\ shown \in BOOLEAN
    /\ text \in 0..MaxTexts
    /\ aside \subseteq 1..MaxTexts
    /\ text \notin aside
    /\ row \in {"none", "writing", "empty"}
    /\ text # 0 => row = "none"
    /\ reads \in BOOLEAN
    /\ download \in BOOLEAN
    /\ job \in {"none", "waiting", "writing"}
    /\ written \in 0..MaxTexts
    /\ cleared \subseteq 1..MaxTexts
    /\ lateSave \in BOOLEAN
    /\ hidden \in BOOLEAN
    /\ returned \in BOOLEAN
    /\ syncs \in 0..MaxSyncs
    /\ downloads \in 0..MaxDownloads
    /\ jobs \in 0..MaxJobs
=============================================================================
