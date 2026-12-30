----------------------------- MODULE ChatQueue -----------------------------
EXTENDS ChatParts

(*
  Messages, the one sender, replies and Coach Questions. ChatParts.tla says what
  the other models have.

  A workout card and a Plan Change are here only as a count in `made`: the sender
  reads nothing else of them. So no card outside this model can stop a message.
*)

CONSTANTS
  Msgs,       \* messages that the athlete can send, in this order
  MaxAsk      \* how many questions the Coach can ask

Rules == {
  "accept-once", "removed-stays-removed", "window-keeps-the-remove", "remove-takes-one",
  "remove-keeps-the-turn", "keep-what-waits",
  "answer-names-the-question", "answer-names-which-question",
  "one-reply-at-a-time", "go-in-order", "retried-turn-goes-first", "close-stored-turns",
  "quit-means-stopped", "stopped-holds-the-queue", "stopped-waits-for-retry",
  "check-the-ai-again", "read-the-limit-again", "coach-process-sends", "cards-never-block",
  "only-the-answer-closes", "first-answer-counts", "waiting-option-can-go", "one-card-per-turn",
  "delete-waits-for-messages", "delete-waits-for-options",
  "tell-the-saved-note", "claim-keeps-the-note",
  "tell-every-change", "count-the-changes" }

ASSUME Without \subseteq Rules

Asks == 1..MaxAsk

VARIABLES
  msg,       \* each message: new outbox waiting again running stopped replied gone erased
  about,     \* in the outbox: the question that was on the screen when the athlete sent the
             \* message. After that: the question that it answers. Or 0.
  pending,   \* what the window still has to tell the coach process about a message:
             \* no, resend (the answer was lost), remove
  answered,  \* how many stored replies each message has
  reply,     \* the one reply slot: none talk saved stored posted
  made,      \* the cards that this turn already made; Retry keeps it
  noted,     \* a note that this turn saved in the memory: if the claim still has it,
             \* and how many times the memory got it
  ai,        \* none ok bad (the provider refuses the key, credit or model)
  hold,      \* why the sender waits: refused (the last try), limit (the daily limit),
             \* lifted (the limit is over, and nobody looked)
  question   \* each question: none open message skip cleared, or the state of its option:
             \* waiting again running stopped replied gone erased

talk   == <<msg, about, pending, answered>>
access == <<ai, hold>>
cards  == <<made, noted>>
vars   == <<window, events, talk, reply, cards, access, question>>

Waits   == {"waiting", "again"}
NotDone == Waits \cup {"running", "stopped"}
OfOption == NotDone \cup {"replied", "gone", "erased"}
Cards   == {"question", "plan", "workout"}
Nothing == [card \in Cards |-> 0]
NoNote  == [claim |-> FALSE, times |-> 0]
NewTurn == made' = Nothing /\ noted' = NoNote

TypeOK ==
  /\ WindowTypeOK /\ shown \in 0..MaxAsk
  /\ msg \in [Msgs -> {"new", "outbox", "replied", "gone", "erased"} \cup NotDone]
  /\ about \in [Msgs -> 0..MaxAsk]
  /\ pending \in [Msgs -> {"no", "resend", "remove"}]
  /\ answered \in [Msgs -> 0..2]
  /\ reply \in TurnStates \ {"paused"}
  /\ made \in [Cards -> 0..2]
  /\ noted \in [claim : BOOLEAN, times : 0..2]
  /\ ai \in {"none", "ok", "bad"} /\ hold \subseteq {"refused", "limit", "lifted"}
  /\ question \in [Asks -> {"none", "open", "message", "skip", "cleared"} \cup OfOption]

-----------------------------------------------------------------------------
(* What the rules read *)

AiReady == ai # "none" /\ hold = {}
AiWorks == ai = "ok" /\ "limit" \notin hold
Some(states) == \/ \E m \in Msgs : msg[m] \in states
                \/ \E q \in Asks : question[q] \in states
Stopped == Some({"stopped"})
Again   == \E m \in Msgs : msg[m] = "again"
OptionWaits == \E q \in Asks : question[q] \in Waits

Asked == {q \in Asks : question[q] # "none"}
Last  == IF Asked = {} THEN 0 ELSE CHOOSE q \in Asked : \A other \in Asked : other <= q
Answers(m) == IF msg[m] \in {"new", "outbox"} THEN 0 ELSE about[m]
AnswerWaits  == Last # 0 /\ \E m \in Msgs : Answers(m) = Last /\ msg[m] = "waiting"
LastIsOpen   == Last # 0 /\ question[Last] = "open"
QuestionOpen == LastIsOpen /\ ~AnswerWaits    \* the options can be pressed

\* What a button of the window sends back.
Truth == IF QuestionOpen THEN Last ELSE 0

\* What the other models see of this one.
Turn == IF reply # "none" THEN reply ELSE IF Some({"stopped", "again"}) THEN "paused" ELSE "none"

\* Everything from the coach process that the window draws. A message that the
\* coach process does not have yet comes from the window itself.
Visible == << [m \in Msgs |-> IF msg[m] \in {"new", "outbox"} THEN "none" ELSE msg[m]],
              answered, reply, question, ai = "none", hold >>

-----------------------------------------------------------------------------
(* The data that the old version can leave behind *)

Init ==
  /\ link = "off" /\ shown = 0 /\ events = 0
  /\ \E first \in {"new", "waiting", "running", "stopped"} :
       msg = [m \in Msgs |-> IF m = 1 THEN first ELSE "new"]
  /\ about = [m \in Msgs |-> 0] /\ pending = [m \in Msgs |-> "no"]
  /\ answered = [m \in Msgs |-> 0]
  /\ reply = (IF msg[1] = "running" THEN "talk" ELSE "none")
  /\ made = Nothing /\ noted = NoNote
  /\ ai \in {"none", "ok", "bad"} /\ hold = {}
  /\ \E first \in {"none", "open"} \cup (IF msg[1] = "new" THEN {"waiting"} ELSE {}) :
       question = [q \in Asks |-> IF q = 1 THEN first ELSE "none"]

-----------------------------------------------------------------------------
(* The athlete writes *)

\* Also while the window is still connecting: the message waits in the window.
Send(m) ==
  /\ Up
  /\ msg[m] = "new"
  /\ \A earlier \in Msgs : earlier < m => msg[earlier] # "new"
  /\ msg' = [msg EXCEPT ![m] = "outbox"]
  /\ about' = [about EXCEPT ![m] = shown]
  /\ UNCHANGED <<window, events, pending, answered, reply, cards, access, question>>

\* The coach process saves the message. The answer to the window can get lost.
\* A send that is on its way can arrive after the athlete pressed Remove, and
\* also after the Remove itself: the coach process remembers removed ids.
Accept(m) ==
  /\ Open
  /\ \/ msg[m] = "outbox"
     \/ msg[m] = "gone" /\ ~On("removed-stays-removed")
  /\ \A earlier \in Msgs : earlier < m => msg[earlier] # "outbox"
  /\ msg' = [msg EXCEPT ![m] = "waiting"]
  /\ LET isAnswer == /\ QuestionOpen
                     /\ On("answer-names-the-question") => about[m] # 0
                     /\ On("answer-names-which-question") => about[m] \in {0, Last}
     IN about' = [about EXCEPT ![m] = IF isAnswer THEN Last ELSE 0]
  /\ \/ UNCHANGED <<pending, events>>
     \/ pending[m] # "remove" /\ Event /\ pending' = [pending EXCEPT ![m] = "resend"]
  /\ Tell
  /\ UNCHANGED <<answered, reply, cards, access, question>>

\* The window sends it again with the same id.
SendAgain(m) ==
  /\ Open /\ pending[m] = "resend" /\ pending' = [pending EXCEPT ![m] = "no"]
  /\ msg' = (IF msg[m] = "replied" /\ ~On("accept-once")
             THEN [msg EXCEPT ![m] = "waiting"] ELSE msg)
  /\ Tell
  /\ UNCHANGED <<events, about, answered, reply, cards, access, question>>

\* Takes one message out of the queue. An answer that is removed opens the question
\* again, because the question closes only when the answer goes. A refused turn
\* keeps its other messages and its turn id, until the last one leaves.
TakeOut(m) ==
  IF msg[m] = "again"
  THEN /\ msg' = [x \in Msgs |-> IF x = m \/ (msg[x] = "again" /\ ~On("remove-takes-one"))
                                 THEN "gone" ELSE msg[x]]
       /\ IF (\E x \in Msgs : msg'[x] = "again") /\ On("remove-keeps-the-turn")
            THEN UNCHANGED cards ELSE NewTurn
       /\ UNCHANGED about
  ELSE IF msg[m] \in {"outbox", "waiting"}
  THEN /\ msg' = [msg EXCEPT ![m] = "gone"]
       /\ about' = [about EXCEPT ![m] = 0]
       /\ UNCHANGED cards
  ELSE UNCHANGED <<msg, about, cards>>

\* Remove works until the message goes. For a message that the window still
\* holds, the window keeps the Remove until the coach process confirms it.
Remove(m) ==
  \/ /\ Open /\ msg[m] \in Waits /\ pending[m] = "no"
     /\ TakeOut(m) /\ Tell
     /\ UNCHANGED <<events, pending, answered, reply, access, question>>
  \/ /\ Up /\ (msg[m] = "outbox" \/ pending[m] = "resend") /\ pending[m] # "remove"
     /\ pending' = [pending EXCEPT ![m] = "remove"]
     /\ UNCHANGED <<window, events, msg, about, answered, reply, cards, access, question>>

\* The coach process gets the Remove. When the reply already started, it says so,
\* and the window shows the message again.
RemoveLands(m) ==
  /\ Open /\ pending[m] = "remove" /\ On("window-keeps-the-remove")
  /\ pending' = [pending EXCEPT ![m] = "no"]
  /\ TakeOut(m) /\ Tell
  /\ UNCHANGED <<events, answered, reply, access, question>>

-----------------------------------------------------------------------------
(* The one sender, in the coach process *)

SenderMay ==
  /\ Up /\ AiReady
  /\ On("stopped-holds-the-queue") => ~Stopped
  /\ On("cards-never-block") \/ ~LastIsOpen
  /\ On("one-reply-at-a-time") => reply = "none"
  /\ On("coach-process-sends") \/ link = "current"

\* A batch is the oldest waiting messages. A refused or retried turn keeps its
\* messages and its turn id, so it goes first and alone.
Batches ==
  LET again == {m \in Msgs : msg[m] = "again"}
      ready == {m \in Msgs : msg[m] = "waiting"}
      oldest(set) == \A m \in ready \ set : \A n \in set : n < m
  IN IF again # {} THEN {again}
     ELSE {set \in SUBSET ready : set # {} /\ (On("go-in-order") => oldest(set))}

StartQueue ==
  /\ SenderMay /\ (Again \/ ~OptionWaits)
  /\ \E batch \in Batches :
       /\ msg' = [m \in Msgs |-> IF m \in batch THEN "running" ELSE msg[m]]
       /\ IF \E m \in batch : msg[m] = "again" THEN UNCHANGED cards ELSE NewTurn
       /\ question' = (IF LastIsOpen
                            /\ (\E m \in batch : about[m] = Last \/ ~On("only-the-answer-closes"))
                       THEN [question EXCEPT ![Last] = "message"] ELSE question)
  /\ reply' = "talk"
  /\ Tell
  /\ UNCHANGED <<events, about, pending, answered, access>>

\* The answer to an option is a queue item too, so it uses the same slot. It goes
\* before waiting messages, because it continues the reply that asked. A turn that
\* goes again is first, because the queue knows only one turn and its cards.
StartOption ==
  /\ SenderMay /\ ~Again
  /\ \E q \in Asks :
       /\ question[q] \in Waits
       /\ On("retried-turn-goes-first") =>
            (question[q] = "again" \/ \A other \in Asks : question[other] # "again")
       /\ IF question[q] = "again" THEN UNCHANGED cards ELSE NewTurn
       /\ question' = [question EXCEPT ![q] = "running"]
  /\ reply' = "talk"
  /\ Tell
  /\ UNCHANGED <<events, talk, access>>

\* Every message and option in one state gets another one.
Become(from, to) ==
  /\ msg' = [m \in Msgs |-> IF msg[m] = from THEN to ELSE msg[m]]
  /\ question' = [q \in Asks |-> IF question[q] = from THEN to ELSE question[q]]

\* The same turn tries again. The claim keeps the note that an earlier try saved.
NextTry ==
  /\ noted' = IF On("claim-keeps-the-note") THEN noted ELSE [noted EXCEPT !.claim = FALSE]
  /\ UNCHANGED made

\* The provider refuses the key, credit or model before any answer: the turn
\* waits and goes by itself.
Refused ==
  /\ Up /\ reply = "talk" /\ ai = "bad"
  /\ Become("running", "again")
  /\ hold' = hold \cup {"refused"} /\ reply' = "none"
  /\ TellByRule /\ NextTry
  /\ UNCHANGED <<events, about, pending, answered, ai>>

\* Adding credit changes nothing in the app, so the app cannot see it. The coach
\* process tries again by itself after some time, at its start, and when the
\* athlete comes back to the window.
CheckAiAgain ==
  /\ Up /\ "refused" \in hold /\ Some(Waits) /\ On("check-the-ai-again")
  /\ hold' = hold \ {"refused"}
  /\ Tell
  /\ UNCHANGED <<events, talk, reply, cards, ai, question>>

Answering == Up /\ reply = "talk" /\ ai = "ok"
May(card) == On("one-card-per-turn") => made[card] = 0
Made(card) == made' = [made EXCEPT ![card] = IF @ < 2 THEN @ + 1 ELSE @]

\* One question at a time: the Coach cannot ask while a question is open or its
\* option waits. The reply to an option can ask the next one.
CoachAsks ==
  /\ Answering /\ May("question")
  /\ Last < MaxAsk /\ ~LastIsOpen /\ ~OptionWaits
  /\ question' = [question EXCEPT ![Last + 1] = "open"] /\ Made("question") /\ UNCHANGED noted
  /\ Tell
  /\ UNCHANGED <<events, talk, reply, access>>

\* The Coach saves a note in the memory at once, and not at the end of the reply. When
\* an earlier try of this turn saved a note, the Coach is told so and nothing is saved.
CoachSavesNote ==
  /\ Answering /\ noted.times < 2
  /\ On("tell-the-saved-note") => ~noted.claim
  /\ noted' = [claim |-> TRUE, times |-> noted.times + 1]
  /\ UNCHANGED <<window, events, talk, reply, made, access, question>>

\* The check inside the reply ends with a card. ChatFeed.tla has the check.
CoachChangesPlan ==
  /\ Answering /\ May("plan") /\ Made("plan") /\ UNCHANGED noted
  /\ Tell
  /\ UNCHANGED <<events, talk, reply, access, question>>

\* The reply ends in four saved steps: the set, the turn, the card entry, the claim.
\* ChatWorkout.tla has the set and the entry.
SaveCards ==
  /\ Answering
  /\ reply' = "saved"
  /\ UNCHANGED made \/ (May("workout") /\ Made("workout"))
  /\ UNCHANGED noted
  /\ Tell
  /\ UNCHANGED <<events, talk, access, question>>

StoreTurn ==
  /\ Up /\ reply = "saved" /\ reply' = "stored"
  /\ answered' = [m \in Msgs |-> IF msg[m] = "running" /\ answered[m] < 2
                                  THEN answered[m] + 1 ELSE answered[m]]
  /\ Tell
  /\ UNCHANGED <<events, msg, about, pending, cards, access, question>>

PostCard ==
  /\ Up /\ reply = "stored" /\ reply' = "posted"
  /\ Tell
  /\ UNCHANGED <<events, talk, cards, access, question>>

CloseTurn ==
  /\ Up /\ reply = "posted" /\ reply' = "none"
  /\ Become("running", "replied") /\ NewTurn
  /\ Tell
  /\ UNCHANGED <<events, about, pending, answered, access>>

\* Stop, or any failure that is not a refusal. A Stop that fails changes nothing.
StopOrFail ==
  /\ Up /\ reply = "talk" /\ reply' = "none"
  /\ Become("running", "stopped")
  /\ Tell
  /\ UNCHANGED <<events, about, pending, answered, cards, access>>

Retry ==
  /\ Open /\ Stopped /\ ai # "none" /\ reply = "none"
  /\ Become("stopped", "again") /\ NextTry
  /\ Tell
  /\ UNCHANGED <<events, about, pending, answered, reply, access>>

RetryByItself ==
  /\ ~On("stopped-waits-for-retry")
  /\ Up /\ Stopped /\ AiReady /\ reply = "none"
  /\ Become("stopped", "again")
  /\ Tell
  /\ UNCHANGED <<events, about, pending, answered, reply, cards, access>>

Discard ==
  /\ Open /\ Stopped
  /\ Become("stopped", "gone") /\ NewTurn
  /\ Tell
  /\ UNCHANGED <<events, about, pending, answered, reply, access>>

-----------------------------------------------------------------------------
(* Coach Question. The window may be behind, so the coach process checks again. *)

PressOption ==
  /\ Open /\ shown # 0 /\ ai # "none"
  /\ IF On("first-answer-counts") THEN QuestionOpen /\ shown = Last
                                  ELSE question[shown] \in {"open", "message", "skip", "cleared"}
  /\ question' = [question EXCEPT ![shown] = "waiting"]
  /\ Tell
  /\ UNCHANGED <<events, talk, reply, cards, access>>

\* Skip also takes back an option whose reply has not gone yet. Without it, an
\* option that waits for an AI could never be removed.
PressSkip ==
  /\ Open
  /\ \/ /\ shown # 0 /\ shown = Last /\ QuestionOpen
        /\ question' = [question EXCEPT ![Last] = "skip"] /\ UNCHANGED cards
     \/ \E q \in Asks :
          /\ On("waiting-option-can-go") /\ question[q] \in Waits
          /\ question' = [question EXCEPT ![q] = "gone"]
          /\ IF question[q] = "again" THEN NewTurn ELSE UNCHANGED cards
  /\ Tell
  /\ UNCHANGED <<events, talk, reply, access>>

-----------------------------------------------------------------------------
(* Delete history, for the messages and the questions. The model deletes the
   range that has everything in it. ChatFeed.tla has the whole step. *)

MessagesWait == \E m \in Msgs : msg[m] \in NotDone
OptionsWait  == \E q \in Asks : question[q] \in NotDone

DeleteHistory ==
  /\ Open /\ Event /\ reply = "none"
  /\ On("delete-waits-for-messages") => ~MessagesWait
  /\ On("delete-waits-for-options") => ~OptionsWait
  /\ msg' = [m \in Msgs |-> IF msg[m] \in NotDone THEN "erased" ELSE msg[m]]
  /\ question' = [q \in Asks |-> IF question[q] \in NotDone THEN "erased"
                                 ELSE IF question[q] = "none" THEN "none" ELSE "cleared"]
  /\ about' = [m \in Msgs |-> IF msg[m] = "outbox" THEN about[m] ELSE 0]
  /\ Tell
  /\ UNCHANGED <<pending, answered, reply, cards, access>>

-----------------------------------------------------------------------------
(* Outside events. What only repairs something does not count as an event. *)

\* A new key, sign-in or model. It waits for the running reply, so a reply never
\* changes its AI. The app sees it, so it tries again at once.
AiChanges ==
  /\ Up /\ Event /\ reply = "none"
  /\ ai' \in {"none", "ok", "bad"} \ {ai}
  /\ hold' = hold \ {"refused"}
  /\ Tell
  /\ UNCHANGED <<talk, reply, cards, question>>

\* The credit runs out, or the provider takes the key or the model away. Nothing
\* in the app changes.
ProviderStops ==
  /\ Up /\ Event /\ reply = "none" /\ ai = "ok" /\ ai' = "bad"
  /\ UNCHANGED <<window, talk, reply, cards, hold, question>>

\* The athlete adds credit on the provider's site. Nothing in the app changes.
ProviderWorksAgain ==
  /\ Up /\ ai = "bad" /\ ai' = "ok"
  /\ UNCHANGED <<window, events, talk, reply, cards, hold, question>>

LimitReached ==
  /\ Up /\ Event /\ hold \cap {"limit", "lifted"} = {}
  /\ hold' = hold \cup {"limit"}
  /\ Tell
  /\ UNCHANGED <<talk, reply, cards, ai, question>>

\* The next day comes, or the athlete raises the limit or turns the stop off.
LimitLifts ==
  /\ Up /\ "limit" \in hold
  /\ hold' = (hold \ {"limit"}) \cup (IF On("read-the-limit-again") THEN {} ELSE {"lifted"})
  /\ Tell
  /\ UNCHANGED <<events, talk, reply, cards, ai, question>>

Quit == QuitApp /\ UNCHANGED <<talk, reply, cards, access, question>>

\* What the coach process repairs before it answers the window.
Start ==
  /\ StartApp
  /\ LET stored == reply \in {"stored", "posted"}
         after  == IF stored /\ On("close-stored-turns") THEN "replied"
                   ELSE IF On("quit-means-stopped") THEN "stopped" ELSE "again"
     IN /\ msg' = [m \in Msgs |-> IF msg[m] = "running" THEN after
                                  ELSE IF msg[m] = "waiting" /\ ~On("keep-what-waits") THEN "gone"
                                  ELSE msg[m]]
        /\ question' = [q \in Asks |-> IF question[q] = "running" THEN after
                                       ELSE IF question[q] = "waiting" /\ events = 0 THEN "stopped"
                                       ELSE question[q]]
        /\ IF after = "replied" THEN NewTurn ELSE UNCHANGED cards
  /\ reply' = "none"
  /\ hold' = (IF On("check-the-ai-again") THEN hold \ {"refused"} ELSE hold)
  /\ UNCHANGED <<about, pending, answered, ai>>

-----------------------------------------------------------------------------

Window == WindowMoves(Truth) /\ UNCHANGED <<talk, reply, cards, access, question>>
Reads  == WindowReads(Truth) /\ UNCHANGED <<talk, reply, cards, access, question>>

SenderStarts == StartQueue \/ StartOption
ReplyEnds    == SaveCards \/ StoreTurn \/ PostCard \/ CloseTurn \/ Refused

Next ==
  \/ \E m \in Msgs : Send(m) \/ Accept(m) \/ SendAgain(m) \/ Remove(m) \/ RemoveLands(m)
  \/ SenderStarts \/ ReplyEnds \/ CheckAiAgain
  \/ CoachAsks \/ CoachChangesPlan \/ CoachSavesNote
  \/ StopOrFail \/ Retry \/ RetryByItself \/ Discard
  \/ PressOption \/ PressSkip
  \/ DeleteHistory
  \/ AiChanges \/ ProviderStops \/ ProviderWorksAgain \/ LimitReached \/ LimitLifts
  \/ Quit \/ Start \/ Window

\* Fair: what the app does by itself. Not fair: what the athlete, the provider
\* and the outside world do. That a reply ends also when it has a check is proven
\* in ChatFeed.tla.
Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(SenderStarts) /\ WF_vars(ReplyEnds) /\ WF_vars(CheckAiAgain)
  /\ WF_vars(Reads) /\ WF_vars(Start)
  /\ WF_vars(\E m \in Msgs : Accept(m)) /\ WF_vars(\E m \in Msgs : SendAgain(m))
  /\ WF_vars(\E m \in Msgs : RemoveLands(m))

-----------------------------------------------------------------------------
(* What must always be true. The comment names the spec rules. *)

\* C-002, FR-004: one reply at a time.
OneReplyAtATime ==
  /\ (reply # "none") = Some({"running"})
  /\ ~((\E m \in Msgs : msg[m] = "running") /\ (\E q \in Asks : question[q] = "running"))
  /\ Cardinality({q \in Asks : question[q] = "running"}) <= 1

\* FR-004, SC-001: each message gets at most one stored reply.
RepliedAtMostOnce == \A m \in Msgs : answered[m] <= 1

\* FR-004: in order.
InOrder == \A a, b \in Msgs :
  (a < b /\ msg[b] \in {"running", "stopped", "again", "replied"}) => msg[a] \notin {"outbox", "waiting"}

\* FR-022, US 4: only the message that was sent as the answer closes the question.
OnlyTheAnswerCloses ==
  \A q \in Asks : question[q] = "message" => \E m \in Msgs : Answers(m) = q

\* FR-021, FR-022, "two actions at the same moment": one answer, so one reply.
OneAnswer == \A q \in Asks :
  Cardinality({m \in Msgs : Answers(m) = q}) + (IF question[q] \in OfOption THEN 1 ELSE 0) <= 1

\* "Retry does not make a second one".
OneCardPerTurn == \A card \in Cards : made[card] <= 1

\* Issue 519: a new try of the same turn does not save the note of an earlier try again.
NothingIsSavedTwice == noted.times <= 1

\* FR-037: nothing unanswered is erased.
NothingErasedUnanswered == ~Some({"erased"})

\* FR-006, FR-037: while no reply runs, the athlete can clear everything that
\* stops Delete history, or it is on its way out.
DeleteIsNeverStuck ==
  (Open /\ reply = "none" /\ (MessagesWait \/ OptionsWait)) =>
    \/ Stopped \/ \E m \in Msgs : pending[m] = "remove"
    \/ ENABLED PressSkip \/ \E m \in Msgs : ENABLED Remove(m)

\* C-003, C-004: a window that thinks it is current has the question that its
\* buttons send back.
WindowShowsTheTruth == link = "current" => shown = Truth

(* What must be true of every step *)

\* "A message that was already waiting when the question appeared" is not the
\* answer, and neither is a message that saw an older question.
AnswerHadSeenTheQuestion ==
  [][ \A m \in Msgs : (Answers(m)' # 0 /\ Answers(m)' # Answers(m)) => about[m] = about'[m] ]_vars

Restarts(from, to) ==
  \/ \E m \in Msgs : msg[m] = from /\ msg'[m] \in to
  \/ \E q \in Asks : question[q] = from /\ question'[q] \in to

\* "App quit during a reply": it does not start again by itself.
QuitNeverRestarts == [][ (~Up /\ Up') => ~Restarts("running", {"running"} \cup Waits) ]_vars

\* FR-004, FR-006: after a stop or a failure, no reply starts until Retry or Discard.
StoppedHoldsTheQueue == [][ (reply = "none" /\ reply' # "none") => ~Stopped ]_vars
OnlyRetryRestarts    == [][ Restarts("stopped", {"running"} \cup Waits) => Retry ]_vars

\* FR-003: a message that was removed or discarded never goes.
RemovedStaysRemoved == [][ \A m \in Msgs : msg[m] = "gone" => msg'[m] = "gone" ]_vars

\* FR-003: one Remove takes out one message, also when the AI refused a turn of two.
OneRemoveTakesOne ==
  [][ Cardinality({m \in Msgs : msg[m] # "gone" /\ msg'[m] = "gone"}) > 1 => Discard ]_vars

\* "Retry does not make a second one": a turn that stops, is refused or loses one
\* message is still the same turn, so it knows the cards that it made.
TurnKeepsItsCards ==
  [][ (Turn # "none" /\ Turn' # "none") => \A card \in Cards : made'[card] >= made[card] ]_vars

\* FR-004, SC-001: what the athlete sent leaves the queue only with a stored reply,
\* or because the athlete took it out.
NothingIsLost ==
  [][ /\ \A m \in Msgs :
           (msg[m] \in NotDone \cup {"outbox"} /\ msg'[m] \notin NotDone \cup {"outbox"}) =>
             \/ msg'[m] = "replied" /\ answered[m] > 0
             \/ Remove(m) \/ RemoveLands(m) \/ Discard
      /\ \A q \in Asks :
           (question[q] \in NotDone /\ question'[q] \notin NotDone) =>
             \/ question'[q] = "replied" /\ reply \in {"stored", "posted"}
             \/ PressSkip \/ Discard ]_vars

\* C-003, C-004, FR-028: the window hears of every change that it draws.
EveryChangeIsTold == [][ (link = "current" /\ Visible' # Visible) => link' # "current" ]_vars

(* The borders: what ChatWorkout.tla and ChatFeed.tla use from this model *)

TurnTakesItsSteps ==
  [][ IF Up THEN Turn' = Turn \/ <<Turn, Turn'>> \in TurnSteps
            ELSE <<Turn, Turn'>> \in TurnStartSteps ]_vars

DeleteWaitsForTheTurn == [][ DeleteHistory => Turn = "none" ]_vars

(* What must happen in the end *)

\* FR-004, SC-001, "Window closed": a message or an answer never stays waiting
\* while the AI works, the limit allows it and no reply is stopped.
WaitingGoes ==
  /\ \A m \in Msgs : []<>~(msg[m] \in Waits /\ Up /\ AiWorks /\ ~Stopped)
  /\ \A m \in Msgs : []<>~(msg[m] = "outbox" /\ Open)
  /\ []<>~(OptionWaits /\ Up /\ AiWorks /\ ~Stopped)

\* FR-003: a Remove reaches the coach process, also after a lost answer.
RemoveArrives == []<>~((\E m \in Msgs : pending[m] = "remove") /\ Open)

\* FR-005: no reply runs for ever. ChatFeed.tla has the same check with the Plan
\* Change check inside the reply.
EveryReplyEnds == []<>(reply = "none")

=============================================================================
