---- MODULE WeekDelivery ----
\* Fill F1: which Training Weeks are on intervals.icu. Weeks 1..3; "now" is the week today is in.
\* Fixed = FALSE: the approved design read literally ("each week goes out 7 days before it
\* starts"). Fixed = TRUE: with the decisions.
\* FtpGate = TRUE: an FTP chosen in Plan creation is set (or dropped) inside the first Approve,
\* before consent is given. FtpGate = FALSE: the first Approve gives consent at once and the FTP
\* write runs after it.
EXTENDS Naturals
CONSTANTS Fixed, FtpGate
Weeks == 1..3
VARIABLES now, sent, consent, weekly, okd, appOn, conn, stale, ftp, icuFtp
vars == <<now, sent, consent, weekly, okd, appOn, conn, stale, ftp, icuFtp>>

\* consent: "none" until the athlete approves the first Change Set at Save (Weeks 1 and 2).
\* weekly: the "Approve each week" setting. okd[w]: the athlete approved week w by itself.
\* stale: something changed since the last background run.
\* ftp: the FTP the Draft chose. "none" (no choice, or by feel or a test), "chosen" (waits for
\* the first Approve), "set" (written at the first Approve), "icu" (intervals.icu had one by
\* then, nothing written), "dropped" ("Send with targets by feel").
\* icuFtp: intervals.icu has a Ride FTP.

Init == /\ now = 1 /\ sent = [w \in Weeks |-> FALSE] /\ consent = "none"
        /\ weekly \in BOOLEAN /\ okd = [w \in Weeks |-> FALSE]
        /\ appOn = TRUE /\ conn = TRUE /\ stale = TRUE
        /\ ftp \in {"none", "chosen"} /\ icuFtp = FALSE

Allowed(w) == consent = "given" /\ (w <= 2 \/ ~weekly \/ okd[w])
Due(w) == w <= now + 1                  \* 7 days before it starts, or later
\* Weeks the background run sends. Approved design read literally: Weeks 1 and 2 at Save,
\* then only the week that starts in 7 days. Fixed: every due week not on intervals.icu yet.
Sends(w) == /\ Allowed(w) /\ ~sent[w]
            /\ IF Fixed THEN w \in now..(now + 1) ELSE (w <= 2 \/ w = now + 1)

AppRuns ==
  /\ appOn /\ conn /\ stale
  /\ sent' = [w \in Weeks |-> sent[w] \/ Sends(w)]
  /\ stale' = FALSE
  /\ UNCHANGED <<now, consent, weekly, okd, appOn, conn, ftp, icuFtp>>
AWeekPasses == now < 3 /\ now' = now + 1 /\ stale' = TRUE /\ UNCHANGED <<sent, consent, weekly, okd, appOn, conn, ftp, icuFtp>>
\* The first Approve. With the gate, an FTP still waiting is settled first: intervals.icu's FTP
\* wins when the reread finds one; otherwise the write must work before consent is given.
YouApproveAtSave ==
  /\ consent = "none"
  /\ IF FtpGate /\ ftp = "chosen"
       THEN \/ conn /\ icuFtp /\ ftp' = "icu" /\ consent' = "given" /\ UNCHANGED icuFtp
            \/ conn /\ ~icuFtp /\ ftp' = "set" /\ icuFtp' = TRUE /\ consent' = "given"
            \/ UNCHANGED <<ftp, icuFtp, consent>>   \* read or write fails: nothing sent
       ELSE consent' = "given" /\ UNCHANGED <<ftp, icuFtp>>
  /\ stale' = TRUE /\ UNCHANGED <<now, sent, weekly, okd, appOn, conn>>
\* "Send with targets by feel" after a failed write: the choice is dropped and consent given.
YouSendByFeel ==
  /\ FtpGate /\ consent = "none" /\ ftp = "chosen"
  /\ ftp' = "dropped" /\ consent' = "given" /\ stale' = TRUE
  /\ UNCHANGED <<now, sent, weekly, okd, appOn, conn, icuFtp>>
\* Without the gate the write runs after consent, and may land, find intervals.icu's FTP, or fail.
LateFtpWrite ==
  /\ ~FtpGate /\ consent = "given" /\ ftp = "chosen" /\ conn
  /\ \/ icuFtp /\ ftp' = "icu" /\ UNCHANGED icuFtp
     \/ ~icuFtp /\ ftp' = "set" /\ icuFtp' = TRUE
  /\ stale' = TRUE /\ UNCHANGED <<now, sent, consent, weekly, okd, appOn, conn>>
YouSetFtpInIcu ==
  /\ ~icuFtp /\ icuFtp' = TRUE /\ stale' = TRUE
  /\ UNCHANGED <<now, sent, consent, weekly, okd, appOn, conn, ftp>>
YouApproveTheWeek ==
  /\ weekly /\ consent = "given"
  /\ \E w \in Weeks : w > 2 /\ Due(w) /\ ~okd[w] /\ okd' = [okd EXCEPT ![w] = TRUE]
  /\ stale' = TRUE /\ UNCHANGED <<now, sent, consent, weekly, appOn, conn, ftp, icuFtp>>
YouQuitOrStartTheApp == appOn' = ~appOn /\ stale' = TRUE /\ UNCHANGED <<now, sent, consent, weekly, okd, conn, ftp, icuFtp>>
ConnectionChanges == conn' = ~conn /\ stale' = TRUE /\ UNCHANGED <<now, sent, consent, weekly, okd, appOn, ftp, icuFtp>>
End == now = 3 /\ ~stale /\ UNCHANGED vars

Next == AppRuns \/ AWeekPasses \/ YouApproveAtSave \/ YouSendByFeel \/ LateFtpWrite \/ YouSetFtpInIcu
        \/ YouApproveTheWeek \/ YouQuitOrStartTheApp \/ ConnectionChanges \/ End

\* Rules.
NothingWithoutConsent == \A w \in Weeks : sent[w] => Allowed(w)
\* Whenever the app has run with a connection since the last change, this week and next are
\* on intervals.icu, unless the athlete chose to approve each week and has not approved one.
ThisWeekAndNextAreThere ==
  (appOn /\ conn /\ ~stale) => \A w \in Weeks : (w \in now..(now + 1) /\ Allowed(w)) => sent[w]
\* A week goes out only once the FTP the Draft chose is set in intervals.icu, intervals.icu's
\* own FTP is used instead, or the athlete chose "Send with targets by feel".
NothingSentBeforeTheFtp == (\E w \in Weeks : sent[w]) => ftp # "chosen"
====
