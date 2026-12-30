------------------------------ MODULE StoreAsk ------------------------------
(* Part A of the Windows update path: check, download, and the click on       *)
(* "Restart to update" up to the handover to the shutdown. Part B             *)
(* (StoreInstall.tla) starts at the handover. Its results come back here as   *)
(* BackNew, BackFailed, BackDeclined and BackLimit.                           *)
(* The truth in Windows and the Store (store, staged, old) is kept apart from *)
(* what the app believes (phase, disk). scripts/store-facts.ts reads each     *)
(* constant below, except the three worlds, from the code.                    *)
EXTENDS Naturals

CONSTANTS
    \* Worlds, not choices of the app.
    CanCalm,               \* the world can become calm: used only for "in the end" rules
    StepOneFails,          \* the second silent call gives an error each time, also when calm
    StepOneDownloadFails,  \* the second silent call starts a download, and that fails each time
    \* What the code does. FALSE = planted break.
    ReadPackages,          \* each package counts
    ReadOverallState,      \* the state of the whole call counts too
    DoneWithoutReport,     \* a request can end well without a progress report
    AskAfterClick,         \* a click asks the Store for a new list first
    IgnoreLate,            \* a result after a time limit does not count
    RetryAfterLimit,       \* no "restart required" as on Mac
    DownloadLimits,        \* 2 minutes without progress, 60 minutes in total
    StepOneEnds,           \* step 1 has a limit that always comes, 10 minutes after its call
    PermissionEnds,        \* the wait for the permission window ends after 60 minutes
    OwnClock,              \* only those 60 minutes end it, not the 6-hour check
    SilentFailGivesButton, \* a failed silent download shows Download update
    FailedCheckKeepsButton,\* a failed check changes nothing while Download update shows
    NoStoreKeepsButton,    \* "no Store" never takes a button away
    NoStoreChecksAgain,    \* "no Store" can be true for a moment only
    SilentStartsLater,     \* the silent download starts when Windows allows it again
    NoRepeat,              \* but not after a silent download that failed
    WaitForClick,          \* a finished download does not restart the app
    SkipStepOneOnce,       \* after a download from step 1, the next click leaves out step 1
    SkipAfterFailedStepOne,\* the same after a step 1 that failed
    FailedDownloadKeepsSkip,\* a failed download does not forget that
    RedownloadDrops,       \* the kept download goes when Windows must download again
    EmptyListDrops,        \* and after an empty list
    DropRecordAfterLimit,  \* and at the 10-minute limit
    KeepText,              \* "The update was not installed" stays until a click or an empty list
    \* The memory of a silent download that failed. FALSE = this event clears or misses it.
    MemoryAfterCheck,      \* a failed check keeps it
    MemoryAfterNoStore,    \* "no Store" keeps it
    MemoryAfterNo,         \* a "no" in the permission window, or 60 minutes without an answer, keeps it
    MemoryAfterRequest,    \* a failed download with permission keeps it
    MemoryOfStepOne        \* a failed download from step 1 is remembered too

VARIABLES
    phase,    \* what the controller believes, see Phases
    store,    \* what the Store lists: 0 nothing, 1 an update, 2 a newer one
    staged,   \* what Windows has downloaded completely: 0, 1 or 2
    old,      \* calls that the app gave up and Windows still runs: subset of {"list", "dl"}
    disk,     \* a finished download is kept on disk
    silentOk, \* Windows allows silent downloads
    proven,   \* ghost: the last download call really had each package Completed
    msg,      \* text on top of the phase: "none" | "notStarted" | "dlFailed" | "notInstalled"
    clicked,  \* "no" | "download" | "restart" | "asked" (restart, and the new list has an update)
    calm,     \* no more errors and changes; Windows answers in time
    again,    \* step 1 ran at the last click, without an install after it
    failed,   \* the app remembers that a silent download of this run failed
    bad       \* ghost: a silent download really failed, and since then no download worked, no list
              \* was empty and the app did not start again. The app cannot clear it by mistake.

vars == <<phase, store, staged, old, disk, silentOk, proven, msg, clicked, calm, again, failed, bad>>

CanCheck == {"idle", "upToDate", "checkFailed", "storeOnly", "available"}
WithLimit == {"checking", "checkingAgain", "beforeDownload", "beforeRestart"}
             \cup (IF StepOneEnds THEN {"stepOne"} ELSE {})
             \cup (IF DownloadLimits THEN {"silent", "download"} ELSE {})
             \cup (IF PermissionEnds THEN {"asking", "askingHour"} ELSE {})
\* askingHour: the permission window is open for 60 minutes, and the app is about to go on.
Phases == CanCheck \cup {"checking", "checkingAgain", "beforeDownload", "beforeRestart", "stepOne",
                         "silent", "download", "asking", "askingHour", "askingDone", "ready",
                         "handover", "quit", "restartRequired"}
Buttons == {"available", "checkingAgain", "beforeDownload", "asking", "askingHour", "download",
            "ready", "beforeRestart", "stepOne", "handover"}

TypeOK ==
    /\ phase \in Phases /\ store \in 0..2 /\ staged \in 0..2 /\ old \subseteq {"list", "dl"}
    /\ disk \in BOOLEAN /\ silentOk \in BOOLEAN /\ proven \in BOOLEAN
    /\ msg \in {"none", "notStarted", "dlFailed", "notInstalled"}
    /\ clicked \in {"no", "download", "restart", "asked"}
    /\ calm \in BOOLEAN /\ again \in BOOLEAN /\ failed \in BOOLEAN /\ bad \in BOOLEAN

Init ==
    /\ phase = "idle" /\ store = 0 /\ staged = 0 /\ old = {} /\ disk = FALSE
    /\ silentOk \in BOOLEAN /\ proven = FALSE /\ msg = "none"
    /\ clicked = "no" /\ calm = FALSE /\ again = FALSE /\ failed = FALSE /\ bad = FALSE

world == <<store, staged, silentOk, calm>>
rest == <<disk, proven, again, failed>>
app == <<phase, old, msg, clicked, rest>>

\* StepOneDownload: the download that the second silent call started. Nobody clicked Download update.
\* Ghost is the last line of each action: what really happened to silent downloads.
StepOneDownload == phase = "download" /\ clicked = "no"
SilentDownloadFailed == phase' = "available" /\ (phase = "silent" \/ StepOneDownload)
SilentMayRunAgain ==
    phase' \in {"upToDate", "quit"} \/ (phase = "handover" /\ phase' = "idle") \/ (proven' /\ ~proven)
Ghost == bad' = (~SilentMayRunAgain /\ (bad \/ SilentDownloadFailed))

----------------------------------------------------------------------------
(* The world *)

StoreChanges ==
    /\ ~calm
    /\ store' \in (CASE store = 0 -> {1} [] store = 1 -> {0, 2} [] OTHER -> {0})
    /\ UNCHANGED <<app, staged, silentOk, calm>>
    /\ Ghost

SilentAllowedChanges ==
    /\ ~calm /\ silentOk' = ~silentOk
    /\ UNCHANGED <<app, store, staged, calm>>
    /\ Ghost

\* Seen in the Store log: a new question can throw a waiting item away.
WindowsForgetsDownload ==
    /\ ~calm /\ staged # 0 /\ staged' = 0
    /\ UNCHANGED <<app, store, silentOk, calm>>
    /\ Ghost

WorldCalmsDown ==
    /\ CanCalm /\ ~calm /\ calm' = TRUE
    /\ UNCHANGED <<app, store, staged, silentOk>>
    /\ Ghost

\* A call that the app gave up ends. A download may have finished after all.
OldCallEnds(k) ==
    /\ k \in old /\ old' = old \ {k}
    /\ staged' \in (IF k = "dl" THEN {staged, store} ELSE {staged})
    /\ IF ~IgnoreLate /\ k = "list" /\ phase = "beforeRestart"
       THEN phase' = "handover"
       ELSE UNCHANGED phase
    /\ UNCHANGED <<store, silentOk, calm, msg, clicked, rest>>
    /\ Ghost

----------------------------------------------------------------------------
(* Checks *)

\* 60 seconds after start, every 6 hours, or a click on Check for updates.
CheckIsDue ==
    /\ phase \in CanCheck /\ (phase = "storeOnly" => NoStoreChecksAgain)
    /\ phase' = IF phase = "available" THEN "checkingAgain" ELSE "checking"
    /\ UNCHANGED <<old, msg, clicked, rest, world>>
    /\ Ghost

\* An empty list ends everything that the app knows about this update.
EmptyList ==
    /\ phase' = "upToDate" /\ msg' = "none" /\ clicked' = "no"
    /\ again' = FALSE /\ failed' = FALSE
    /\ disk' = (disk /\ ~EmptyListDrops) /\ proven' = (proven /\ ~EmptyListDrops)

CheckAnswers ==
    /\ phase = "checking"
    /\ IF store = 0 THEN EmptyList
       ELSE /\ phase' = IF disk THEN "ready" ELSE IF silentOk THEN "silent" ELSE "available"
            /\ UNCHANGED <<msg, clicked, rest>>
    /\ UNCHANGED <<old, world>>
    /\ Ghost

CheckFails ==
    /\ ~calm /\ phase \in {"checking", "checkingAgain"}
    /\ phase' = IF phase = "checking" \/ ~FailedCheckKeepsButton THEN "checkFailed" ELSE "available"
    /\ msg' = IF phase = "checking" /\ ~KeepText THEN "none" ELSE msg
    /\ failed' = (failed /\ MemoryAfterCheck)
    /\ UNCHANGED <<old, clicked, disk, proven, again, world>>
    /\ Ghost

\* 0x803F6101. After a click on an update button it is an error like any other (ErrorAfterClick).
NoStore ==
    /\ ~calm /\ phase \in {"checking", "checkingAgain"}
    /\ phase' = IF phase = "checking" \/ ~NoStoreKeepsButton THEN "storeOnly" ELSE "available"
    /\ failed' = (failed /\ MemoryAfterNoStore)
    /\ UNCHANGED <<old, msg, clicked, disk, proven, again, world>>
    /\ Ghost

\* The button stays, or the silent download starts if Windows allows it now.
CheckAgainAnswers ==
    /\ phase = "checkingAgain"
    /\ IF store = 0 THEN EmptyList
       ELSE /\ IF SilentStartsLater /\ silentOk /\ (~failed \/ ~NoRepeat)
               THEN phase' = "silent" /\ msg' = (IF msg = "notInstalled" THEN msg ELSE "none")
               ELSE phase' = "available" /\ UNCHANGED msg
            /\ UNCHANGED <<clicked, rest>>
    /\ UNCHANGED <<old, world>>
    /\ Ghost

\* 2 minutes without an answer. The cancel may be ignored, so the call stays in old.
QuestionLimit ==
    /\ ~calm /\ phase \in {"checking", "checkingAgain", "beforeDownload", "beforeRestart"}
    /\ old' = old \cup {"list"}
    /\ phase' = CASE phase = "checking" /\ RetryAfterLimit -> "checkFailed"
                  [] phase = "checking" /\ ~RetryAfterLimit -> "restartRequired"
                  [] phase = "beforeRestart" -> "ready"
                  [] OTHER -> "available"
    /\ msg' = IF phase \in {"beforeDownload", "beforeRestart"} THEN "notStarted" ELSE msg
    /\ clicked' = "no"
    /\ UNCHANGED <<rest, world>>
    /\ Ghost

----------------------------------------------------------------------------
(* Downloads *)

\* A click during a check takes over the running question and its time limit.
ClickDownload ==
    /\ phase \in {"available", "checkingAgain"}
    /\ phase' = "beforeDownload" /\ clicked' = "download" /\ msg' = "none"
    /\ UNCHANGED <<old, rest, world>>
    /\ Ghost

ListAfterDownloadClick ==
    /\ phase = "beforeDownload"
    /\ IF store = 0 THEN EmptyList ELSE /\ phase' = "asking" /\ UNCHANGED <<msg, clicked, rest>>
    /\ UNCHANGED <<old, world>>
    /\ Ghost

\* Also "no Store", and a restart registration that Windows refuses.
ErrorAfterClick ==
    /\ ~calm \/ (StepOneFails /\ phase = "stepOne")
    /\ phase \in {"beforeDownload", "beforeRestart", "stepOne"}
    /\ phase' = IF phase = "beforeDownload" THEN "available" ELSE "ready"
    /\ msg' = "notStarted" /\ clicked' = "no"
    /\ again' = (again \/ (phase = "stepOne" /\ SkipAfterFailedStepOne))
    /\ UNCHANGED <<old, disk, proven, failed, world>>
    /\ Ghost

AthleteSaysYes ==
    /\ phase = "asking" /\ phase' = "download"
    /\ UNCHANGED <<old, msg, clicked, rest, world>>
    /\ Ghost

\* Windows ends the call of its window as canceled, before the download or while it runs. The
\* download that step 1 started has no window, so there it is a failure (FailedDownload).
AthleteSaysNo ==
    /\ ~calm /\ phase \in {"asking", "download"} /\ clicked = "download"
    /\ phase' = "available" /\ msg' = "none" /\ clicked' = "no"
    /\ failed' = (failed /\ MemoryAfterNo)
    /\ UNCHANGED <<old, disk, proven, again, world>>
    /\ Ghost

HourPasses ==
    /\ ~calm /\ phase = "asking" /\ phase' = "askingHour"
    /\ UNCHANGED <<old, msg, clicked, rest, world>>
    /\ Ghost

\* Like a "no", but the window can still be open: the app does not cancel.
LeaveWindow ==
    /\ phase' = "available" /\ msg' = "none" /\ clicked' = "no" /\ old' = old \cup {"dl"}
    /\ failed' = (failed /\ MemoryAfterNo)
    /\ UNCHANGED <<disk, proven, again, world>>
PermissionWaitEnds == PermissionEnds /\ phase = "askingHour" /\ LeaveWindow /\ Ghost
\* Planted break: the 6-hour check can come seconds after the window opened.
CheckEndsWait == ~OwnClock /\ ~calm /\ phase = "asking" /\ LeaveWindow /\ Ghost

\* Windows has the download already (a call that the app gave up can have finished).
RequestEndsWithoutReport ==
    /\ phase = "asking" /\ staged # 0 /\ staged = store
    /\ IF DoneWithoutReport
       THEN /\ phase' = "ready" /\ disk' = TRUE /\ proven' = TRUE /\ clicked' = "no" /\ failed' = FALSE
       ELSE /\ phase' = "askingDone" /\ UNCHANGED <<disk, proven, clicked, failed>>
    /\ UNCHANGED <<old, msg, again, world>>
    /\ Ghost

DownloadDone ==
    /\ phase \in {"silent", "download"} /\ store # 0
    /\ ~(StepOneDownloadFails /\ StepOneDownload)
    /\ staged' = store /\ disk' = TRUE /\ proven' = TRUE /\ failed' = FALSE
    /\ phase' = IF WaitForClick \/ phase = "silent" THEN "ready" ELSE "handover"
    /\ clicked' = "no"
    /\ UNCHANGED <<store, old, silentOk, msg, calm, again>>
    /\ Ghost

FailedDownload(late) ==
    /\ phase' = IF phase = "silent" /\ ~SilentFailGivesButton THEN "checkFailed" ELSE "available"
    /\ msg' = IF phase = "silent" THEN msg ELSE "dlFailed"
    /\ failed' = ((phase = "silent") \/ (StepOneDownload /\ MemoryOfStepOne)
                  \/ (failed /\ (StepOneDownload \/ MemoryAfterRequest)))
    /\ clicked' = "no" /\ again' = (again /\ FailedDownloadKeepsSkip)
    /\ old' = IF late THEN old \cup {"dl"} ELSE old
    /\ UNCHANGED <<disk, proven, world>>

\* The call says Completed, a package says OtherError (seen on the VM).
PackageFails ==
    /\ ~calm /\ phase \in {"silent", "download", "asking"}
    /\ IF ReadPackages THEN FailedDownload(FALSE)
       ELSE /\ phase' = "ready" /\ disk' = TRUE /\ proven' = FALSE /\ clicked' = "no"
            /\ UNCHANGED <<old, msg, again, failed, world>>
    /\ Ghost

\* The whole call says an error, and its package list is empty.
CallFailsWithoutPackages ==
    /\ ~calm /\ phase \in {"silent", "download", "asking"}
    /\ IF ReadOverallState THEN FailedDownload(FALSE)
       ELSE /\ phase' = "ready" /\ disk' = TRUE /\ proven' = FALSE /\ clicked' = "no"
            /\ UNCHANGED <<old, msg, again, failed, world>>
    /\ Ghost

DownloadLimit ==
    /\ ~calm /\ DownloadLimits /\ phase \in {"silent", "download"}
    /\ FailedDownload(TRUE)
    /\ Ghost

StepOneDownloadBreaks == StepOneDownloadFails /\ StepOneDownload /\ FailedDownload(FALSE) /\ Ghost

----------------------------------------------------------------------------
(* The click on Restart to update *)

ClickRestart ==
    /\ phase = "ready"
    /\ phase' = IF AskAfterClick THEN "beforeRestart" ELSE "handover"
    /\ clicked' = "restart" /\ msg' = "none"
    /\ UNCHANGED <<old, rest, world>>
    /\ Ghost

ListAfterRestartClick ==
    /\ phase = "beforeRestart"
    /\ IF store = 0 THEN EmptyList
       ELSE /\ clicked' = "asked"
            /\ phase' = IF silentOk /\ ~again THEN "stepOne" ELSE "handover"
            /\ UNCHANGED <<msg, rest>>
    /\ UNCHANGED <<old, world>>
    /\ Ghost

NothingToDownload ==
    /\ ~StepOneFails /\ ~StepOneDownloadFails
    /\ phase = "stepOne" /\ staged = store /\ phase' = "handover"
    /\ UNCHANGED <<old, msg, clicked, rest, world>>
    /\ Ghost

\* Also when the download is complete: nobody has seen what a second call does (run B1).
MustDownload ==
    /\ ~StepOneFails /\ phase = "stepOne" /\ phase' = "download"
    /\ disk' = (disk /\ ~RedownloadDrops) /\ proven' = FALSE
    /\ again' = SkipStepOneOnce /\ clicked' = "no"
    /\ UNCHANGED <<old, msg, failed, world>>
    /\ Ghost

\* 2 minutes without progress, or 10 minutes in total, also after Deploying. A real download
\* (MustDownload) takes the 10 minutes away. It then has the limits of DownloadLimit.
StepOneLimit ==
    /\ StepOneEnds /\ ~calm /\ phase = "stepOne"
    /\ phase' = "ready" /\ msg' = "notStarted" /\ clicked' = "no"
    /\ old' = old \cup {"dl"} /\ again' = SkipAfterFailedStepOne
    /\ UNCHANGED <<disk, proven, failed, world>>
    /\ Ghost

----------------------------------------------------------------------------
(* What comes back from part B. Each is a new start of the app. *)

BackNew ==
    /\ phase = "handover" /\ phase' = "idle"
    /\ store' = 0 /\ staged' = 0 /\ disk' = FALSE /\ proven' = FALSE
    /\ msg' = "none" /\ clicked' = "no" /\ again' = FALSE /\ failed' = FALSE /\ old' = {}
    /\ UNCHANGED <<silentOk, calm>>
    /\ Ghost

BackOld(text, keep) ==
    /\ phase = "handover" /\ phase' = "idle"
    /\ msg' = text /\ clicked' = "no" /\ again' = FALSE /\ failed' = FALSE /\ old' = {}
    /\ disk' = (disk /\ keep) /\ proven' = (proven /\ keep)
    /\ UNCHANGED world

BackFailed == ~calm /\ BackOld("notInstalled", TRUE) /\ Ghost
BackDeclined == ~calm /\ BackOld("none", TRUE) /\ Ghost
\* Always possible if Windows must first download a newer update inside the 10 minutes.
BackLimit == (~calm \/ staged # store) /\ BackOld("notInstalled", ~DropRecordAfterLimit) /\ Ghost

\* "The update was not installed" comes from the disk, so it survives a new start.
AthleteQuits ==
    /\ phase \notin {"quit", "handover"} /\ phase' = "quit"
    /\ msg' = IF msg = "notInstalled" /\ KeepText THEN msg ELSE "none"
    /\ clicked' = "no" /\ again' = FALSE /\ failed' = FALSE /\ old' = {} /\ proven' = (proven /\ disk)
    /\ UNCHANGED <<disk, world>>
    /\ Ghost

AthleteOpens ==
    /\ phase = "quit" /\ phase' = "idle"
    /\ UNCHANGED <<old, msg, clicked, rest, world>>
    /\ Ghost

----------------------------------------------------------------------------
Next ==
    \/ StoreChanges \/ SilentAllowedChanges \/ WindowsForgetsDownload \/ WorldCalmsDown
    \/ OldCallEnds("list") \/ OldCallEnds("dl")
    \/ CheckIsDue \/ CheckAnswers \/ CheckFails \/ NoStore \/ CheckAgainAnswers \/ QuestionLimit
    \/ ClickDownload \/ ListAfterDownloadClick \/ ErrorAfterClick \/ AthleteSaysYes \/ AthleteSaysNo
    \/ HourPasses \/ PermissionWaitEnds \/ CheckEndsWait \/ RequestEndsWithoutReport
    \/ DownloadDone \/ PackageFails \/ CallFailsWithoutPackages \/ DownloadLimit \/ StepOneDownloadBreaks
    \/ ClickRestart \/ ListAfterRestartClick \/ NothingToDownload \/ MustDownload \/ StepOneLimit
    \/ BackNew \/ BackFailed \/ BackDeclined \/ BackLimit \/ AthleteQuits \/ AthleteOpens

Safe == Init /\ [][Next]_vars

\* Only the app's own clocks are fair. Windows, the Store and the athlete may never answer.
Clocks ==
    /\ WF_vars(CheckIsDue) /\ WF_vars(QuestionLimit) /\ WF_vars(DownloadLimit)
    /\ WF_vars(StepOneLimit) /\ WF_vars(HourPasses) /\ WF_vars(PermissionWaitEnds)
SpecClocks == Safe /\ Clocks

\* The Store lists the update, Windows allows it, and the calls are answered, well or badly.
Answers ==
    /\ WF_vars(WorldCalmsDown) /\ WF_vars(CheckIsDue) /\ WF_vars(PermissionWaitEnds)
    /\ WF_vars(CheckAnswers) /\ WF_vars(CheckAgainAnswers) /\ WF_vars(DownloadDone)
    /\ WF_vars(ListAfterDownloadClick) /\ WF_vars(ListAfterRestartClick)
    /\ WF_vars(NothingToDownload \/ MustDownload) /\ WF_vars(BackNew \/ BackLimit)
    /\ WF_vars(ErrorAfterClick) /\ WF_vars(StepOneDownloadBreaks)
SpecAnswers == Safe /\ Answers

\* The athlete also clicks each button and says yes. In a state that repeats, also between checks.
SpecClicks ==
    /\ SpecAnswers /\ SF_vars(ClickDownload) /\ WF_vars(ClickRestart)
    /\ WF_vars(AthleteSaysYes \/ RequestEndsWithoutReport)

----------------------------------------------------------------------------
(* Rules *)

\* The button and the kept download need a call in which each package was Completed.
ReadyOnlyAfterCompleted ==
    (phase \in {"ready", "beforeRestart", "stepOne", "handover"} \/ disk) => proven

\* A kept download never belongs to an update that is gone.
EmptyListForgets == phase = "upToDate" => ~disk

\* A kept download shows Restart to update, so no other button has to ask about it.
KeptDownloadIsReady ==
    phase \in {"available", "checkingAgain", "beforeDownload", "asking", "askingHour"} => ~disk

\* A click installs from a new list. This is the premise of part B.
FreshListBeforeInstall == phase = "handover" => clicked = "asked"


NoRestartWithoutClick == phase \in {"beforeRestart", "stepOne", "handover"} => clicked \in {"restart", "asked"}

\* No state from which the app never checks again: each state has a clock, or waits for the
\* click on Restart to update, or the app is closed.
ClockOrButton == phase \in CanCheck \cup WithLimit \cup {"ready", "handover", "quit"}

\* A silent download, good or bad, ends in a button.
SilentEndsInButton == [][phase = "silent" => phase' \in {"silent", "ready", "available", "quit"}]_vars

\* A check with Download update can start the silent download, which ends in a button.
SilentTakesOver == phase = "checkingAgain" /\ phase' = "silent" /\ silentOk /\ ~bad

\* A button goes away only with an empty list, an install, a quit or that silent download.
ButtonStays ==
    [][(phase \in Buttons /\ phase' \notin Buttons) =>
        (store = 0 \/ phase = "handover" \/ phase' = "quit" \/ SilentTakesOver)]_vars

\* About 186 MB must not be downloaded again every 6 hours.
NoRepeatedDownload == [][(phase # "silent" /\ phase' = "silent") => ~bad]_vars

\* Before its 60 minutes are over, the wait ends only with an answer of the window.
WaitLastsAnHour == [][(phase = "asking" /\ phase' = "available") => "dl" \notin (old' \ old)]_vars


NotInstalledStays ==
    [][(msg = "notInstalled" /\ msg' # msg) => (clicked' # "no" \/ phase' = "upToDate")]_vars

\* SpecClocks: the app always asks the Store again, or waits for a click on Restart to update.
Asks == phase \in {"checking", "checkingAgain", "beforeDownload"}
KeepsAsking == (phase \notin {"ready", "handover", "quit"}) ~> (Asks \/ phase \in {"ready", "handover", "quit"})

\* SpecAnswers: a listed update that Windows allows gets a button.
ListedGetsButton == (calm /\ store # 0) ~> (phase \in Buttons \/ phase = "quit" \/ store = 0)

\* SpecAnswers: if silent downloads are allowed, it is downloaded without a click.
AllowedGetsDownloaded ==
    (calm /\ store # 0 /\ silentOk) ~>
        (phase \in {"ready", "quit"} \/ clicked # "no" \/ failed \/ store = 0)

\* SpecClicks: and the clicks lead to the new version, not into a circle.
ClicksInstall == (calm /\ store # 0) ~> (store = 0 \/ phase = "quit")

----------------------------------------------------------------------------
(* Witnesses: each must be broken. *)
W_Ready == phase # "ready"
W_Handover == phase # "handover"
W_StepOne == phase # "stepOne"
W_Asking == phase # "asking"
W_WaitEnds == phase # "askingHour"
W_SilentFails == ~(phase = "available" /\ failed /\ msg = "none")
W_StepOneDownloadFailed == ~(phase = "available" /\ again /\ msg = "dlFailed")
W_LateList == ~("list" \in old /\ phase = "beforeRestart")
W_ReadyButOld == ~(phase = "ready" /\ staged # store /\ store # 0)
W_CalmListed == ~(calm /\ store # 0 /\ phase = "idle")
W_BackFailedReady == ~(phase = "ready" /\ msg = "notInstalled")
W_NotInstalledAvailable == ~(phase = "available" /\ msg = "notInstalled")
W_SilentLater == [][~(phase = "checkingAgain" /\ phase' = "silent")]_vars
W_NoWhileDownloading ==
    [][~(phase = "download" /\ clicked = "download" /\ phase' = "available" /\ msg' = "none")]_vars
W_KeptDownloadGoes == [][~(disk /\ phase' = "upToDate" /\ ~disk')]_vars
W_NoStoreWithKeptDownload == ~(phase = "storeOnly" /\ disk)
=============================================================================
