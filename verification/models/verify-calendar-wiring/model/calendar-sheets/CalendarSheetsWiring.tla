---- MODULE CalendarSheetsWiring ----
EXTENDS Naturals

\* Renderer controller/store wiring for Calendar sheets, workout opener,
\* workout note pairing, in-flight mutation protection, and Chat -> Calendar auto-open.
\* The custom workout sheet (Release 2) is one more sheet; its Remove is an
\* intervals.icu delete that runs like a Change, a Move or an End Plan.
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
\*       open, close, confirmRemove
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
  CustomOpenRefusesRemoving    \* custom-workout-controller.ts open() does nothing while a Remove runs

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
  customSheet,             \* "closed" | "open" | "removing"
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
  autoOpenedFromChat
>>

BusyMutation ==
  \/ changeSheet = "working"
  \/ moveSheet = "moving"
  \/ detailsSheet = "ending"

CustomRemoving == customSheet = "removing"

\* clearSheets() refuses while any of these runs (calendar/wiring.ts, CalendarView.tsx).
Busy == BusyMutation \/ CustomRemoving

\* custom.close() does nothing while a Remove runs.
CustomClosed == IF CustomRemoving THEN "removing" ELSE "closed"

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
  /\ customSheet \in {"closed", "open", "removing"}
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
         autoOpenedFromChat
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
       autoOpenedFromChat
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
       userPaged, inFlightClosedViolation, openerHijackedNav
     >>

\* Calendar action openThisWeek (calendar/wiring.ts:235-239 -> clearFor(null)).
OpenThisWeek ==
  /\ openerPending' = FALSE
  /\ openerWorkout' = "none"
  /\ userPaged' = FALSE
  /\ workoutSheet' = "closed"
  /\ customSheet' = CustomClosed
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ IF ClearForGuardsInFlight /\ Busy THEN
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
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
     >>

\* Calendar action openDetails (calendar/wiring.ts:240-243 -> clearFor("details")).
OpenDetailsFromNav ==
  /\ openerPending' = FALSE
  /\ openerWorkout' = "none"
  /\ userPaged' = FALSE
  /\ workoutSheet' = "closed"
  /\ customSheet' = CustomClosed
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ IF ClearForGuardsInFlight /\ Busy THEN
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
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
     >>

\* Calendar action openWorkout(w, wk) from Chat or Activity review (calendar/wiring.ts:244-248).
OpenWorkoutFromNav ==
  \E w \in Workouts, wk \in Weeks :
    /\ LET cleared == ~(ClearForGuardsInFlight /\ Busy) IN
         /\ workoutSheet' = "closed"
         /\ customSheet' = CustomClosed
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
         openerHijackedNav, autoOpenedFromChat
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
            inFlightClosedViolation
          >>
     ELSE IF openerWeek /= calTargetWeek THEN
       \* Off-range: workout-opener.ts:39-43 re-arms opening and calls showWeekOf(openerWeek).
       /\ calRefresh' = "refreshing"
       /\ calTargetWeek' = openerWeek
       /\ openerHijackedNav' = (openerHijackedNav \/ view /= "calendar" \/ userPaged)
       /\ UNCHANGED <<
            workoutSheet, noteSheet, openerPending, openerWorkout, userPaged,
            customSheet, inFlightClosedViolation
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
            /\ IF CustomOpenRefusesRemoving /\ CustomRemoving THEN
                 UNCHANGED <<customSheet, inFlightClosedViolation>>
               ELSE
                 /\ customSheet' = "open"
                 /\ inFlightClosedViolation' = (inFlightClosedViolation \/ CustomRemoving)
            /\ UNCHANGED <<workoutSheet, noteSheet>>
          ELSE IF openerShow = "sheet" THEN
            /\ openerHijackedNav' = (openerHijackedNav \/ view /= "calendar" \/ userPaged)
            /\ workoutSheet' = openerWorkout
            /\ noteSheet' = IF WorkoutActionsPairNote THEN openerWorkout ELSE noteSheet
            /\ UNCHANGED <<customSheet, inFlightClosedViolation>>
          ELSE
            /\ openerHijackedNav' = (openerHijackedNav \/ view /= "calendar" \/ userPaged)
            /\ UNCHANGED <<workoutSheet, noteSheet, customSheet, inFlightClosedViolation>>
       /\ UNCHANGED calTargetWeek
  /\ UNCHANGED <<
       view, detailsSheet, changeSheet, moveSheet, openerWeek, openerShow,
       activateMicrotask, autoOpenHijackedView, autoOpenedFromChat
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
         autoOpenedFromChat
       >>
  
\* Athlete clicks Plan details button on Calendar (CalendarView.tsx:614 -> clearSheets + detailsActions.open).
ClickOpenDetails ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ ~Busy
  /\ detailsSheet = "closed"
  /\ customSheet' = "closed"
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
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
     >>

\* Athlete clicks a workout card on the Calendar grid (CalendarView.tsx:694-696 -> workoutActions.open).
ClickOpenWorkout ==
  \E w \in Workouts :
    /\ view = "calendar"
    /\ calState = "ready"
    /\ ~Busy
    /\ detailsSheet' = "closed"
    /\ changeSheet' = "closed"
    /\ moveSheet' = "closed"
    /\ customSheet' = "closed"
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
         autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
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
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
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
       autoOpenedFromChat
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
       autoOpenedFromChat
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
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
     >>

\* Athlete opens and starts an intervals.icu Change decision (change-controller.ts).
OpenChangeWorking ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ ~Busy
  /\ changeSheet = "closed"
  /\ customSheet' = "closed"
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
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
     >>

FinishChangeWorking ==
  /\ changeSheet = "working"
  /\ changeSheet' = "closed"
  /\ UNCHANGED <<
       customSheet, view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, moveSheet, openerPending, openerWorkout,
       openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat
     >>

\* Athlete opens and confirms a workout drag/move (move-controller.ts).
OpenMoveWorking ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ ~Busy
  /\ moveSheet = "closed"
  /\ customSheet' = "closed"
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
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
     >>

FinishMoveWorking ==
  /\ moveSheet = "moving"
  /\ moveSheet' = "closed"
  /\ UNCHANGED <<
       customSheet, view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, openerPending, openerWorkout,
       openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat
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
       autoOpenedFromChat
     >>

\* Athlete clicks a custom workout on the Calendar grid (calendar/wiring.ts
\* customWorkoutActions.open: opener.cancel, then clearSheets, then custom.open).
ClickOpenCustom ==
  /\ view = "calendar"
  /\ calState = "ready"
  /\ ~Busy
  /\ workoutSheet' = "closed"
  /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
  /\ detailsSheet' = "closed"
  /\ changeSheet' = "closed"
  /\ moveSheet' = "closed"
  /\ customSheet' = "open"
  /\ IF OpenerCancelledOnOtherSheet THEN
       /\ openerPending' = FALSE
       /\ openerWorkout' = "none"
       /\ userPaged' = FALSE
     ELSE
       UNCHANGED <<openerPending, openerWorkout, userPaged>>
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, openerWeek,
       openerShow, activateMicrotask, inFlightClosedViolation,
       autoOpenHijackedView, openerHijackedNav, autoOpenedFromChat
     >>

\* Athlete confirms Remove in the custom workout sheet (custom-workout-controller.ts confirmRemove).
StartCustomRemove ==
  /\ view = "calendar"
  /\ customSheet = "open"
  /\ customSheet' = "removing"
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat
     >>

\* The Remove ends: removed (the sheet closes) or failed (the sheet says so).
FinishCustomRemove ==
  /\ customSheet = "removing"
  /\ customSheet' \in {"closed", "open"}
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat
     >>

\* Athlete closes the custom workout sheet.
CloseCustomSheet ==
  /\ customSheet = "open"
  /\ customSheet' = "closed"
  /\ UNCHANGED <<
       view, calState, calRefresh, calWeek, calTargetWeek, workoutSheet,
       noteSheet, detailsSheet, changeSheet, moveSheet, openerPending,
       openerWorkout, openerWeek, openerShow, activateMicrotask, userPaged,
       inFlightClosedViolation, autoOpenHijackedView, openerHijackedNav,
       autoOpenedFromChat
     >>

\* Athlete presses Open Calendar on a Sent line in Chat (calendar/wiring.ts
\* customWorkoutActions.showInCalendar): clearSheets, then the opener asks for the
\* custom sheet, or for the week only when a change still runs.
ShowCustomInCalendar ==
  \E wk \in Weeks :
    /\ LET cleared == ~(ClearForGuardsInFlight /\ Busy) IN
         /\ workoutSheet' = "closed"
         /\ noteSheet' = IF WorkoutActionsPairNote THEN "none" ELSE noteSheet
         /\ customSheet' = CustomClosed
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
         openerHijackedNav, autoOpenedFromChat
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
  \/ StartCustomRemove
  \/ FinishCustomRemove
  \/ CloseCustomSheet
  \/ ShowCustomInCalendar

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

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessBusyMutationReached ==
  ~BusyMutation

WitnessWorkoutSheetOpened ==
  ~(workoutSheet /= "closed" /\ noteSheet = workoutSheet)

WitnessAutoOpenedFromChat ==
  ~autoOpenedFromChat

WitnessOpenerInFlight ==
  ~(openerPending /\ calRefresh = "refreshing")

====
