---------------------------- MODULE ReplySaving ----------------------------
EXTENDS Integers, FiniteSets, TLC

(*
  A finished reply that cannot be written to the history, for example because
  the disk is full. DesktopChat.tla has no failed save. This small model has only
  that, so that both stay fast enough.

  The coach process keeps the reply in memory and tries to save it again. The
  window shows the turn as stopped, with the reason `not-saved`. Retry then only
  saves. Discard drops the reply. A quit loses it, and after that the turn is an
  ordinary stopped reply: Retry asks the AI again.

  From a saved reply on, the steps are the same as in DesktopChat.tla, so cards
  and questions are not here.

  Without is the set of design rules that are taken out, as in DesktopChat.tla.
*)

CONSTANTS
  Msgs,       \* messages that the athlete can send, in this order
  MaxEvents,  \* how many times the disk can fill or the app can quit in one run
  Without     \* the design rules that are taken out

AllRules == {
  "keep-the-reply", "retry-only-saves", "forget-after-saving", "save-only-this-turn",
  "one-save-at-a-time", "close-saved-turns", "send-in-order", "unsaved-holds-the-queue",
  "save-again-without-a-press", "saving-wakes-the-queue" }

ASSUME Without \subseteq AllRules

On(rule) == rule \notin Without

Savers == {"tick", "retry"}

VARIABLES
  up,        \* the coach process runs
  full,      \* the disk is full
  msg,       \* each message: new waiting claimed saved dropped
  reply,     \* what the AI does for the claimed turn: none thinking made
  again,     \* the athlete pressed Retry, and the turn waits to go again
  kept,      \* the turn whose finished reply is in memory, as its messages, or {}
  saving,    \* for each saver: the turn that it writes at this moment, or {}
  saves,     \* how many replies the history has for each message
  finished,  \* messages whose reply finished after the last start of the app
  events

vars == <<up, full, msg, reply, again, kept, saving, saves, finished, events>>

Claim == {m \in Msgs : msg[m] = "claimed"}
Waiting == {m \in Msgs : msg[m] = "waiting"}
Nobody == [s \in Savers |-> {}]

InHistory(turn) == turn # {} /\ \A m \in turn : saves[m] > 0
Stopped == up /\ Claim # {} /\ reply = "none" /\ ~again
IsKept == Stopped /\ kept = Claim
(* The coach process closes a saved turn before it does anything else with it. *)
Settled == ~InHistory(Claim) \/ ~On("close-saved-turns")
NoSaveRuns == saving = Nobody \/ ~On("one-save-at-a-time")

Init ==
  /\ up = TRUE
  /\ full = FALSE
  /\ msg = [m \in Msgs |-> "new"]
  /\ reply = "none"
  /\ again = FALSE
  /\ kept = {}
  /\ saving = Nobody
  /\ saves = [m \in Msgs |-> 0]
  /\ finished = {}
  /\ events = 0

(* ---- the athlete ---- *)

Send(m) ==
  /\ up
  /\ msg[m] = "new"
  /\ \A k \in Msgs : k < m => msg[k] # "new"
  /\ msg' = [msg EXCEPT ![m] = "waiting"]
  /\ UNCHANGED <<up, full, reply, again, kept, saving, saves, finished, events>>

BeginSave(saver, turn) ==
  /\ turn # {}
  /\ saving[saver] = {}
  /\ saving' = [saving EXCEPT ![saver] = turn]

(* Retry on a kept reply is one more try to save. On an ordinary stopped reply it
   lets the turn go again. *)
Retry ==
  /\ Stopped
  /\ Settled
  /\ NoSaveRuns
  /\ IF IsKept /\ On("retry-only-saves")
       THEN BeginSave("retry", kept) /\ UNCHANGED again
       ELSE again' = TRUE /\ UNCHANGED saving
  /\ UNCHANGED <<up, full, msg, reply, kept, saves, finished, events>>

(* The dropped reply can stay in memory: it belongs to a turn that is over. *)
Discard ==
  /\ Stopped
  /\ Settled
  /\ NoSaveRuns
  /\ msg' = [m \in Msgs |-> IF m \in Claim THEN "dropped" ELSE msg[m]]
  /\ UNCHANGED <<up, full, reply, again, kept, saving, saves, finished, events>>

(* ---- the coach process ---- *)

(* A turn takes the first waiting message, and perhaps more that follow it. *)
NextTurns ==
  IF On("send-in-order")
    THEN {{m \in Waiting : m <= last} : last \in Waiting}
    ELSE {{m} : m \in Waiting}

StartNext ==
  /\ up
  /\ reply = "none"
  /\ \/ Claim = {}
     \/ IsKept /\ ~InHistory(Claim) /\ ~On("unsaved-holds-the-queue")
  /\ \E turn \in NextTurns :
       msg' = [m \in Msgs |-> IF m \in turn THEN "claimed" ELSE msg[m]]
  /\ reply' = "thinking"
  /\ UNCHANGED <<up, full, again, kept, saving, saves, finished, events>>

StartAgain ==
  /\ up
  /\ again
  /\ again' = FALSE
  /\ reply' = "thinking"
  /\ UNCHANGED <<up, full, msg, kept, saving, saves, finished, events>>

Finish ==
  /\ reply = "thinking"
  /\ reply' = "made"
  /\ finished' = finished \cup Claim
  /\ UNCHANGED <<up, full, msg, again, kept, saving, saves, events>>

StopOrFail ==
  /\ reply = "thinking"
  /\ reply' = "none"
  /\ UNCHANGED <<up, full, msg, again, kept, saving, saves, finished, events>>

Save(turn) == saves' = [m \in Msgs |-> IF m \in turn THEN saves[m] + 1 ELSE saves[m]]

FirstSave ==
  /\ reply = "made"
  /\ reply' = "none"
  /\ IF full
       THEN /\ kept' = IF On("keep-the-reply") THEN Claim ELSE kept
            /\ UNCHANGED saves
       ELSE Save(Claim) /\ UNCHANGED kept
  /\ UNCHANGED <<up, full, msg, again, saving, finished, events>>

(* At least every 15 seconds, and at every wake-up. *)
TickSaves ==
  /\ up
  /\ reply = "none"
  /\ On("save-again-without-a-press")
  /\ NoSaveRuns
  /\ IsKept \/ ~On("save-only-this-turn")
  /\ BeginSave("tick", kept)
  /\ UNCHANGED <<up, full, msg, reply, again, kept, saves, finished, events>>

EndSave(saver) ==
  /\ saving[saver] # {}
  /\ saving' = [saving EXCEPT ![saver] = {}]
  /\ IF full
       THEN UNCHANGED <<kept, saves>>
       ELSE /\ Save(saving[saver])
            /\ kept' = IF On("forget-after-saving") THEN {} ELSE kept
  /\ UNCHANGED <<up, full, msg, reply, again, finished, events>>

CloseTurn ==
  /\ Stopped
  /\ InHistory(Claim)
  /\ msg' = [m \in Msgs |-> IF m \in Claim THEN "saved" ELSE msg[m]]
  /\ UNCHANGED <<up, full, reply, again, kept, saving, saves, finished, events>>

(* ---- outside events ---- *)

Fill ==
  /\ ~full
  /\ events < MaxEvents
  /\ full' = TRUE
  /\ events' = events + 1
  /\ UNCHANGED <<up, msg, reply, again, kept, saving, saves, finished>>

Free ==
  /\ full
  /\ full' = FALSE
  /\ UNCHANGED <<up, msg, reply, again, kept, saving, saves, finished, events>>

(* A quit during a save is a quit before it or after it. *)
Quit ==
  /\ up
  /\ events < MaxEvents
  /\ up' = FALSE
  /\ reply' = "none"
  /\ kept' = {}
  /\ saving' = Nobody
  /\ finished' = {}
  /\ events' = events + 1
  /\ UNCHANGED <<full, msg, again, saves>>

Start ==
  /\ ~up
  /\ up' = TRUE
  /\ UNCHANGED <<full, msg, reply, again, kept, saving, saves, finished, events>>

Next ==
  \/ \E m \in Msgs : Send(m)
  \/ Retry \/ Discard
  \/ StartNext \/ StartAgain \/ Finish \/ StopOrFail
  \/ FirstSave \/ TickSaves \/ (\E s \in Savers : EndSave(s)) \/ CloseTurn
  \/ Fill \/ Free \/ Quit \/ Start

(* The athlete never has to press a button. The disk has room again some day. *)
Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(StartAgain) /\ WF_vars(Finish) /\ WF_vars(FirstSave)
  /\ WF_vars(TickSaves) /\ (\A s \in Savers : WF_vars(EndSave(s))) /\ WF_vars(CloseTurn)
  /\ WF_vars(Free) /\ WF_vars(Start)
  /\ (On("saving-wakes-the-queue") => WF_vars(StartNext))

(* ---- what must always be true ---- *)

SavedAtMostOnce == \A m \in Msgs : saves[m] <= 1

DiscardedIsNeverSaved == \A m \in Msgs : msg[m] = "dropped" => saves[m] = 0

(* Only a quit loses a finished reply. Before that, the AI is never asked again. *)
FinishedIsNotAskedAgain ==
  [][reply' = "thinking" /\ reply # "thinking" => Claim' \cap finished = {}]_vars

LaterMessagesWait ==
  [][\A m \in Msgs : msg[m] = "waiting" /\ msg'[m] = "claimed" =>
       \A k \in Msgs : k < m =>
         \/ msg[k] \in {"saved", "dropped"}
         \/ msg[k] = "waiting" /\ msg'[k] = "claimed"]_vars

(* ---- what must happen in the end ---- *)

KeptReplyEnds == IsKept ~> ~IsKept

IsNext(m) == msg[m] = "waiting" /\ \A k \in Waiting : m <= k
LostByAQuit == Stopped /\ ~IsKept /\ ~InHistory(Claim)

NextMessageGoes ==
  \A m \in Msgs : (IsKept /\ IsNext(m)) ~> (msg[m] # "waiting" \/ LostByAQuit)

=============================================================================
