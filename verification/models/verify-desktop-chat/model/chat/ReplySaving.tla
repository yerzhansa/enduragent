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

  A reply that was cut off before its end is not a finished reply. Its written part
  goes into the history as a try that did not finish, or it is lost when the disk is
  full. It is never kept as a reply, so Retry asks the AI again. The claim keeps how
  the reply ended, and the window reads it after a restart.

  During its reply the Coach can save a note in the memory. The note stays when the
  reply fails. The claim keeps that the note was saved, and a new try of the turn is
  told so. The note is here and not in ChatQueue.tla, which is too large for it.

  After that, a save of the new try is not written at once. It is the old note in other
  words, or a new fact, and the words alone do not tell which. A new fact that the
  app did not write must not be missing when the reply is finished (issue 631).

  When a step of the reply fails and this run saved nothing, the engine tries again by
  itself in the same run. A tool call of the failed step never starts.

  From a saved reply on, the steps are the same as in DesktopChat.tla, so cards
  and questions are not here.

  Without is the set of design rules that are taken out, as in DesktopChat.tla.
*)

CONSTANTS
  Msgs,       \* messages that the athlete can send, in this order
  MaxEvents,  \* how many times the disk can fill, the app can quit, the AI can refuse or a
              \* step can fail
  Without     \* the design rules that are taken out

AllRules == {
  "keep-the-reply", "retry-only-saves", "forget-after-saving", "save-only-this-turn",
  "one-save-at-a-time", "close-saved-turns", "send-in-order", "unsaved-holds-the-queue",
  "save-again-without-a-press", "saving-wakes-the-queue", "part-is-no-reply",
  "new-try-forgets-the-end", "tell-the-saved-note", "claim-keeps-the-note",
  "restart-keeps-the-note", "failed-step-starts-nothing", "settle-the-held-save",
  "tell-new-from-old", "hold-every-save" }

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
  ended,     \* how the last try ended, as the claim keeps it: none, cut, or stopped
             \* (by the athlete, or by a failure without text)
  truth,     \* how the last try really ended: none, cut, stopped, or quit
  noted,     \* a note that the claimed turn saved: if the claim still has it, how many
             \* times the memory got it, and what the app does with a save of this try:
             \* writes (it writes it), asks (it holds the next one), or it holds one,
             \* which is the old note or a new fact
  events

vars == <<up, full, msg, reply, again, kept, saving, saves, finished, ended, truth, noted, events>>
ending == <<ended, truth, noted>>

NoNote == [claim |-> FALSE, times |-> 0, save |-> "writes"]
Holds == noted.save \in {"old", "new"}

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
  /\ ended = "none"
  /\ truth = "none"
  /\ noted = NoNote
  /\ events = 0

(* ---- the athlete ---- *)

Send(m) ==
  /\ up
  /\ msg[m] = "new"
  /\ \A k \in Msgs : k < m => msg[k] # "new"
  /\ msg' = [msg EXCEPT ![m] = "waiting"]
  /\ UNCHANGED <<up, full, reply, again, kept, saving, saves, finished, ending, events>>

BeginSave(saver, turn) ==
  /\ turn # {}
  /\ saving[saver] = {}
  /\ saving' = [saving EXCEPT ![saver] = turn]

(* The same turn tries again: the claim keeps its note. *)
NextTry ==
  /\ truth' = "none"
  /\ ended' = IF On("new-try-forgets-the-end") THEN "none" ELSE ended
  /\ noted' = [noted EXCEPT
       !.claim = @ /\ On("claim-keeps-the-note"),
       !.save = "writes"]

(* Retry on a kept reply is one more try to save. On an ordinary stopped reply it
   lets the turn go again. *)
Retry ==
  /\ Stopped
  /\ Settled
  /\ NoSaveRuns
  /\ IF IsKept /\ On("retry-only-saves")
       THEN BeginSave("retry", kept) /\ UNCHANGED <<again, ending>>
       ELSE again' = TRUE /\ NextTry /\ UNCHANGED saving
  /\ UNCHANGED <<up, full, msg, reply, kept, saves, finished, events>>

NewClaim == ended' = "none" /\ truth' = "none" /\ noted' = NoNote

(* The dropped reply can stay in memory: it belongs to a turn that is over. *)
Discard ==
  /\ Stopped
  /\ Settled
  /\ NoSaveRuns
  /\ msg' = [m \in Msgs |-> IF m \in Claim THEN "dropped" ELSE msg[m]]
  /\ NewClaim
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
  /\ NewClaim
  /\ UNCHANGED <<up, full, again, kept, saving, saves, finished, events>>

StartAgain ==
  /\ up
  /\ again
  /\ again' = FALSE
  /\ reply' = "thinking"
  /\ noted' = [noted EXCEPT !.save = IF noted.claim THEN "asks" ELSE "writes"]
  /\ UNCHANGED <<up, full, msg, kept, saving, saves, finished, ended, truth, events>>

Finish ==
  /\ reply = "thinking"
  /\ On("settle-the-held-save") => ~Holds
  /\ reply' = "made"
  /\ finished' = finished \cup Claim
  /\ UNCHANGED <<up, full, msg, again, kept, saving, saves, ending, events>>

(* The note goes into the memory at once, and not at the end of the reply. When an
   earlier try of this turn saved a note, the Coach is told so and nothing is saved. *)
SaveNote ==
  /\ reply = "thinking"
  /\ ~full
  /\ noted.times < 2
  /\ On("tell-the-saved-note") => ~noted.claim
  /\ noted' = [noted EXCEPT !.claim = TRUE, !.times = @ + 1]
  /\ UNCHANGED <<up, full, msg, reply, again, kept, saving, saves, finished, ended, truth, events>>

(* An earlier try saved a note, so a save of this try is not written at once. The
   app knows that it holds a save, but not what it is. An event in the same words for
   another day is a new fact too. *)
HoldSave ==
  /\ reply = "thinking"
  /\ noted.save = "asks"
  /\ \E what \in {"old", "new"} : noted' = [noted EXCEPT !.save = what]
  /\ UNCHANGED <<up, full, msg, reply, again, kept, saving, saves, finished, ended, truth, events>>

(* Before the reply is finished, a new fact is written and the old note is not. How the
   app finds out which it is, is not in the model. *)
SettleSave ==
  /\ reply = "thinking"
  /\ Holds
  /\ ~full
  /\ noted.times < 2
  /\ noted' = [noted EXCEPT
       !.save = "asks",
       !.times = IF noted.save = "old" /\ ~On("tell-new-from-old") THEN @ + 1 ELSE @]
  /\ UNCHANGED <<up, full, msg, reply, again, kept, saving, saves, finished, ended, truth, events>>

(* The Coach can save two notes in one step. When the app holds only the first of them, it
   writes the second at once, and that can be the old note. *)
SaveBesideHeld ==
  /\ reply = "thinking"
  /\ Holds
  /\ ~On("hold-every-save")
  /\ ~full
  /\ noted.times < 2
  /\ noted' = [noted EXCEPT !.times = @ + 1]
  /\ UNCHANGED <<up, full, msg, reply, again, kept, saving, saves, finished, ended, truth, events>>

(* The AI refuses the key, the credit or the model before it does anything. The turn
   goes again by itself, and a note of an earlier try stays in the claim. After a note
   in the same try, a refusal is a failure: StopOrFail. *)
Refuse ==
  /\ reply = "thinking"
  /\ events < MaxEvents
  /\ reply' = "none"
  /\ again' = TRUE
  /\ NextTry
  /\ events' = events + 1
  /\ UNCHANGED <<up, full, msg, kept, saving, saves, finished>>

(* A step of the reply fails, for example because the service is down. The engine tries
   again in the same run, so that try is not told of a note. The failed step can hold a
   call that saves a note. That call must never start: the new try saves the note again.
   With a note in the claim, the new try only starts again without the held save, which is
   the same as a failure and a Retry, so it is left out. *)
StepFails ==
  /\ reply = "thinking"
  /\ ~noted.claim
  /\ events < MaxEvents
  /\ noted' \in IF On("failed-step-starts-nothing") \/ full \/ noted.times = 2
                 THEN {noted}
                 ELSE {noted, [noted EXCEPT !.times = @ + 1]}
  /\ events' = events + 1
  /\ UNCHANGED <<up, full, msg, reply, again, kept, saving, saves, finished, ended, truth>>

(* When the disk is full, the claim perhaps cannot keep how the reply ended, and the
   written part of a cut reply is lost. *)
EndsEarly(how) ==
  /\ reply = "thinking"
  /\ reply' = "none"
  /\ truth' = how
  /\ ended' \in IF full THEN {ended, how} ELSE {how}
  /\ kept' = IF how = "cut" /\ full /\ ~On("part-is-no-reply") THEN Claim ELSE kept
  /\ noted' = [noted EXCEPT !.save = "writes"]
  /\ UNCHANGED <<up, full, msg, again, saving, saves, finished, events>>

StopOrFail == EndsEarly("stopped")
CutOff == EndsEarly("cut")

Save(turn) == saves' = [m \in Msgs |-> IF m \in turn THEN saves[m] + 1 ELSE saves[m]]

FirstSave ==
  /\ reply = "made"
  /\ reply' = "none"
  /\ IF full
       THEN /\ kept' = IF On("keep-the-reply") THEN Claim ELSE kept
            /\ UNCHANGED saves
       ELSE Save(Claim) /\ UNCHANGED kept
  /\ UNCHANGED <<up, full, msg, again, saving, finished, ending, events>>

(* At least every 15 seconds, and at every wake-up. *)
TickSaves ==
  /\ up
  /\ reply = "none"
  /\ On("save-again-without-a-press")
  /\ NoSaveRuns
  /\ IsKept \/ ~On("save-only-this-turn")
  /\ BeginSave("tick", kept)
  /\ UNCHANGED <<up, full, msg, reply, again, kept, saves, finished, ending, events>>

EndSave(saver) ==
  /\ saving[saver] # {}
  /\ saving' = [saving EXCEPT ![saver] = {}]
  /\ IF full
       THEN UNCHANGED <<kept, saves>>
       ELSE /\ Save(saving[saver])
            /\ kept' = IF On("forget-after-saving") THEN {} ELSE kept
  /\ UNCHANGED <<up, full, msg, reply, again, finished, ending, events>>

CloseTurn ==
  /\ Stopped
  /\ InHistory(Claim)
  /\ msg' = [m \in Msgs |-> IF m \in Claim THEN "saved" ELSE msg[m]]
  /\ NewClaim
  /\ UNCHANGED <<up, full, reply, again, kept, saving, saves, finished, events>>

(* ---- outside events ---- *)

Fill ==
  /\ ~full
  /\ events < MaxEvents
  /\ full' = TRUE
  /\ events' = events + 1
  /\ UNCHANGED <<up, msg, reply, again, kept, saving, saves, finished, ending>>

Free ==
  /\ full
  /\ full' = FALSE
  /\ UNCHANGED <<up, msg, reply, again, kept, saving, saves, finished, ending, events>>

(* A quit during a save is a quit before it or after it. *)
Quit ==
  /\ up
  /\ events < MaxEvents
  /\ up' = FALSE
  /\ reply' = "none"
  /\ kept' = {}
  /\ saving' = Nobody
  /\ finished' = {}
  /\ noted' = [noted EXCEPT !.claim = @ /\ On("restart-keeps-the-note"), !.save = "writes"]
  /\ truth' = IF truth = "none" /\ Claim # {} /\ ~again THEN "quit" ELSE truth
  /\ events' = events + 1
  /\ UNCHANGED <<full, msg, again, saves, ended>>

Start ==
  /\ ~up
  /\ up' = TRUE
  /\ UNCHANGED <<full, msg, reply, again, kept, saving, saves, finished, ending, events>>

Next ==
  \/ \E m \in Msgs : Send(m)
  \/ Retry \/ Discard
  \/ StartNext \/ StartAgain \/ Finish \/ StopOrFail \/ CutOff
  \/ SaveNote \/ HoldSave \/ SaveBesideHeld \/ SettleSave \/ Refuse \/ StepFails
  \/ FirstSave \/ TickSaves \/ (\E s \in Savers : EndSave(s)) \/ CloseTurn
  \/ Fill \/ Free \/ Quit \/ Start

(* The athlete never has to press a button. The disk has room again some day. *)
Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(StartAgain) /\ WF_vars(SettleSave) /\ WF_vars(Finish) /\ WF_vars(FirstSave)
  /\ WF_vars(TickSaves) /\ (\A s \in Savers : WF_vars(EndSave(s))) /\ WF_vars(CloseTurn)
  /\ WF_vars(Free) /\ WF_vars(Start)
  /\ (On("saving-wakes-the-queue") => WF_vars(StartNext))

(* ---- what must always be true ---- *)

SavedAtMostOnce == \A m \in Msgs : saves[m] <= 1

(* What the window says about a stopped reply after a restart is true. When the app
   closed during the reply, the claim says nothing about its end. *)
EndIsTrue == (Stopped /\ ~IsKept /\ ~InHistory(Claim)) => ended \in {"none", truth}

(* Issue 519: a new try of the same turn does not save the note of an earlier try. This is
   also so for the try that the engine starts by itself. *)
NothingIsSavedTwice == noted.times <= 1

(* Issue 631: a finished reply has no new fact that the app did not write. *)
NewFactIsWritten == reply = "made" => noted.save # "new"

DiscardedIsNeverSaved == \A m \in Msgs : msg[m] = "dropped" => saves[m] = 0

(* Only a quit loses a finished reply. Before that, the AI is never asked again. *)
FinishedIsNotAskedAgain ==
  [][reply' = "thinking" /\ reply # "thinking" => Claim' \cap finished = {}]_vars

(* The written part of a cut reply never comes into the history as the answer. *)
OnlyAFinishedReplyIsSaved ==
  [][\A m \in Msgs : saves'[m] > saves[m] => m \in finished]_vars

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
