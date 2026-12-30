---------------------------- MODULE StoreInstall ----------------------------
(* Part B of the Windows update path: from the handover after a click on      *)
(* "Restart to update" to the app that is open again. Part A (StoreAsk.tla)   *)
(* ends where this part starts: its rule FreshListBeforeInstall is the        *)
(* premise of the action HandOver below.                                      *)
(* What Windows really does (win, ver) is kept apart from what the app        *)
(* believes (app, disk). scripts/store-facts.ts reads each constant below,    *)
(* except Platform, from the code.                                            *)
EXTENDS Naturals

CONSTANTS
    Platform,              \* "win32" or "darwin"
    \* What the code does. FALSE = planted break.
    RegisterBeforeShutdown,\* a refused restart registration stops the update while the app is open
    RegisterEveryStart,    \* register at each start, not only at the start after the 10-minute limit
    RecordBeforeShutdown,  \* "started" is on disk before the shutdown, not only before the install call
    HoldQuitInInstall,     \* a quit while Windows installs is refused
    DrainFirst,            \* install only after the shutdown is done
    FailedShutdownStops,   \* no install after a failed shutdown
    DoneKeepsWaiting,      \* the answer "it worked" is not a failure, the app waits for Windows
    WaitSixty,             \* at least 60 seconds of running before the shutdown
    ReopenAfterFailure,    \* the old version opens again
    InstallLimit,          \* 10 minutes
    ClickNeeded,           \* only a click starts it
    KeepChoice,            \* the install call chosen before the shutdown is the one used
    RecordStarted          \* "started" is on disk at all

VARIABLES
    app,     \* "open" | "waiting" | "closing" | "installing" | "leaving" | "closed"
    ver,     \* the installed version: "old" | "new"
    ran60,   \* this process has run for 60 seconds
    reg,     \* restart registration of this process: "no" (never tried) | "yes" | "refused" by Windows
    files,   \* "open" | "saved" | "cut" (closed by Windows while open) | "cutLate"
    win,     \* install calls in Windows, subset of: "now" (no answer yet), "done" (the call said that it
             \* worked, and Windows has not closed the app yet), "late" (after the 10-minute limit),
             \* "dropped" (the app took "done" as a failure), "swap" (Windows replaces the app)
    call,    \* chosen install call: "none" | "silent" | "window"
    allowed, \* Windows allows silent installs at this moment
    disk,    \* last install on disk: "none" | "started" | "failed" | "declined" | "limit"
    clicked, \* the athlete clicked Restart to update in this run
    why,     \* why the app is closed, or "" (see ClosedOnlyAsAllowed)
    line2    \* the whole window shows the second line

vars == <<app, ver, ran60, reg, files, win, call, allowed, disk, clicked, why, line2>>

IsWindows == Platform = "win32"
Alive == app \notin {"closed", "leaving"}

TypeOK ==
    /\ app \in {"open", "waiting", "closing", "installing", "leaving", "closed"}
    /\ ver \in {"old", "new"}
    /\ ran60 \in BOOLEAN /\ reg \in {"no", "yes", "refused"} /\ allowed \in BOOLEAN
    /\ clicked \in BOOLEAN /\ line2 \in BOOLEAN
    /\ files \in {"open", "saved", "cut", "cutLate"}
    /\ win \subseteq {"now", "done", "late", "dropped", "swap"}
    /\ call \in {"none", "silent", "window"}
    /\ disk \in {"none", "started", "failed", "declined", "limit"}
    /\ why \in {"", "reopens", "lateReopens", "athlete", "failedAfterClose", "lateFailedAfterClose", "lateYoung",
                "lateRefused", "lateNotRegistered", "droppedYoung", "young", "notRegistered",
                "quitAccepted", "notReopened"}

\* Windows can refuse the registration at a start. The app then goes on.
RegistrationAtStart(tries) == IF IsWindows /\ tries THEN {"yes", "refused"} ELSE {"no"}

Init ==
    /\ app = "open" /\ ver = "old" /\ ran60 = FALSE
    /\ reg \in RegistrationAtStart(RegisterEveryStart)
    /\ files = "open" /\ win = {} /\ call = "none" /\ allowed \in BOOLEAN
    /\ disk = "none" /\ clicked = FALSE /\ why = "" /\ line2 = FALSE

\* A process starts. On another version, nothing stays on disk.
Start(v) ==
    /\ app' = "open" /\ ver' = v /\ ran60' = FALSE /\ files' = "open"
    /\ reg' \in RegistrationAtStart(RegisterEveryStart \/ (v = "old" /\ disk = "limit"))
    /\ disk' = IF v = "new" THEN "none" ELSE disk
    /\ call' = "none" /\ clicked' = FALSE /\ why' = "" /\ line2' = FALSE

----------------------------------------------------------------------------
(* The athlete and the world *)

\* Part A is done: click, new list from the Store, download still complete.
HandOver ==
    /\ app = "open" /\ ver = "old"
    /\ app' = "waiting" /\ clicked' = TRUE /\ disk' = "none"
    /\ UNCHANGED <<ver, ran60, reg, files, win, call, allowed, why, line2>>

\* Planted break.
RestartsByItself ==
    /\ ~ClickNeeded
    /\ app = "open" /\ ver = "old"
    /\ app' = "waiting"
    /\ UNCHANGED <<ver, ran60, reg, files, win, call, allowed, disk, clicked, why, line2>>

MinutePasses ==
    /\ Alive /\ ~ran60
    /\ ran60' = TRUE
    /\ UNCHANGED <<app, ver, reg, files, win, call, allowed, disk, clicked, why, line2>>

\* Store settings or a metered network change. Bounded to the times when it matters.
SilentAllowedChanges ==
    /\ IsWindows /\ app \in {"open", "waiting", "closing"}
    /\ allowed' = ~allowed
    /\ UNCHANGED <<app, ver, ran60, reg, files, win, call, disk, clicked, why, line2>>

\* "The update was not installed" goes away: an empty list. A click is in HandOver.
TextGoesAway ==
    /\ app = "open" /\ disk # "none"
    /\ disk' = "none"
    /\ UNCHANGED <<app, ver, ran60, reg, files, win, call, allowed, clicked, why, line2>>

AthleteQuits ==
    /\ app \in {"open", "waiting"}
    /\ app' = "closed" /\ why' = "athlete" /\ files' = "saved" /\ clicked' = FALSE
    /\ UNCHANGED <<ver, ran60, reg, win, call, allowed, disk, line2>>

AthleteOpens ==
    /\ app = "closed" /\ "swap" \notin win
    /\ Start(ver)
    /\ UNCHANGED <<win, allowed>>

----------------------------------------------------------------------------
(* The app *)

\* Register, wait for 60 seconds, choose the call, change the window, shut down.
StartShutdown ==
    /\ app = "waiting"
    /\ (IsWindows /\ WaitSixty) => ran60
    /\ call' = IF ~IsWindows \/ allowed THEN "silent" ELSE "window"
    /\ line2' = (call' = "window")
    /\ reg' \in (IF ~IsWindows THEN {"no"}
                 ELSE IF RegisterBeforeShutdown THEN {"yes"}
                 ELSE {"yes", "refused"})
    /\ app' = "closing"
    /\ disk' = IF RecordStarted /\ RecordBeforeShutdown THEN "started" ELSE disk
    /\ UNCHANGED <<ver, ran60, files, win, allowed, clicked, why>>

\* Windows refuses the registration while the app is still open: the button stays. The same when
\* the app cannot quit. An error of the quit after the shutdown began changes nothing.
RegistrationRefused ==
    /\ IsWindows /\ RegisterBeforeShutdown
    /\ app = "waiting"
    /\ app' = "open" /\ clicked' = FALSE
    /\ UNCHANGED <<ver, ran60, reg, files, win, call, allowed, disk, why, line2>>

ShutdownDone ==
    /\ app = "closing" /\ files = "open"
    /\ files' = "saved"
    /\ UNCHANGED <<app, ver, ran60, reg, win, call, allowed, disk, clicked, why, line2>>

ShutdownFails ==
    /\ app = "closing" /\ files = "open"
    /\ app' = "leaving"
    /\ UNCHANGED <<ver, ran60, reg, files, win, call, allowed, disk, clicked, why, line2>>

\* Planted break.
FailedShutdownInstalls ==
    /\ ~FailedShutdownStops /\ app = "closing" /\ files = "open"
    /\ app' = "installing" /\ win' = win \cup {"now"}
    /\ UNCHANGED <<ver, ran60, reg, files, call, allowed, disk, clicked, why, line2>>

AskInstall ==
    /\ app = "closing"
    /\ DrainFirst => files = "saved"
    /\ app' = "installing" /\ win' = win \cup {"now"}
    /\ call' = IF KeepChoice \/ ~IsWindows THEN call ELSE IF allowed THEN "silent" ELSE "window"
    /\ disk' = IF RecordStarted THEN "started" ELSE disk
    /\ UNCHANGED <<ver, ran60, reg, files, allowed, clicked, why, line2>>

\* Any failure that the app sees while it lives. This includes a silent call that Windows no
\* longer allows (Microsoft does not say what it answers), "nothing to do" and a failed package.
InstallFails ==
    /\ app = "installing" /\ "now" \in win
    /\ win' = win \ {"now"} /\ disk' = "failed" /\ app' = "leaving"
    /\ UNCHANGED <<ver, ran60, reg, files, call, allowed, clicked, why, line2>>

\* Windows ends the call of its window as canceled: as its state, or the call itself.
AthleteSaysNo ==
    /\ app = "installing" /\ "now" \in win /\ call = "window"
    /\ win' = win \ {"now"} /\ disk' = "declined" /\ app' = "leaving"
    /\ UNCHANGED <<ver, ran60, reg, files, call, allowed, clicked, why, line2>>

\* Microsoft: the call "will complete after the update packages are downloaded and installed".
\* So the answer can come while the app is still open.
InstallSaysDone ==
    /\ IsWindows /\ app = "installing" /\ "now" \in win
    /\ IF DoneKeepsWaiting
       THEN win' = (win \ {"now"}) \cup {"done"} /\ UNCHANGED <<disk, app>>
       ELSE win' = (win \ {"now"}) \cup {"dropped"} /\ disk' = "failed" /\ app' = "leaving"
    /\ UNCHANGED <<ver, ran60, reg, files, call, allowed, clicked, why, line2>>

\* 10 minutes on Windows, 30 seconds on Mac. The cancel can be ignored: the call goes on.
\* After "done", Windows can also have waited for this exit. Then the next start is the new version.
LimitComes ==
    /\ InstallLimit
    /\ app = "installing" /\ win \cap {"now", "done"} # {}
    /\ LET others == win \ {"now", "done"} IN
       \/ win' \in {others, IF IsWindows THEN others \cup {"late"} ELSE others} /\ UNCHANGED ver
       \/ "done" \in win /\ win' = {} /\ ver' = "new"
    /\ disk' = "limit" /\ app' = "leaving"
    /\ UNCHANGED <<ran60, reg, files, call, allowed, clicked, why, line2>>

\* App.relaunch() and exit.
Reopen ==
    /\ app = "leaving"
    /\ IF ReopenAfterFailure
       THEN Start(ver)
       ELSE /\ app' = "closed" /\ why' = "notReopened"
            /\ UNCHANGED <<ver, ran60, reg, files, call, disk, clicked, line2>>
    /\ UNCHANGED <<win, allowed>>

\* Something asks the app to quit while the install runs.
QuitInInstall ==
    /\ IsWindows /\ ~HoldQuitInInstall
    /\ app = "installing"
    /\ app' = "closed" /\ why' = "quitAccepted"
    /\ win' = (win \ {"now", "done"}) \cup {"late"}
    /\ UNCHANGED <<ver, ran60, reg, files, call, allowed, disk, clicked, line2>>

----------------------------------------------------------------------------
(* Windows *)

ReasonAtClose(k) ==
    LET settled == ran60 /\ app # "leaving" IN
    CASE settled /\ reg = "yes" -> (IF k = "late" THEN "lateReopens" ELSE "reopens")
      [] k = "late" /\ settled /\ reg = "refused" -> "lateRefused"
      [] k = "late" /\ settled /\ reg = "no" -> "lateNotRegistered"
      [] k = "late" /\ ~settled -> "lateYoung"
      [] k = "dropped" /\ (~settled \/ reg # "yes") -> "droppedYoung"
      [] k \in {"now", "done"} /\ reg # "yes" -> "notRegistered"
      [] OTHER -> "young"

\* Windows closes the app to replace it.
WindowsCloses(k) ==
    /\ IsWindows /\ k \in win /\ "swap" \notin win
    /\ app # "closed" /\ (k \in {"now", "done"} => app = "installing")
    /\ app' = "closed"
    /\ why' = ReasonAtClose(k)
    /\ files' = IF files # "open" THEN files ELSE IF k = "late" THEN "cutLate" ELSE "cut"
    /\ win' = (win \ {"now", "done", k}) \cup {"swap"}
              \cup (IF k = "late" /\ win \cap {"now", "done"} # {} THEN {"late"} ELSE {})
    /\ UNCHANGED <<ver, ran60, reg, call, allowed, disk, clicked, line2>>

SwapSucceeds ==
    /\ "swap" \in win
    /\ win' = {}
    /\ IF why \in {"reopens", "lateReopens"}
       THEN Start("new")
       ELSE /\ ver' = "new"
            /\ UNCHANGED <<app, ran60, reg, files, call, disk, clicked, why, line2>>
    /\ UNCHANGED allowed

SwapFails ==
    /\ "swap" \in win
    /\ win' = win \ {"swap"}
    /\ why' = CASE why \in {"reopens", "notRegistered", "young"} -> "failedAfterClose"
                [] why = "droppedYoung" -> why
                [] OTHER -> "lateFailedAfterClose"
    /\ UNCHANGED <<app, ver, ran60, reg, files, call, allowed, disk, clicked, line2>>

\* A late call while the app is closed, or a late "no" or failure.
LateEnds(k) ==
    /\ k \in win /\ "swap" \notin win
    /\ win' = win \ {k}
    /\ \/ UNCHANGED ver
       \/ /\ app = "closed" /\ ver' = "new"
    /\ UNCHANGED <<app, ran60, reg, files, call, allowed, disk, clicked, why, line2>>

\* Mac: quitAndInstall() makes the updater quit the app. Holding that quit would block it.
MacUpdaterInstalls ==
    /\ ~IsWindows /\ app = "installing" /\ "now" \in win
    /\ ~HoldQuitInInstall
    /\ Start("new") /\ win' = {} /\ UNCHANGED allowed

Next ==
    \/ HandOver \/ RestartsByItself \/ MinutePasses \/ SilentAllowedChanges \/ TextGoesAway
    \/ AthleteQuits \/ AthleteOpens
    \/ StartShutdown \/ RegistrationRefused \/ ShutdownDone \/ ShutdownFails \/ AskInstall
    \/ FailedShutdownInstalls \/ InstallSaysDone
    \/ InstallFails \/ AthleteSaysNo \/ LimitComes \/ Reopen \/ QuitInInstall
    \/ WindowsCloses("now") \/ WindowsCloses("done") \/ WindowsCloses("late") \/ WindowsCloses("dropped")
    \/ SwapSucceeds \/ SwapFails \/ LateEnds("late") \/ LateEnds("dropped")
    \/ MacUpdaterInstalls

\* Fairness only for the app's own steps and clocks. Windows and the athlete may never act,
\* except that a replacement that started also ends.
Fairness ==
    /\ WF_vars(MinutePasses) /\ WF_vars(StartShutdown) /\ WF_vars(ShutdownDone \/ ShutdownFails)
    /\ WF_vars(AskInstall) /\ WF_vars(LimitComes) /\ WF_vars(Reopen)
    /\ WF_vars(SwapSucceeds \/ SwapFails)

Spec == Init /\ [][Next]_vars /\ Fairness

----------------------------------------------------------------------------
(* Rules *)

\* The late install is the one named exception ("cutLate").
NoInstallBeforeShutdown == (win \cap {"now", "done"} # {} => files = "saved") /\ files # "cut"

\* The same without the exception.
NeverClosedWithOpenFiles == files \notin {"cut", "cutLate"}

\* "athlete" = the athlete quit. "reopens" = Windows is replacing the app.
\* The three "late" reasons after that need the 10-minute limit first.
Allowed == {"athlete", "reopens", "failedAfterClose",
            "lateReopens", "lateFailedAfterClose", "lateYoung", "lateRefused"}
ClosedOnlyAsAllowed == app = "closed" => why \in Allowed

\* The same without one of the two closed ends that a late install can have.
NeverClosedYoung == app = "closed" => why \in Allowed \ {"lateYoung"}
NeverClosedByRefusal == app = "closed" => why \in Allowed \ {"lateRefused"}

\* Only a click starts the way to a restart.
NoRestartWithoutClick == app \in {"waiting", "closing", "installing", "leaving"} => clicked

\* The second line shows if, and only if, the call that is used shows a Windows window.
SecondLineMatchesCall == app = "installing" => (line2 <=> call = "window")

\* What the next start needs to say is on disk.
FailureIsOnDisk ==
    /\ app = "leaving" => disk \in {"started", "failed", "limit", "declined"}
    /\ (app = "closed" /\ why = "failedAfterClose") => disk = "started"

\* Nobody waits for ever behind the whole-window state.
AlwaysEnds == (app \in {"waiting", "closing", "installing", "leaving"}) ~> (app \in {"open", "closed"})
FailureReopens ==
    (app = "leaving") ~> (app = "open" \/ why \in {"lateYoung", "lateFailedAfterClose"})

----------------------------------------------------------------------------
(* Witnesses: each must be broken, or the rule above it checks nothing. *)
W_NewVersionOpens == ~(app = "open" /\ ver = "new")
W_InstallAsked == "now" \notin win
W_LateReopens == why # "lateReopens"
W_ClosedThenFailed == why # "failedAfterClose"
W_WindowCall == ~(app = "installing" /\ call = "window")
W_ChoiceWrong == ~(app = "installing" /\ call = "silent" /\ ~allowed)
W_DoneWhileOpen == ~(app = "installing" /\ "done" \in win)
W_NewAfterLimit == ~(app = "leaving" /\ ver = "new")
W_TwoInstalls == ~({"now", "late"} \subseteq win)
W_Leaving == app # "leaving"
=============================================================================
