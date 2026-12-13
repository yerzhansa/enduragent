----------------------------- MODULE ChatParts -----------------------------
EXTENDS Integers, FiniteSets, TLC

(*
  What the three models of the rebuilt Desktop Chat share. The design is in
  specs/004-desktop-chat-simplification/architecture.md.

    ChatQueue.tla    messages, the sender, replies and Coach Questions
    ChatWorkout.tla  the workout card, its writes and its account
    ChatFeed.tla     the window feed, the Plan Change check, Plan Changes, the
                     Draft Plan, and Delete history over all parts

  Each model has the whole window, so each one checks that its own changes reach
  it. What one model uses from another one is in "The borders" below. The model
  that owns it proves it as a property.

  Without is the set of design rules that are taken out. The real design has
  none. scripts/check.ts takes out one rule at a time and expects TLC to find
  the bug that the rule prevents.
*)

CONSTANTS
  MaxEvents,  \* how many outside events one run can have
  Without     \* the design rules that are taken out

VARIABLES
  link,       \* off (the app is closed), or the window: closed current lagging missed
  shown,      \* the version or id that the buttons of the window send back, or 0
  events      \* outside events so far

window == <<link, shown>>

On(rule) == rule \notin Without
Up    == link # "off"                   \* the coach process runs
Open  == link \notin {"off", "closed"}  \* the athlete can press things
Event == events < MaxEvents /\ events' = events + 1

-----------------------------------------------------------------------------
(* The window. `truth` is what the buttons should send back now. *)

\* Every change in the coach process goes to the window.
Tell == link' = (IF link = "current" THEN "lagging" ELSE link) /\ UNCHANGED shown

\* One change in each model that the rule tell-every-change can leave out.
TellByRule == IF On("tell-every-change") THEN Tell ELSE UNCHANGED window

\* The app quits or crashes at any point, and starts again.
QuitApp  == Up /\ Event /\ link' = "off" /\ shown' = 0
StartApp == ~Up /\ link' = "closed" /\ UNCHANGED <<shown, events>>

OpenWindow(truth) ==
  /\ link = "closed" /\ link' = "current" /\ shown' = truth /\ UNCHANGED events

\* The athlete closes the window, or it loses its connection.
CloseWindow == Open /\ Event /\ link' = "closed" /\ shown' = 0

LoseChange == link = "lagging" /\ Event /\ link' = "missed" /\ UNCHANGED shown

\* A change in a part of the Chat that is in another model.
OtherPartTells == link = "current" /\ Tell /\ UNCHANGED events

ReadChange(truth) ==
  /\ link = "lagging" /\ link' = "current" /\ shown' = truth /\ UNCHANGED events

\* The next tick has a number that does not follow. The window reads the whole
\* state again.
NoticeGap(truth) ==
  /\ link = "missed" /\ On("tick-shows-a-gap") /\ link' = "current"
  /\ shown' = (IF On("count-the-changes") THEN truth ELSE shown)
  /\ UNCHANGED events

WindowReads(truth) == ReadChange(truth) \/ NoticeGap(truth)
WindowMoves(truth) ==
  OpenWindow(truth) \/ CloseWindow \/ LoseChange \/ OtherPartTells \/ WindowReads(truth)

WindowTypeOK ==
  link \in {"off", "closed", "current", "lagging", "missed"} /\ events \in 0..MaxEvents

-----------------------------------------------------------------------------
(*
  The borders.

  A turn is one batch of messages or one option, until it is closed or left.
    none    no turn is open
    talk    the Coach replies
    saved   the cards of the reply are committed
    stored  the turn is in the history
    posted  the card entry is in the conversation
    paused  stopped, or refused and waiting to go again: still the same turn

  ChatQueue proves that a turn takes only these steps (TurnTakesItsSteps), that a
  turn that goes again is the same turn (TurnKeepsItsCards), that it makes at most
  one card of each kind (OneCardPerTurn), and that Delete history waits for it
  (DeleteWaitsForTheTurn). ChatWorkout and ChatFeed take every one of these steps,
  at any moment.
*)

TurnStates == {"none", "talk", "saved", "stored", "posted", "paused"}

TurnSteps == {
  <<"none", "talk">>,      \* the sender starts a new turn
  <<"talk", "saved">>, <<"saved", "stored">>, <<"stored", "posted">>, <<"posted", "none">>,
  <<"talk", "paused">>,    \* Stop, a failure, or the provider refuses
  <<"paused", "talk">>,    \* the same turn goes again
  <<"paused", "none">> }   \* Discard, Skip, or Remove of its last message

\* What the coach process does with the turn at its start.
TurnStartSteps == {
  <<"talk", "paused">>, <<"saved", "paused">>, <<"paused", "paused">>,
  <<"stored", "none">>, <<"posted", "none">>,
  <<"none", "none">>,
  <<"none", "paused">> }   \* an option that the old version left behind

ReplyRuns(turn) == turn \notin {"none", "paused"}

(*
  ChatWorkout proves that the workout card takes only these steps
  (WorkoutTakesItsSteps). ChatFeed takes every one of them.
    none     no card, or Delete history closed it
    open     the athlete can send it or close it
    sending  writes go out
    over     sent, canceled or dismissed
*)
WorkoutSteps == {
  <<"open", "sending">>, <<"sending", "open">>, <<"sending", "over">>, <<"open", "over">> }

=============================================================================
