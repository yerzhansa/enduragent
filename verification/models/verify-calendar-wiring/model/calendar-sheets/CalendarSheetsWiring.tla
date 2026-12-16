---- MODULE CalendarSheetsWiring ----
EXTENDS Naturals

\* Renderer controller/store wiring for Calendar sheets, workout opener,
\* workout note pairing, in-flight mutation protection, and Chat -> Calendar auto-open.
\* The custom workout sheet (Release 2) is one more sheet; its Remove, Keep and
\* Restore are intervals.icu writes that run like a Change, a Move or an End Plan.
\* A Chat send writes a custom workout while Calendar may be shown.
\*
\* Code anchors (see references/coverage.json for the sync commit):
\*   - apps/desktop-renderer/src/calendar/wiring.ts:
\*       leavePlanChange, startCalendar (clearSheets, clearFor, opener, details ended,
\*       detailsActions.replace, workoutActions, customWorkoutActions (open,
\*       showInCalendar), calendarActions, store.subscribe view transitions &
\*       opensCalendarAfterActivate)
\*   - apps/desktop-renderer/src/calendar/workout-opener.ts:
\*       createWorkoutOpener (request, cancel, observe)
\*   - apps/desktop-renderer/src/calendar/custom-workout-controller.ts:
\*       open, close, decideChanged (Keep, Restore), confirmRemove, customBusy, heldWorkout
\*   - apps/desktop-renderer/src/ui/calendar/CalendarView.tsx: CustomLayer (gone, heldWorkout)
\*   - apps/desktop-renderer/src/page-wiring.ts:
\*       refreshOpenCalendarPage

CONSTANTS
  ClearForGuardsInFlight,      \* calendar/wiring.ts:212-218 guards working/moving/ending in clearFor
  ReplaceGuardsEnding,         \* calendar/wiring.ts:150 guards detailsEnding(calendarDetails) in replace()
  WorkoutActionsPairNote,      \* calendar/wiring.ts:187,191,195,202,209 pairs note.sheetOpen with workout open/close
  AutoOpenRechecksChat,        \* calendar/wiring.ts:266,269 checks activeView === "chat" in microtask
  OpenerCancelledOnOtherSheet, \* calendar/wiring.ts: details/change/move/workout/approve open cancels pending opener
                               \* (the Approve sheet has no variable here; its open shares this flag)
  OpenerCancelledOnNavOrLeave, \* calendar/wiring.ts: leaving Calendar or paging weeks (Previous/Next/Today/Season strip) cancels pending opener
  ShowInCalendarGuardsInFlight, \* calendar/wiring.ts showInCalendar asks for the custom sheet only when clearSheets() cleared
  CustomOpenRefusesBusy,       \* custom-workout-controller.ts open() does nothing while customBusy
  SheetHoldsWorkout,           \* a running or failed Keep/Restore/Remove holds its workout; CustomLayer renders it off-week
  OutdatedHoldsWorkout,        \* a Keep/Restore answered gone or changed (outdated) holds its workout like a failure
  ClearSheetsKeepsHeld,        \* calendar/wiring.ts clearSheets() returns false at once while a sheet holds its workout
  CustomBusyGuardsKeep,        \* customBusy() (close, open, askCoach, CalendarView locked) covers a running Keep/Restore
  RefreshOnChatSendLanded      \* calendar/wiring.ts refreshes a shown Calendar when a Chat send stops sending

Workouts == {"wA", "wB"}
Weeks == {"w1", "w2"}

VARIABLES
  view,                    \* "chat" | "calendar" | "other"
  calState,                \* "loading" | "ready"
  calRefresh,              \* "idle" | "refreshing"
  calWeek,                 \* "w1" | "w2"
  calTargetWeek,           \* "w1" | "w2"
  workoutSheet,            \* "closed" | "wA" | "wB"
  noteSheet,               \* "none" | "wA" | "wB"
  detailsSheet,            \* "closed" | "open" | "ending"
  changeSheet,             \* "closed" | "open" | "working"
  moveSheet,               \* "closed" | "open" | "moving"
  customSheet,             \* "closed" | "open" | "busy" | "failed" | "done" | "outdated" (a Keep/Restore/Remove runs, failed,
                           \* Keep/Restore succeeded, or Keep/Restore did nothing because the workout was gone or changed)
  customAction,            \* "none" | "remove" | "keep" (Keep or Restore): the running action
  customWeek,              \* "w1" | "w2": the week of the open custom workout
  resultSeen,              \* BOOLEAN: the athlete has had the failed, done or outdated sheet on screen
  chatSend,                \* "idle" | "sending": a Chat workout send runs
  resultLost,              \* TRUE if a running action, or a result the athlete never saw, was dropped
  openerPending,           \* BOOLEAN: workout-opener.ts has a pending request
  openerWorkout,           \* "none" | "wA" | "wB" | "custom" (the Sent line's custom workout)
  openerWeek,              \* "w1" | "w2"
  openerShow,              \* "sheet" | "week"
  activateMicrotask,       \* BOOLEAN: queueMicrotask scheduled by opensCalendarAfterActivate
  userPaged,               \* BOOLEAN: athlete explicitly paged weeks while openerPending
  inFlightClosedViolation, \* TRUE if clearFor or replace closed a working/moving/ending sheet
  autoOpenHijackedView,    \* TRUE if activate microtask switched away from "other"
  openerHijackedNav,       \* TRUE if opener acted off-page or after explicit week paging
  autoOpenedFromChat       \* BOOLEAN: witness flag that Chat -> Calendar auto-open occurred

vars == <<
  view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet, noteSheet,
  detailsSheet, changeSheet, moveSheet, customSheet, openerPending, openerWorkout,
  openerWeek, openerShow, activateMicrotask, userPaged,
  inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
  autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
>>

BusyMutation ==
  \/ changeSheet = "working"
  \/ moveSheet = "moving"
  \/ detailsSheet = "ending"

CustomBusy == customSheet = "busy"
HeldOutdated == IF OutdatedHoldsWorkout THEN {"outdated"} ELSE {}
CustomHeld == customSheet \in {"busy", "failed"} \cup HeldOutdated
CustomResult == customSheet \in {"failed", "done", "outdated"}
\* The sheet's step holds its workout (heldWorkout, or a done step's new version: sheetWorkout).
CustomShownAnyWeek == customSheet \in {"busy", "failed", "done"} \cup HeldOutdated

\* custom.close() and CalendarView's clearSheets refuse while customBusy.
CloseRefused == CustomBusy /\ (customAction = "remove" \/ CustomBusyGuardsKeep)
CalendarLocked == BusyMutation \/ CloseRefused
CustomClosed == IF CloseRefused THEN customSheet ELSE "closed"

\* calendar/wiring.ts clearSheets(): the held-sheet return, then the in-flight mutation return.
WiringKeeps == ClearSheetsKeepsHeld /\ CustomHeld
WiringCleared == ~(WiringKeeps \/ (ClearForGuardsInFlight /\ BusyMutation))
WiringCustom == IF WiringKeeps THEN customSheet ELSE CustomClosed

\* CustomLayer shows the sheet for a listed workout, or a held one off-week.
Rendered ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ customSheet /= "closed"
  /\ (calWeek = customWeek \/ (SheetHoldsWorkout /\ CustomShownAnyWeek))

\* The sheet becomes next. Dropping a running action, or a failure or an outdated Keep/Restore
\* the athlete never had on screen, loses that result (athlete: the athlete closes what is on screen).
\* A Keep/Restore success counts only when the sheet drops by itself (passive): a link
\* from Chat may replace it, and the tile shows the new version.
Closes(next, athlete, passive) ==
  /\ customSheet' = next
  /\ resultLost' =
       (resultLost \/
         (next /= customSheet /\
           (CustomBusy \/
             (customSheet \in {"failed", "outdated"} /\ ~resultSeen /\ ~(athlete /\ Rendered)) \/
             (passive /\ customSheet = "done" /\ ~resultSeen))))

OpenSheetCount ==
  (IF workoutSheet /= "closed" THEN 1 ELSE 0) +
  (IF detailsSheet /= "closed" THEN 1 ELSE 0) +
  (IF changeSheet /= "closed" THEN 1 ELSE 0) +
  (IF moveSheet /= "closed" THEN 1 ELSE 0) +
  (IF customSheet /= "closed" THEN 1 ELSE 0)

TypeOK ==
  /\ view \in {"chat", "calendar", "other"}
  /\ calState \in {"loading", "ready"}
  /\ calRefresh \in {"idle", "refreshing"}
  /\ calWeek \in Weeks
  /\ calTargetWeek \in Weeks
  /\ workoutSheet \in {"closed"} \cup Workouts
  /\ noteSheet \in {"none"} \cup Workouts
  /\ detailsSheet \in {"closed", "open", "ending"}
  /\ changeSheet \in {"closed", "open", "working"}
  /\ moveSheet \in {"closed", "open", "moving"}
  /\ customSheet \in {"closed", "open", "busy", "failed", "done", "outdated"}
  /\ customAction \in {"none", "remove", "keep"}
  /\ customWeek \in Weeks
  /\ resultSeen \in BOOLEAN
  /\ chatSend \in {"idle", "sending"}
  /\ resultLost \in BOOLEAN
  /\ openerPending \in BOOLEAN
  /\ openerWorkout \in {"none", "custom"} \cup Workouts
  /\ openerWeek \in Weeks
  /\ openerShow \in {"sheet", "week"}
  /\ activateMicrotask \in BOOLEAN
  /\ userPaged \in BOOLEAN
  /\ inFlightClosedViolation \in BOOLEAN
  /\ autoOpenHijackedView \in BOOLEAN
  /\ openerHijackedNav \in BOOLEAN
  /\ autoOpenedFromChat \in BOOLEAN

Init ==
  /\ view = "chat"
  /\ calState = "loading"
  /\ calRefresh = "idle"
  /\ calWeek = "w1"
  /\ calTargetWeek = "w1"
  /\ workoutSheet = "closed"
  /\ noteSheet = "none"
  /\ detailsSheet = "closed"
  /\ changeSheet = "closed"
  /\ moveSheet = "closed"
  /\ customSheet = "closed"
  /\ openerPending = FALSE
  /\ openerWorkout = "none"
  /\ openerWeek = "w1"
  /\ openerShow = "sheet"
  /\ activateMicrotask = FALSE
  /\ userPaged = FALSE
  /\ inFlightClosedViolation = FALSE
  /\ autoOpenHijackedView = FALSE
  /\ openerHijackedNav = FALSE
  /\ autoOpenedFromChat = FALSE
  /\ customAction = "none"
  /\ customWeek = "w1"
  /\ resultSeen = TRUE
  /\ chatSend = "idle"
  /\ resultLost = FALSE

\* Athlete switches activeView via sidebar (calendar/wiring.ts:251-259).
SwitchView ==
  \E v \in {"chat", "calendar", "other"} :
    /\ v /= view
    /\ view' = v
    /\ IF v = "calendar" THEN
         /\ calRefresh' = "refreshing"
         /\ calTargetWeek' = "w1"
         /\ UNCHANGED <<openerPending, openerWorkout, userPaged>>
       ELSE
         /\ UNCHANGED <<calRefresh, calTargetWeek>>
         /\ IF view = "calendar" /\ OpenerCancelledOnNavOrLeave THEN
              /\ openerPending' = FALSE
              /\ openerWorkout' = "none"
              /\ userPaged' = FALSE
            ELSE
              UNCHANGED <<openerPending, openerWorkout, userPaged>>
    /\ UNCHANGED <<
         customSheet, calState, calWeek, workoutSheet, noteSheet, detailsSheet, changeSheet,
         moveSheet, openerWeek, openerShow, activateMicrotask,
         inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
         autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
       >>
  
\* Plan activation lands while on Chat (calendar/wiring.ts:260-271 -> queueMicrotask).
ActivatePlanInChat ==
  /\ view = "chat"
  /\ ~activateMicrotask
  /\ activateMicrotask' = TRUE
  /\ UNCHANGED <<
       customSheet, view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, openerPending,
       openerWorkout, openerWeek, openerShow, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* Queued microtask from opensCalendarAfterActivate runs (calendar/wiring.ts:268-270).
RunActivateMicrotask ==
  /\ activateMicrotask
  /\ activateMicrotask' = FALSE
  /\ IF AutoOpenRechecksChat THEN
       IF view = "chat" THEN
         /\ view' = "calendar"
         /\ calRefresh' = "refreshing"
         /\ calTargetWeek' = "w1"
         /\ autoOpenedFromChat' = TRUE
         /\ UNCHANGED autoOpenHijackedView
       ELSE
         UNCHANGED <<view, calRefresh, calTargetWeek, autoOpenHijackedView, autoOpenedFromChat>>
     ELSE
       /\ view' = "calendar"
       /\ calRefresh' = IF view /= "calendar" THEN "refreshing" ELSE calRefresh
       /\ calTargetWeek' = IF view /= "calendar" THEN "w1" ELSE calTargetWeek
       /\ autoOpenHijackedView' = (autoOpenHijackedView \/ view = "other")
       /\ autoOpenedFromChat' = (autoOpenedFromChat \/ view = "chat")
  /\ UNCHANGED <<
       customSheet, calState, calWeek, workoutSheet, noteSheet, detailsSheet, changeSheet,
       moveSheet, openerPending, openerWorkout, openerWeek, openerShow,
       userPaged, inFlightClosedViolation, openerHijackedNav, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* Calendar action openThisWeek (calendar/wiring.ts:235-239 -> clearFor(null)).
OpenThisWeek ==
  /\ openerPending' = FALSE
  /\ openerWorkout' = "none"
  /\ userPaged' = FALSE
  /\ workoutSheet' = "closed"
  /\ Closes(WiringCustom, FALSE, FALSE)
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ IF ~WiringCleared THEN
       UNCHANGED <<detailsSheet, changeSheet, moveSheet, inFlightClosedViolation>>
     ELSE
       /\ inFlightClosedViolation' = (inFlightClosedViolation \/ BusyMutation)
       /\ detailsSheet' = "closed"
       /\ changeSheet' = "closed"
       /\ moveSheet' = "closed"
  /\ view' = "calendar"
  /\ calRefresh' = "refreshing"
  /\ calTargetWeek' = "w1"
  /\ UNCHANGED <<
       calState, calWeek, openerWeek, openerShow, activateMicrotask,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
     >>

\* Calendar action openDetails (calendar/wiring.ts:240-243 -> clearFor("details")).
OpenDetailsFromNav ==
  /\ openerPending' = FALSE
  /\ openerWorkout' = "none"
  /\ userPaged' = FALSE
  /\ workoutSheet' = "closed"
  /\ Closes(WiringCustom, FALSE, FALSE)
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ IF ~WiringCleared THEN
       UNCHANGED <<detailsSheet, changeSheet, moveSheet, inFlightClosedViolation>>
     ELSE
       /\ inFlightClosedViolation' = (inFlightClosedViolation \/ BusyMutation)
       /\ detailsSheet' = "open"
       /\ changeSheet' = "closed"
       /\ moveSheet' = "closed"
  /\ IF view = "calendar" THEN
       UNCHANGED <<view, calRefresh, calTargetWeek>>
     ELSE
       /\ view' = "calendar"
       /\ calRefresh' = "refreshing"
       /\ calTargetWeek' = "w1"
  /\ UNCHANGED <<
       calState, calWeek, openerWeek, openerShow, activateMicrotask,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
     >>

\* Calendar action openWorkout(w, wk) from Chat or Activity review (calendar/wiring.ts:244-248).
OpenWorkoutFromNav ==
  \E w \in Workouts, wk \in Weeks :
    /\ LET cleared == WiringCleared IN
         /\ workoutSheet' = "closed"
         /\ Closes(WiringCustom, FALSE, FALSE)
         /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
         /\ IF cleared THEN
              /\ inFlightClosedViolation' = (inFlightClosedViolation \/ BusyMutation)
              /\ detailsSheet' = "closed"
              /\ changeSheet' = "closed"
              /\ moveSheet' = "closed"
            ELSE
              UNCHANGED <<detailsSheet, changeSheet, moveSheet, inFlightClosedViolation>>
         /\ openerPending' = TRUE
         /\ openerWorkout' = w
         /\ openerWeek' = wk
         /\ openerShow' = IF cleared THEN "sheet" ELSE "week"
         /\ userPaged' = FALSE
         /\ IF view = "calendar" THEN
              /\ view' = "calendar"
              /\ calRefresh' = "refreshing"
              /\ calTargetWeek' = calWeek
            ELSE
              /\ view' = "calendar"
              /\ calRefresh' = "refreshing"
              /\ calTargetWeek' = "w1"
    /\ UNCHANGED <<
         calState, calWeek, activateMicrotask, autoOpenHijackedView,
         openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
       >>
  
\* In-flight Calendar read resolves and runs opener.observe(next) (wiring.ts:31-38, workout-opener.ts:29-48).
CalendarReadResolves ==
  /\ calState = "loading" \/ calRefresh = "refreshing"
  /\ calState' = "ready"
  /\ calWeek' = calTargetWeek
  /\ IF ~openerPending THEN
       /\ calRefresh' = "idle"
       /\ UNCHANGED <<
            calTargetWeek, workoutSheet, noteSheet, openerPending,
            openerWorkout, userPaged, openerHijackedNav, customSheet,
            inFlightClosedViolation, customAction, customWeek, resultLost
          >>
     ELSE IF openerWeek /= calTargetWeek THEN
       \* Off-range: workout-opener.ts:39-43 re-arms opening and calls showWeekOf(openerWeek).
       /\ calRefresh' = "refreshing"
       /\ calTargetWeek' = openerWeek
       /\ openerHijackedNav' = (openerHijackedNav \/ view /= "calendar" \/ userPaged)
       /\ UNCHANGED <<
            workoutSheet, noteSheet, openerPending, openerWorkout, userPaged,
            customSheet, inFlightClosedViolation, customAction, customWeek, resultLost
          >>
     ELSE
       \* In-range: consumes opening; if show = "sheet", calls openCard (does not close other sheets!).
       /\ calRefresh' = "idle"
       /\ openerPending' = FALSE
       /\ openerWorkout' = "none"
       /\ userPaged' = FALSE
       /\ IF openerShow = "sheet" /\ openerWorkout = "custom" THEN
            \* workout-opener.ts calls custom.open, which closes no other sheet.
            /\ openerHijackedNav' = (openerHijackedNav \/ view /= "calendar" \/ userPaged)
            /\ IF CustomOpenRefusesBusy /\ CustomBusy THEN
                 UNCHANGED <<customSheet, inFlightClosedViolation, customAction, customWeek, resultLost>>
               ELSE
                 /\ Closes("open", FALSE, FALSE)
                 /\ customAction' = "none"
                 /\ customWeek' = openerWeek
                 /\ inFlightClosedViolation' = (inFlightClosedViolation \/ CustomBusy)
            /\ UNCHANGED <<workoutSheet, noteSheet>>
          ELSE IF openerShow = "sheet" THEN
            /\ openerHijackedNav' = (openerHijackedNav \/ view /= "calendar" \/ userPaged)
            /\ workoutSheet' = openerWorkout
            /\ noteSheet' = IF WorkoutActionsPairNote THEN openerWorkout ELSE noteSheet
            /\ UNCHANGED <<customSheet, inFlightClosedViolation, customAction, customWeek, resultLost>>
          ELSE
            /\ openerHijackedNav' = (openerHijackedNav \/ view /= "calendar" \/ userPaged)
            /\ UNCHANGED <<
                 workoutSheet, noteSheet, customSheet, inFlightClosedViolation, customAction,
                 customWeek, resultLost
               >>
       /\ UNCHANGED calTargetWeek
  /\ UNCHANGED <<
       view, detailsSheet, changeSheet, moveSheet, openerWeek, openerShow,
       activateMicrotask, autoOpenHijackedView, autoOpenedFromChat, resultSeen, chatSend
     >>

\* Athlete clicks Previous / Next / Today or a Season strip week on Calendar (calendar/wiring.ts bindCalendarActions).
ClickPageWeek ==
  \E wk \in Weeks :
    /\ view = "calendar"
    /\ calState = "ready"
    /\ wk /= calWeek
    /\ calRefresh' = "refreshing"
    /\ calTargetWeek' = wk
    /\ IF OpenerCancelledOnNavOrLeave THEN
         /\ openerPending' = FALSE
         /\ openerWorkout' = "none"
         /\ userPaged' = FALSE
       ELSE
         /\ userPaged' = (userPaged \/ openerPending)
         /\ UNCHANGED <<openerPending, openerWorkout>>
    /\ UNCHANGED <<
         customSheet, view, calState, calWeek, workoutSheet, noteSheet, detailsSheet,
         changeSheet, moveSheet, openerWeek, openerShow, activateMicrotask,
         inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
         autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
       >>
  
\* Athlete clicks Plan details button on Calendar (CalendarView.tsx:614 -> clearSheets + detailsActions.open).
ClickOpenDetails ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ ~CalendarLocked
  /\ detailsSheet = "closed"
  /\ Closes("closed", TRUE, FALSE)
  /\ workoutSheet' = "closed"
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ changeSheet' = "closed"
  /\ moveSheet' = "closed"
  /\ detailsSheet' = "open"
  /\ IF OpenerCancelledOnOtherSheet THEN
       /\ openerPending' = FALSE
       /\ openerWorkout' = "none"
       /\ userPaged' = FALSE
     ELSE
       UNCHANGED <<openerPending, openerWorkout, userPaged>>
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, openerWeek,
       openerShow, activateMicrotask, inFlightClosedViolation,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
     >>

\* Athlete clicks a workout card on the Calendar grid (CalendarView.tsx:694-696 -> workoutActions.open).
ClickOpenWorkout ==
  \E w \in Workouts :
    /\ view = "calendar"
    /\ calState = "ready"
    /\ ~CalendarLocked
    /\ detailsSheet' = "closed"
    /\ changeSheet' = "closed"
    /\ moveSheet' = "closed"
    /\ Closes("closed", TRUE, FALSE)
    /\ workoutSheet' = w
    /\ noteSheet' = IF WorkoutActionsPairNote THEN w ELSE noteSheet
    /\ IF OpenerCancelledOnOtherSheet THEN
         /\ openerPending' = FALSE
         /\ openerWorkout' = "none"
         /\ userPaged' = FALSE
       ELSE
         UNCHANGED <<openerPending, openerWorkout, userPaged>>
    /\ UNCHANGED <<
         view, calState, calRefresh, calWeek, calTargetWeek, openerWeek,
         openerShow, activateMicrotask, inFlightClosedViolation,
         autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
       >>
  
\* Athlete closes the workout sheet (calendar/wiring.ts bindCalendarWorkoutActions close).
CloseWorkoutSheet ==
  /\ workoutSheet /= "closed"
  /\ workoutSheet' = "closed"
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ UNCHANGED <<
       customSheet, view, calState, calRefresh, calWeek, calTargetWeek, detailsSheet,
       changeSheet, moveSheet, openerPending, openerWorkout, openerWeek,
       openerShow, activateMicrotask, userPaged, inFlightClosedViolation,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* Athlete starts ending the Plan from Plan details (details-controller.ts: confirmEnd).
StartDetailsEnd ==
  /\ view = "calendar"
  /\ detailsSheet = "open"
  /\ detailsSheet' = "ending"
  /\ UNCHANGED <<
       customSheet, view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, changeSheet, moveSheet, openerPending, openerWorkout,
       openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* End Plan finishes (calendar/wiring.ts details ended() -> refresh).
FinishDetailsEnd ==
  /\ detailsSheet = "ending"
  /\ detailsSheet' = "closed"
  /\ UNCHANGED <<
       customSheet, view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, changeSheet, moveSheet, openerPending, openerWorkout,
       openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* Athlete presses Replace Plan in Plan details (calendar/wiring.ts detailsActions.replace:
\* guard ending, close details, show Chat, start Plan creation).
PressReplacePlan ==
  /\ view = "calendar"
  /\ detailsSheet \in {"open", "ending"}
  /\ IF ReplaceGuardsEnding /\ detailsSheet = "ending" THEN
       UNCHANGED <<
         view, detailsSheet, openerPending, openerWorkout, userPaged,
         inFlightClosedViolation
       >>
     ELSE
       /\ inFlightClosedViolation' = (inFlightClosedViolation \/ detailsSheet = "ending")
       /\ detailsSheet' = "closed"
       /\ view' = "chat"
       /\ IF OpenerCancelledOnNavOrLeave THEN
            /\ openerPending' = FALSE
            /\ openerWorkout' = "none"
            /\ userPaged' = FALSE
          ELSE
            UNCHANGED <<openerPending, openerWorkout, userPaged>>
  /\ UNCHANGED <<
       customSheet, calState, calRefresh, calWeek, calTargetWeek, workoutSheet, noteSheet,
       changeSheet, moveSheet, openerWeek, openerShow, activateMicrotask,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* Athlete opens and starts an intervals.icu Change decision (change-controller.ts).
OpenChangeWorking ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ ~CalendarLocked
  /\ changeSheet = "closed"
  /\ Closes("closed", TRUE, FALSE)
  /\ workoutSheet' = "closed"
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ detailsSheet' = "closed"
  /\ moveSheet' = "closed"
  /\ changeSheet' = "working"
  /\ IF OpenerCancelledOnOtherSheet THEN
       /\ openerPending' = FALSE
       /\ openerWorkout' = "none"
       /\ userPaged' = FALSE
     ELSE
       UNCHANGED <<openerPending, openerWorkout, userPaged>>
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, openerWeek,
       openerShow, activateMicrotask, inFlightClosedViolation,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
     >>

FinishChangeWorking ==
  /\ changeSheet = "working"
  /\ changeSheet' = "closed"
  /\ UNCHANGED <<
       customSheet, view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, moveSheet, openerPending, openerWorkout,
       openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* Athlete opens and confirms a workout drag/move (move-controller.ts).
OpenMoveWorking ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ ~CalendarLocked
  /\ moveSheet = "closed"
  /\ Closes("closed", TRUE, FALSE)
  /\ workoutSheet' = "closed"
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ detailsSheet' = "closed"
  /\ changeSheet' = "closed"
  /\ moveSheet' = "moving"
  /\ IF OpenerCancelledOnOtherSheet THEN
       /\ openerPending' = FALSE
       /\ openerWorkout' = "none"
       /\ userPaged' = FALSE
     ELSE
       UNCHANGED <<openerPending, openerWorkout, userPaged>>
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, openerWeek,
       openerShow, activateMicrotask, inFlightClosedViolation,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
     >>

FinishMoveWorking ==
  /\ moveSheet = "moving"
  /\ moveSheet' = "closed"
  /\ UNCHANGED <<
       customSheet, view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, openerPending, openerWorkout,
       openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* Athlete clicks "Ask the coach to change it" on the workout card (calendar/wiring.ts
\* openChangeInChat): the sheet closes and Chat opens with the request in its text box.
AskCoachToChange ==
  /\ view = "calendar"
  /\ workoutSheet /= "closed"
  /\ workoutSheet' = "closed"
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ view' = "chat"
  /\ IF OpenerCancelledOnNavOrLeave THEN
       /\ openerPending' = FALSE
       /\ openerWorkout' = "none"
       /\ userPaged' = FALSE
     ELSE
       UNCHANGED <<openerPending, openerWorkout, userPaged>>
  /\ UNCHANGED <<
       customSheet, calState, calRefresh, calWeek, calTargetWeek, detailsSheet, changeSheet,
       moveSheet, openerWeek, openerShow, activateMicrotask,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend, resultLost
     >>

\* Athlete clicks a custom workout on the Calendar grid (calendar/wiring.ts
\* customWorkoutActions.open: opener.cancel, custom.close, then clearSheets, then custom.open).
ClickOpenCustom ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ ~BusyMutation
  /\ ~CloseRefused
  /\ workoutSheet' = "closed"
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ detailsSheet' = "closed"
  /\ changeSheet' = "closed"
  /\ moveSheet' = "closed"
  /\ Closes("open", TRUE, FALSE)
  /\ customAction' = "none"
  /\ customWeek' = calWeek
  /\ IF OpenerCancelledOnOtherSheet THEN
       /\ openerPending' = FALSE
       /\ openerWorkout' = "none"
       /\ userPaged' = FALSE
     ELSE
       UNCHANGED <<openerPending, openerWorkout, userPaged>>
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, openerWeek,
       openerShow, activateMicrotask, inFlightClosedViolation,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat, resultSeen, chatSend
     >>

\* Athlete starts Remove, Keep or Restore in the custom workout sheet, or tries a
\* failed one again (custom-workout-controller.ts confirmRemove, decideChanged).
StartCustomAction ==
  \E a \in {"remove", "keep"} :
    /\ customSheet \in {"open", "failed", "done", "outdated"}
    /\ Rendered
    /\ customSheet' = "busy"
    /\ customAction' = a
    /\ UNCHANGED <<
         view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
         noteSheet, detailsSheet, changeSheet, moveSheet, openerPending,
         openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
         inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
         autoOpenedFromChat, customWeek, resultSeen, chatSend, resultLost
       >>

\* The action ends. A Remove is removed or gone (the sheet closes) or failed. A Keep or
\* Restore is done, failed, or outdated: the coach answered gone or changed, so nothing
\* changed and the sheet shows Not on intervals.icu or the new choice.
FinishCustomAction ==
  /\ customSheet = "busy"
  /\ customSheet' \in (IF customAction = "remove"
                         THEN {"closed", "failed"}
                         ELSE {"failed", "done", "outdated"})
  /\ customAction' = "none"
  /\ resultSeen' = (customSheet' = "closed")
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customWeek, chatSend, resultLost
     >>

\* The athlete has the failed, done or outdated sheet on screen.
SeeCustomResult ==
  /\ CustomResult
  /\ Rendered
  /\ ~resultSeen
  /\ resultSeen' = TRUE
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, customSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, chatSend, resultLost
     >>

\* Athlete closes the custom workout sheet (Close, Escape, or Ask the coach).
CloseCustomSheet ==
  /\ Rendered
  /\ ~CloseRefused
  /\ Closes("closed", TRUE, FALSE)
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
     >>

\* CalendarView.tsx CustomLayer: the shown week has no such workout, so the sheet
\* is gone and calls custom.close(), unless it holds its workout.
CustomSheetGone ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ customSheet /= "closed"
  /\ calWeek /= customWeek
  /\ ~(SheetHoldsWorkout /\ CustomShownAnyWeek)
  /\ ~CloseRefused
  /\ Closes("closed", FALSE, TRUE)
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
     >>

\* Athlete presses Open Calendar on a Sent line in Chat (calendar/wiring.ts
\* customWorkoutActions.showInCalendar): clearSheets, then the opener asks for the
\* custom sheet, or for the week only when clearSheets() refused.
ShowCustomInCalendar ==
  \E wk \in Weeks :
    /\ LET cleared == WiringCleared IN
         /\ workoutSheet' = "closed"
         /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
         /\ Closes(WiringCustom, FALSE, FALSE)
         /\ IF cleared THEN
              /\ inFlightClosedViolation' = (inFlightClosedViolation \/ BusyMutation)
              /\ detailsSheet' = "closed"
              /\ changeSheet' = "closed"
              /\ moveSheet' = "closed"
            ELSE
              UNCHANGED <<detailsSheet, changeSheet, moveSheet, inFlightClosedViolation>>
         /\ openerPending' = TRUE
         /\ openerWorkout' = "custom"
         /\ openerWeek' = wk
         /\ openerShow' = IF ShowInCalendarGuardsInFlight /\ ~cleared THEN "week" ELSE "sheet"
         /\ userPaged' = FALSE
         /\ view' = "calendar"
         /\ calRefresh' = "refreshing"
         /\ calTargetWeek' = IF view = "calendar" THEN calWeek ELSE "w1"
    /\ UNCHANGED <<
         calState, calWeek, activateMicrotask, autoOpenHijackedView,
         openerHijackedNav, autoOpenedFromChat, customAction, customWeek, resultSeen, chatSend
       >>

\* Athlete presses Send on a workout card in Chat (coach-chat actions.act).
StartChatSend ==
  /\ view = "chat"
  /\ chatSend = "idle"
  /\ chatSend' = "sending"
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, customSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen, resultLost
     >>

\* The send lands on intervals.icu (the card stops sending). A shown Calendar must
\* read again (calendar/wiring.ts store.subscribe), or it keeps the old week.
LandChatSend ==
  /\ chatSend = "sending"
  /\ chatSend' = "idle"
  /\ IF view = "calendar" /\ RefreshOnChatSendLanded THEN
       /\ calRefresh' = "refreshing"
       /\ UNCHANGED resultLost
     ELSE
       /\ resultLost' = (resultLost \/ view = "calendar")
       /\ UNCHANGED calRefresh
  /\ UNCHANGED <<
       view, calState, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, customSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat, customAction, customWeek, resultSeen
     >>

Next ==
  \/ SwitchView
  \/ ActivatePlanInChat
  \/ RunActivateMicrotask
  \/ OpenThisWeek
  \/ OpenDetailsFromNav
  \/ OpenWorkoutFromNav
  \/ CalendarReadResolves
  \/ ClickPageWeek
  \/ ClickOpenDetails
  \/ ClickOpenWorkout
  \/ CloseWorkoutSheet
  \/ StartDetailsEnd
  \/ FinishDetailsEnd
  \/ PressReplacePlan
  \/ OpenChangeWorking
  \/ FinishChangeWorking
  \/ OpenMoveWorking
  \/ FinishMoveWorking
  \/ AskCoachToChange
  \/ ClickOpenCustom
  \/ StartCustomAction
  \/ FinishCustomAction
  \/ SeeCustomResult
  \/ CloseCustomSheet
  \/ CustomSheetGone
  \/ ShowCustomInCalendar
  \/ StartChatSend
  \/ LandChatSend

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Rule 1:
\* clearFor() and replace() never close an already in-flight Change, Move, or End Plan mutation,
\* and the Sent line never opens a custom sheet over a custom Remove that runs.
InFlightMutationProtectedByClearFor ==
  ~inFlightClosedViolation

\* Rule 2:
\* Workout note controller's open sheet always matches the open workout card sheet.
WorkoutNoteFollowsWorkoutSheet ==
  /\ (noteSheet = "none") <=> (workoutSheet = "closed")
  /\ (noteSheet /= "none") => (noteSheet = workoutSheet)

\* Rule 3:
\* Activating a Plan only auto-navigates to Calendar if the athlete is still on Chat.
AutoOpenCalendarOnlyInChat ==
  ~autoOpenHijackedView

\* Rule 4 (Finding F6 on 96031cc80, fixed: opener was not cancelled on sheet opens):
\* At most one of Workout, Details, Change, Move, or custom workout sheets is open in the store at once.
AtMostOneCalendarSheetOpen ==
  OpenSheetCount <= 1

\* Rule 5 (Finding F7 on 96031cc80, fixed: opener was not cancelled on view leave or week paging):
\* A pending openWorkout request never hijacks navigation after the athlete left Calendar
\* or explicitly paged weeks.
OpenerCancelledWhenNavigatingAway ==
  ~openerHijackedNav

\* Rule 6 (repair 3): no in-flight action's result is lost or misapplied on navigation.
\* A running Remove, Keep or Restore keeps its sheet, a failure stays until the athlete
\* has had it on screen, and a Chat send that lands while Calendar shows reads it again.
NoResultLostOnNavigation ==
  ~resultLost

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessBusyMutationReached ==
  ~BusyMutation

WitnessWorkoutSheetOpened ==
  ~(workoutSheet /= "closed" /\ noteSheet = workoutSheet)

WitnessAutoOpenedFromChat ==
  ~autoOpenedFromChat

WitnessHeldOffWeek ==
  ~(CustomShownAnyWeek /\ view = "calendar" /\ calWeek /= customWeek)

WitnessOpenerInFlight ==
  ~(openerPending /\ calRefresh = "refreshing")

====
