------------------------------ MODULE ChatFeed ------------------------------
EXTENDS ChatParts

(*
  How the window hears of changes, and the parts of the Chat that have no model of
  their own: the Plan Change check inside a reply, the Plan Change, the Draft Plan
  and the check that the old version left behind.

  It also has the whole step of Delete history. For that it has a short form of the
  other two models: `queue` for what waits in ChatQueue.tla, `turn` for its reply,
  and `workout` and `entry` for ChatWorkout.tla. ChatParts.tla says which steps
  they can take, and the other models prove it. Here they take any of them.
*)

Rules == {
  "stop-ends-the-check", "check-has-a-limit", "only-a-press-applies", "delete-keeps-plan-change",
  "close-old-check", "approve-names-the-draft",
  "tell-every-change", "count-the-changes", "tick-shows-a-gap",
  "delete-waits-for-messages", "delete-closes-workouts" }

ASSUME Without \subseteq Rules

VARIABLES
  turn,      \* see TurnStates in ChatParts.tla
  check,     \* a Plan Change check runs
  change,    \* Plan Change: none pending paused applied closed
  oldCheck,  \* the old version left a check in its answer box
  draft,     \* Plan creation: none v1 v2 active, or wrong: a draft became the
             \* Plan that was not the one on the screen
  queue,     \* messages and options that wait for a reply: empty waits erased
  workout,   \* none open sending over, see WorkoutSteps in ChatParts.tla
  entry      \* the conversation has the entry of the workout card, or its result

plan  == <<check, change, oldCheck>>
set   == <<workout, entry>>
vars  == <<window, events, turn, plan, draft, queue, set>>

TypeOK ==
  /\ WindowTypeOK /\ shown \in 0..2
  /\ turn \in TurnStates
  /\ check \in BOOLEAN /\ oldCheck \in BOOLEAN
  /\ change \in {"none", "pending", "paused", "applied", "closed"}
  /\ draft \in {"none", "v1", "v2", "active", "wrong"}
  /\ queue \in {"empty", "waits", "erased"}
  /\ workout \in {"none", "open", "sending", "over"} /\ entry \in BOOLEAN

-----------------------------------------------------------------------------

\* What a button of the window sends back: the version of the Draft.
Truth == CASE draft = "v1" -> 1 [] draft = "v2" -> 2 [] OTHER -> 0

ChangeWaits == change \in {"pending", "paused"}
MissingEntry == ~entry /\ workout # "none"

Visible == <<turn, check, change, draft, queue, workout, entry>>

Init ==
  /\ link = "off" /\ shown = 0 /\ events = 0
  /\ turn \in {"none", "talk", "paused"}
  /\ check = FALSE
  /\ change \in {"none", "pending"}
  /\ oldCheck \in BOOLEAN
  /\ oldCheck => change = "none"
  /\ draft \in {"none", "v1"}
  /\ queue \in {"empty", "waits"}
  /\ workout = "none" /\ entry = FALSE

-----------------------------------------------------------------------------
(* The reply *)

\* Every step that ChatQueue.tla allows. A reply with a check is not saved before
\* the check ends.
TurnMoves ==
  /\ Up
  /\ \E step \in TurnSteps :
       /\ turn = step[1] /\ turn' = step[2]
       /\ step[2] = "saved" => ~check
       /\ check' = (check /\ (step[2] = "paused" => ~On("stop-ends-the-check")))
       /\ queue' \in (IF step = <<"none", "talk">> THEN {queue, "empty"} ELSE {queue})
       /\ workout' \in (IF step[2] = "saved" /\ workout = "none" THEN {"none", "open"} ELSE {workout})
       /\ entry' = (entry \/ (step \in {<<"stored", "posted">>, <<"paused", "none">>} /\ MissingEntry))
  /\ Tell
  /\ UNCHANGED <<events, change, oldCheck, draft>>

TurnSaves == turn = "talk" /\ TurnMoves /\ turn' = "saved"
TurnEnds  == turn \in {"saved", "stored", "posted"} /\ TurnMoves

\* The check runs inside the reply. While a Plan Change waits there is no check:
\* the Coach says so in words.
StartCheck ==
  /\ Up /\ turn = "talk" /\ ~check /\ ~ChangeWaits
  /\ check' = TRUE
  /\ Tell
  /\ UNCHANGED <<events, turn, change, oldCheck, draft, queue, set>>

CheckEnds ==
  /\ Up /\ check /\ check' = FALSE /\ On("check-has-a-limit")
  /\ change' \in {"pending", change}             \* a card, or the Coach explains in words
  /\ TellByRule
  /\ UNCHANGED <<events, turn, oldCheck, draft, queue, set>>

CoachApplies ==
  /\ ~On("only-a-press-applies")
  /\ Up /\ turn = "talk" /\ ~check /\ change = "pending" /\ change' = "applied"
  /\ Tell
  /\ UNCHANGED <<events, turn, check, oldCheck, draft, queue, set>>

CoachChangesDraft ==
  /\ Up /\ turn = "talk" /\ ~check /\ draft = "v1" /\ draft' = "v2"
  /\ Tell
  /\ UNCHANGED <<events, turn, plan, queue, set>>

-----------------------------------------------------------------------------
(* Plan Change and Plan creation *)

\* Apply or Cancel. With training data that is too old, Apply changes nothing and
\* the same card says why. When the Plan changed first, the card only closes.
DecideChange ==
  /\ Open
  /\ \/ change = "pending" /\ change' \in {"applied", "closed", "paused"}
     \/ change = "paused" /\ change' = "closed"
  /\ Tell
  /\ UNCHANGED <<events, turn, check, oldCheck, draft, queue, set>>

\* After a sync the same card can be applied, or the Plan changed first.
SyncResumesChange ==
  /\ Up /\ change = "paused" /\ change' \in {"pending", "closed"}
  /\ Tell
  /\ UNCHANGED <<events, turn, check, oldCheck, draft, queue, set>>

\* The three steps are one step here: they save fields and read nothing from Chat.
CreateOrDiscardDraft ==
  /\ Open
  /\ \/ draft = "none" /\ draft' = "v1"
     \/ draft \in {"v1", "v2"} /\ draft' = "none"
  /\ Tell
  /\ UNCHANGED <<events, turn, plan, queue, set>>

ApproveDraft ==
  /\ Open /\ shown # 0 /\ draft \in {"v1", "v2"}
  /\ On("approve-names-the-draft") => shown = Truth
  /\ draft' = (IF shown = Truth THEN "active" ELSE "wrong")
  /\ Tell
  /\ UNCHANGED <<events, turn, plan, queue, set>>

-----------------------------------------------------------------------------
(* The short form of the other two models *)

\* The athlete writes or takes out, or a turn that ends leaves the rest waiting.
QueueMoves ==
  /\ Up /\ queue # "erased" /\ queue' \in {"empty", "waits"} \ {queue}
  /\ Tell
  /\ UNCHANGED <<events, turn, plan, draft, set>>

WorkoutMoves ==
  /\ Up
  /\ \/ \E step \in WorkoutSteps : workout = step[1] /\ workout' = step[2] /\ UNCHANGED entry
     \/ turn = "talk" /\ workout = "over" /\ workout' = "none" /\ entry' = FALSE
  /\ Tell
  /\ UNCHANGED <<events, turn, plan, draft, queue>>

-----------------------------------------------------------------------------
(* Delete history: the whole step, with the conditions of all three models. A Plan
   Change stays. *)

CanDelete ==
  /\ turn = "none" /\ workout # "sending"
  /\ On("delete-waits-for-messages") => queue = "empty"

DeleteHistory ==
  /\ Open /\ Event /\ CanDelete
  /\ queue' = (IF queue = "waits" THEN "erased" ELSE queue)
  /\ entry' = FALSE
  /\ workout' = (IF On("delete-closes-workouts") THEN "none" ELSE workout)
  /\ change' = (IF ChangeWaits /\ ~On("delete-keeps-plan-change") THEN "none" ELSE change)
  /\ Tell
  /\ UNCHANGED <<turn, check, oldCheck, draft>>

-----------------------------------------------------------------------------

Quit ==
  /\ QuitApp /\ check' = FALSE
  /\ UNCHANGED <<turn, change, oldCheck, draft, queue, set>>

Start ==
  /\ StartApp
  /\ \E step \in TurnStartSteps : turn = step[1] /\ turn' = step[2]
  /\ oldCheck' = (oldCheck /\ ~On("close-old-check"))
  /\ workout' = (IF workout = "sending" THEN "open" ELSE workout)
  /\ entry' = (entry \/ (turn \in {"stored", "posted"} /\ MissingEntry))
  /\ queue' \in {queue, "empty"}      \* an option that the old version left behind stops
  /\ UNCHANGED <<check, change, draft>>

Others == UNCHANGED <<turn, plan, draft, queue, set>>
Window == WindowMoves(Truth) /\ Others
Reads  == WindowReads(Truth) /\ Others

Next ==
  \/ TurnMoves \/ StartCheck \/ CheckEnds \/ CoachApplies \/ CoachChangesDraft
  \/ DecideChange \/ SyncResumesChange \/ CreateOrDiscardDraft \/ ApproveDraft
  \/ QueueMoves \/ WorkoutMoves \/ DeleteHistory
  \/ Quit \/ Start \/ Window

\* Fair: what the app does by itself.
Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(CheckEnds) /\ WF_vars(TurnEnds) /\ WF_vars(Reads) /\ WF_vars(Start)
  /\ SF_vars(TurnSaves)   \* the limits of one reply end it, also after many checks

-----------------------------------------------------------------------------
(* What must always be true. The comment names the spec rules. *)

\* FR-017, "Stop during a Plan Change check".
CheckLivesInsideTheReply == check => turn = "talk"

\* FR-035.
OldCheckIsGone == Up => ~oldCheck

\* FR-032, US 7.3: the Plan is the draft that the athlete saw.
ApprovedDraftWasShown == draft # "wrong"

\* C-003, C-004: a window that thinks it is current has the draft that its buttons
\* send back.
WindowShowsTheTruth == link = "current" => shown = Truth

\* FR-037: the whole Delete history erases nothing that waits, and leaves no workout
\* that is not in the conversation.
DeleteIsWhole == queue # "erased" /\ ((Up /\ turn = "none") => ~MissingEntry)

(* What must be true of every step *)

\* C-003, C-004, FR-028: the window hears of every change that it draws.
EveryChangeIsTold == [][ (link = "current" /\ Visible' # Visible) => link' # "current" ]_vars

\* FR-018, FR-037: a Plan Change that waits ends only with a press, or when a sync
\* finds another Plan.
PlanChangeWaitsForTheAthlete ==
  [][ (ChangeWaits /\ change' # change) => (DecideChange \/ SyncResumesChange) ]_vars

\* FR-018: only a press applies it.
OnlyAPressApplies == [][ (change # "applied" /\ change' = "applied") => DecideChange ]_vars

(* What must happen in the end *)

\* FR-005, FR-017: no reply runs for ever, also with a check inside it.
EveryReplyEnds == []<>(~ReplyRuns(turn))

\* C-003, FR-028: the window catches up, also after a missed change.
WindowCatchesUp == []<>(link \in {"off", "closed", "current"})

=============================================================================
