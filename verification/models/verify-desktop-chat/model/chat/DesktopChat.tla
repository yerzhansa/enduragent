---------------------------- MODULE DesktopChat ----------------------------
EXTENDS Integers, FiniteSets, TLC

(*
  The rebuilt Desktop Chat, described in
  specs/004-desktop-chat-simplification/architecture.md.
  It extends the workout card model of ADR-0096 to the whole Chat.

  The coach process owns every variable except three. `link` and `shown` are the
  window: how far it is behind, and the last versions that it showed to the
  athlete. `unacked`, and a message in "outbox", are what the athlete sent and
  the coach process has not confirmed yet.

  Rules is the set of design rules that are on. The real design has all of
  them. scripts/check.ts takes one rule out at a time and expects TLC to find
  the bug that the rule prevents.
*)

CONSTANTS
  Msgs,       \* messages that the athlete can send, in this order
  Items,      \* workouts in one Workout Change Set
  MaxRev,     \* how many versions of the workout card there can be
  MaxEvents,  \* how many outside events one run can have
  Rules       \* the design rules that are on

On(rule) == rule \in Rules

AllRules == {
  "accept-once", "answer-names-the-question",
  "one-reply-at-a-time", "go-in-order", "close-stored-turns", "quit-means-stopped",
  "hold-ends-with-its-cause", "coach-process-sends", "cards-never-block",
  "only-the-answer-closes", "first-answer-counts", "waiting-option-can-go", "one-card-per-turn",
  "stop-ends-the-check", "stop-removes-half-cards", "commit-before-store",
  "one-workout-card", "card-only-writes", "send-names-the-version",
  "probe-before-writing-again", "expired-is-never-sent", "unsure-can-close",
  "delete-waits", "delete-closes-workouts", "delete-keeps-plan-change",
  "close-old-check", "count-the-changes", "approve-names-the-draft" }

ASSUME Rules \subseteq AllRules

VARIABLES
  up,        \* the coach process runs
  msg,       \* each message: new outbox waiting again running stopped replied gone erased
  saw,       \* the question was on the screen when the athlete sent the message
  stamp,     \* the coach process took the message as the answer to the open question
  unacked,   \* messages that the window will send again, because the answer was lost
  answered,  \* how many stored replies each message has
  run,       \* who holds the one reply slot: none queue choice
  stage,     \* talk, saved (cards are committed), stored (the turn is stored)
  made,      \* what this turn already made; Retry keeps it
  ai,        \* none ok bad (the provider refuses the key, credit or model)
  cap,       \* the daily spend limit stops the Coach
  held,      \* the last try was refused, wait for another AI
  question,  \* none open message option skip
  choice,    \* the reply to an option: none waiting again running stopped replied gone
  check,     \* a Plan Change check runs
  change,    \* Plan Change: none pending paused done
  oldCheck,  \* the old version left a check in its answer box
  ws,        \* Workout Change Set, see WorkoutStates
  prior,     \* a revision is being made and the reviewed version waits behind it
  rev,       \* version of the workout card
  okRev,     \* the version that was on the screen when the athlete pressed Send
  known,     \* workouts that the app knows are on intervals.icu
  writes,    \* how often each workout really was written to intervals.icu
  cards,     \* open workout cards
  cardShown, \* the conversation still has the entry of the workout card
  draft,     \* Plan creation: none v1 v2 active, or wrong: a draft became the
             \* Plan that was not the one on the screen
  link,      \* the window: closed current lagging missed
  shown,     \* what the window shows
  events     \* outside events so far

talk    == <<msg, saw, stamp, unacked, answered>>
reply   == <<run, stage, made>>
access  == <<ai, cap, held>>
asked   == <<question, choice>>
plan    == <<check, change, oldCheck>>
workout == <<ws, prior, rev, okRev, known, writes, cards, cardShown>>
create  == <<draft>>
window  == <<link, shown>>
vars    == <<up, talk, reply, access, asked, plan, workout, create, window, events>>

WorkoutStates == {
  "none",      \* no card
  "staged",    \* the Coach prepares it in this reply
  "ready",     \* waits for Send
  "sending",   \* saved as sending, writes go out one by one
  "partial",   \* some were refused, Retry remaining
  "unsure",    \* an answer was lost, Check and try again
  "expired",   \* the day passed or the account changed, Dismiss only
  "sent", "canceled", "closed" }

Waits     == {"waiting", "again"}
NotDone   == Waits \cup {"running", "stopped"}
OpenCard  == {"ready", "partial", "unsure", "expired"}
Nothing   == [plan |-> 0, workout |-> 0, question |-> 0]

TypeOK ==
  /\ up \in BOOLEAN
  /\ msg \in [Msgs -> {"new", "outbox", "replied", "gone", "erased"} \cup NotDone]
  /\ saw \in [Msgs -> BOOLEAN] /\ stamp \in [Msgs -> BOOLEAN]
  /\ unacked \subseteq Msgs
  /\ answered \in [Msgs -> 0..2]
  /\ run \in {"none", "queue", "choice"}
  /\ stage \in {"talk", "saved", "stored"}
  /\ made \in [{"plan", "workout", "question"} -> 0..2]
  /\ ai \in {"none", "ok", "bad"}
  /\ cap \in BOOLEAN /\ held \in BOOLEAN
  /\ question \in {"none", "open", "message", "option", "skip"}
  /\ choice \in {"none", "replied", "gone"} \cup NotDone
  /\ check \in BOOLEAN
  /\ change \in {"none", "pending", "paused", "done"}
  /\ oldCheck \in BOOLEAN
  /\ ws \in WorkoutStates
  /\ prior \in BOOLEAN
  /\ rev \in 0..MaxRev /\ okRev \in 0..MaxRev
  /\ known \subseteq Items
  /\ writes \in [Items -> 0..2]
  /\ cards \in 0..2
  /\ cardShown \in BOOLEAN
  /\ draft \in {"none", "v1", "v2", "active", "wrong"}
  /\ link \in {"closed", "current", "lagging", "missed"}
  /\ events \in 0..MaxEvents

-----------------------------------------------------------------------------
(* What the rules read *)

Open      == up /\ link # "closed"                 \* the athlete can press things
AiReady   == ai # "none" /\ ~cap /\ ~held
AiWorks   == ai = "ok" /\ ~cap
Stopped   == choice = "stopped" \/ \E m \in Msgs : msg[m] = "stopped"
Running   == {m \in Msgs : msg[m] = "running"}
Again     == \E m \in Msgs : msg[m] = "again"
AnswerWaits == \E m \in Msgs : stamp[m] /\ msg[m] = "waiting"
QuestionOpen == question = "open" /\ ~AnswerWaits  \* the options can be pressed
CardsWait == question = "open" \/ change \in {"pending", "paused"} \/ ws \in OpenCard
               \/ draft \in {"v1", "v2"}
Blocked   == ~On("cards-never-block") /\ CardsWait

Truth == [ rev      |-> IF ws = "ready" THEN rev ELSE 0,
           question |-> QuestionOpen,
           draft    |-> IF draft \in {"v1", "v2"} THEN draft ELSE "none" ]

\* Every change in the coach process goes to the window.
Tell == link' = (IF link = "current" THEN "lagging" ELSE link) /\ UNCHANGED shown

-----------------------------------------------------------------------------
(* The data that the old version can leave behind *)

Init ==
  /\ up = FALSE
  /\ \E first \in {"new", "waiting", "running", "stopped"} :
       msg = [m \in Msgs |-> IF m = 1 THEN first ELSE "new"]
  /\ saw = [m \in Msgs |-> FALSE] /\ stamp = saw /\ unacked = {}
  /\ answered = [m \in Msgs |-> 0]
  /\ run = (IF msg[1] = "running" THEN "queue" ELSE "none")
  /\ stage = "talk"
  /\ made = Nothing
  /\ ai \in {"none", "ok", "bad"} /\ cap = FALSE /\ held = FALSE
  /\ \/ question = "none" /\ choice = "none"
     \/ question = "open" /\ choice = "none"
     \/ question = "option" /\ choice = "waiting" /\ run = "none" /\ msg[1] = "new"
  /\ check = FALSE
  /\ change \in {"none", "pending"}
  /\ oldCheck \in BOOLEAN
  /\ oldCheck => change = "none"
  /\ ws = "none" /\ prior = FALSE /\ rev = 0 /\ okRev = 0
  /\ known = {} /\ writes = [i \in Items |-> 0]
  /\ cards = 0 /\ cardShown = TRUE
  /\ draft \in {"none", "v1"}
  /\ link = "closed" /\ shown = [rev |-> 0, question |-> FALSE, draft |-> "none"]
  /\ events = 0

-----------------------------------------------------------------------------
(* The athlete writes *)

\* Also while the window is still connecting: the message waits in the window.
Send(m) ==
  /\ up /\ ~Blocked
  /\ msg[m] = "new"
  /\ \A earlier \in Msgs : earlier < m => msg[earlier] # "new"
  /\ msg' = [msg EXCEPT ![m] = "outbox"]
  /\ saw' = [saw EXCEPT ![m] = shown.question]
  /\ UNCHANGED <<up, stamp, unacked, answered, reply, access, asked, plan, workout, create, window, events>>

\* The coach process saves the message. The answer to the window can get lost.
Accept(m) ==
  /\ Open /\ msg[m] = "outbox"
  /\ \A earlier \in Msgs : earlier < m => msg[earlier] # "outbox"
  /\ msg' = [msg EXCEPT ![m] = "waiting"]
  /\ stamp' = [stamp EXCEPT ![m] =
                 QuestionOpen /\ (On("answer-names-the-question") => saw[m])]
  /\ saw' = [saw EXCEPT ![m] = saw[m] /\ QuestionOpen]
  /\ \/ UNCHANGED <<unacked, events>>
     \/ events < MaxEvents /\ events' = events + 1 /\ unacked' = unacked \cup {m}
  /\ Tell
  /\ UNCHANGED <<up, answered, reply, access, asked, plan, workout, create>>

\* The window sends it again with the same id.
SendAgain(m) ==
  /\ Open /\ m \in unacked /\ unacked' = unacked \ {m}
  /\ msg' = (IF msg[m] = "replied" /\ ~On("accept-once")
             THEN [msg EXCEPT ![m] = "waiting"] ELSE msg)
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, answered, reply, access, asked, plan, workout, create, events>>

\* Remove works until the message goes. An answer that is removed opens the
\* question again, because the question closes only when the answer goes.
Remove(m) ==
  /\ up
  /\ \/ msg[m] = "outbox" /\ msg' = [msg EXCEPT ![m] = "gone"]
     \/ Open /\ msg[m] = "waiting" /\ msg' = [msg EXCEPT ![m] = "gone"]
     \/ Open /\ msg[m] = "again"
        /\ msg' = [x \in Msgs |-> IF msg[x] = "again" THEN "gone" ELSE msg[x]]
  /\ saw' = [saw EXCEPT ![m] = @ /\ msg[m] = "again"]
  /\ stamp' = [stamp EXCEPT ![m] = @ /\ msg[m] = "again"]
  /\ Tell
  /\ UNCHANGED <<up, unacked, answered, reply, access, asked, plan, workout, create, events>>

-----------------------------------------------------------------------------
(* The one sender, in the coach process *)

SenderMay ==
  /\ up /\ AiReady /\ ~Stopped /\ ~Blocked
  /\ On("one-reply-at-a-time") => run = "none"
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
  /\ SenderMay /\ (Again \/ choice \notin Waits)
  /\ \E batch \in Batches :
       /\ msg' = [m \in Msgs |-> IF m \in batch THEN "running" ELSE msg[m]]
       /\ made' = (IF \E m \in batch : msg[m] = "again" THEN made ELSE Nothing)
       /\ question' = (IF question = "open"
                            /\ (\E m \in batch : stamp[m] \/ ~On("only-the-answer-closes"))
                       THEN "message" ELSE question)
  /\ run' = "queue" /\ stage' = "talk"
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, answered, access, choice, plan, workout, create, events>>

\* The answer to an option is a queue item too, so it uses the same slot. It goes
\* before waiting messages, because it continues the reply that asked.
StartChoice ==
  /\ SenderMay /\ choice \in Waits /\ ~Again
  /\ made' = (IF choice = "again" THEN made ELSE Nothing)
  /\ choice' = "running" /\ run' = "choice" /\ stage' = "talk"
  /\ Tell
  /\ UNCHANGED <<up, talk, access, question, plan, workout, create, events>>

\* The provider refuses the key, credit or model before any answer: the turn
\* waits for another AI and goes by itself.
Refused ==
  /\ up /\ run # "none" /\ stage = "talk" /\ ai = "bad"
  /\ msg' = [m \in Msgs |-> IF msg[m] = "running" THEN "again" ELSE msg[m]]
  /\ choice' = (IF choice = "running" THEN "again" ELSE choice)
  /\ held' = TRUE /\ run' = "none"
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, answered, stage, made, ai, cap, question, plan, workout, create, events>>

Answering == up /\ run # "none" /\ stage = "talk" /\ ai = "ok"
May(card) == On("one-card-per-turn") => made[card] = 0
Made(card) == made' = [made EXCEPT ![card] = IF @ < 2 THEN @ + 1 ELSE @]

CoachAsks ==
  /\ Answering /\ ~check /\ question = "none" /\ May("question")
  /\ question' = "open" /\ Made("question")
  /\ Tell
  /\ UNCHANGED <<up, talk, run, stage, access, choice, plan, workout, create, events>>

\* The check runs inside the reply. While a Plan Change waits there is no check:
\* the Coach says so in words.
StartCheck ==
  /\ Answering /\ ~check /\ change \notin {"pending", "paused"} /\ ws # "staged" /\ May("plan")
  /\ check' = TRUE
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, change, oldCheck, workout, create, events>>

CheckEnds ==
  /\ up /\ check /\ check' = FALSE
  /\ \/ change' = "pending" /\ Made("plan")     \* a card
     \/ UNCHANGED <<change, made>>              \* the Coach explains in words
  /\ Tell
  /\ UNCHANGED <<up, talk, run, stage, access, asked, oldCheck, workout, create, events>>

CoachChangesDraft ==
  /\ Answering /\ ~check /\ draft = "v1"
  /\ draft' = "v2"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, events>>

PrepareWorkout ==
  /\ Answering /\ ~check /\ ws \in {"none", "sent", "canceled", "closed"}
  /\ rev < MaxRev /\ May("workout")
  /\ ws' = "staged" /\ prior' = FALSE
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, rev, okRev, known, writes, cards, cardShown, create, events>>

ReviseWorkout ==
  /\ Answering /\ ~check /\ ws = "ready" /\ rev < MaxRev /\ May("workout")
  /\ ws' = "staged" /\ prior' = TRUE
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, rev, okRev, known, writes, cards, cardShown, create, events>>

SecondCard ==
  /\ ~On("one-workout-card")
  /\ Answering /\ ws \in OpenCard /\ cards < 2
  /\ cards' = cards + 1
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, ws, prior, rev, okRev, known, writes, cardShown, create, events>>

DirectWrite ==
  /\ ~On("card-only-writes")
  /\ Answering
  /\ \E i \in Items : writes[i] < 2 /\ writes' = [writes EXCEPT ![i] = @ + 1]
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, ws, prior, rev, okRev, known, cards, cardShown, create, events>>

\* The reply ends in three saved steps: the card, the turn, the queue.
Commit ==
  IF ws = "staged"
  THEN /\ ws' = "ready" /\ prior' = FALSE /\ rev' = rev + 1 /\ okRev' = 0
       /\ known' = {} /\ writes' = [i \in Items |-> 0]
       /\ cards' = (IF prior THEN cards ELSE cards + 1)
       /\ Made("workout")
       /\ UNCHANGED cardShown
  ELSE UNCHANGED <<workout, made>>

SaveCards ==
  /\ Answering /\ ~check
  /\ stage' = "saved"
  /\ IF On("commit-before-store") THEN Commit ELSE UNCHANGED <<workout, made>>
  /\ Tell
  /\ UNCHANGED <<up, talk, run, access, asked, plan, create, events>>

StoreTurn ==
  /\ up /\ run # "none" /\ stage = "saved"
  /\ stage' = "stored"
  /\ answered' = [m \in Msgs |-> IF msg[m] = "running" /\ answered[m] < 2
                                  THEN answered[m] + 1 ELSE answered[m]]
  /\ Tell
  /\ UNCHANGED <<up, msg, saw, stamp, unacked, run, made, access, asked, plan, workout, create, events>>

CloseTurn ==
  /\ up /\ run # "none" /\ stage = "stored"
  /\ IF On("commit-before-store") THEN UNCHANGED <<workout, made>> ELSE Commit
  /\ msg' = [m \in Msgs |-> IF msg[m] = "running" THEN "replied" ELSE msg[m]]
  /\ choice' = (IF choice = "running" THEN "replied" ELSE choice)
  /\ run' = "none" /\ stage' = "talk"
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, answered, access, question, plan, create, events>>

\* A half-made card goes back to the version that the athlete reviewed.
Rollback ==
  IF ws = "staged" /\ On("stop-removes-half-cards")
  THEN ws' = (IF prior THEN "ready" ELSE "none") /\ prior' = FALSE
  ELSE UNCHANGED <<ws, prior>>

\* Stop, or any failure that is not a refusal. A Stop that fails changes nothing.
StopOrFail ==
  /\ up /\ run # "none" /\ stage = "talk"
  /\ msg' = [m \in Msgs |-> IF msg[m] = "running" THEN "stopped" ELSE msg[m]]
  /\ choice' = (IF choice = "running" THEN "stopped" ELSE choice)
  /\ run' = "none"
  /\ check' = (check /\ ~On("stop-ends-the-check"))
  /\ Rollback
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, answered, stage, made, access, question, change, oldCheck,
                 rev, okRev, known, writes, cards, cardShown, create, events>>

Retry ==
  /\ Open /\ Stopped /\ ai # "none" /\ run = "none"
  /\ msg' = [m \in Msgs |-> IF msg[m] = "stopped" THEN "again" ELSE msg[m]]
  /\ choice' = (IF choice = "stopped" THEN "again" ELSE choice)
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, answered, reply, access, question, plan, workout, create, events>>

Discard ==
  /\ Open /\ Stopped
  /\ msg' = [m \in Msgs |-> IF msg[m] = "stopped" THEN "gone" ELSE msg[m]]
  /\ choice' = (IF choice = "stopped" THEN "gone" ELSE choice)
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, answered, reply, access, question, plan, workout, create, events>>

-----------------------------------------------------------------------------
(* Coach Question. The window may be behind, so the coach process checks again. *)

PressOption ==
  /\ Open /\ shown.question /\ ai # "none"
  /\ IF On("first-answer-counts") THEN QuestionOpen ELSE choice = "none"
  /\ question' = "option" /\ choice' = "waiting"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, plan, workout, create, events>>

\* Skip also takes back an option whose reply has not gone yet. Without it, an
\* option that waits for an AI could never be removed.
PressSkip ==
  /\ Open
  /\ \/ shown.question /\ QuestionOpen /\ UNCHANGED choice
     \/ On("waiting-option-can-go") /\ choice \in Waits /\ choice' = "gone"
  /\ question' = "skip"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, plan, workout, create, events>>

-----------------------------------------------------------------------------
(* Plan Change and Plan creation *)

\* Apply, or Cancel. With training data that is too old, Apply changes nothing
\* and the same card says why.
DecideChange ==
  /\ Open
  /\ \/ change = "pending" /\ change' \in {"done", "paused"}
     \/ change = "paused" /\ change' = "done"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, check, oldCheck, workout, create, events>>

\* After a sync the same card can be applied, or the Plan changed first.
SyncResumesChange ==
  /\ up /\ change = "paused" /\ change' \in {"pending", "done"}
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, check, oldCheck, workout, create, events>>

\* The three steps are one step here: they save fields and read nothing from Chat.
CreateOrDiscardDraft ==
  /\ Open
  /\ \/ draft = "none" /\ draft' = "v1"
     \/ draft \in {"v1", "v2"} /\ draft' = "none"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, events>>

ApproveDraft ==
  /\ Open /\ shown.draft # "none" /\ draft \in {"v1", "v2"}
  /\ On("approve-names-the-draft") => shown.draft = draft
  /\ draft' = (IF shown.draft = draft THEN "active" ELSE "wrong")
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, events>>

-----------------------------------------------------------------------------
(* Workout card *)

\* The click carries the version on the screen. A second click, or a click on an
\* old version, changes nothing.
SendWorkout ==
  /\ Open /\ shown.rev # 0
  /\ \/ ws = "ready" /\ (On("send-names-the-version") => shown.rev = rev)
     \/ ws = "expired" /\ ~On("expired-is-never-sent")
  /\ ws' = "sending" /\ okRev' = (IF ws = "expired" THEN 0 ELSE shown.rev)
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, known, writes, cards, cardShown, create, events>>

\* Before the first write the app reads the day again.
Preflight ==
  /\ up /\ ws = "sending" /\ known = {} /\ \A i \in Items : writes[i] = 0
  /\ \/ rev < MaxRev /\ rev' = rev + 1        \* the day changed, review again
     \/ UNCHANGED rev                         \* no key or no network, nothing was sent
  /\ ws' = "ready" /\ okRev' = 0
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, known, writes, cards, cardShown, create, events>>

Next1 == CHOOSE i \in Items \ known : \A j \in Items \ known : i <= j
Wrote(i) == writes' = [writes EXCEPT ![i] = IF @ < 2 THEN @ + 1 ELSE @]

Write ==
  /\ up /\ ws = "sending" /\ known # Items
  /\ \/ Wrote(Next1) /\ known' = known \cup {Next1}              \* confirmed
        /\ IF known' = Items THEN ws' = "sent" /\ cards' = cards - 1
                             ELSE UNCHANGED <<ws, cards>>
     \/ ws' = "partial" /\ UNCHANGED <<known, writes, cards>>    \* refused
     \/ Wrote(Next1) /\ ws' = "unsure" /\ UNCHANGED <<known, cards>> \* landed, answer lost
     \/ ws' = "unsure" /\ UNCHANGED <<known, writes, cards>>     \* never landed
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, cardShown, create, events>>

RetryRemaining ==
  /\ Open /\ ws = "partial" /\ ws' = "sending"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, known, writes, cards, cardShown, create, events>>

CheckAndTryAgain ==
  /\ Open /\ ws = "unsure"
  /\ IF On("probe-before-writing-again") /\ writes[Next1] > 0
     THEN /\ known' = known \cup {Next1}
          /\ IF known' = Items THEN ws' = "sent" /\ cards' = cards - 1
                               ELSE ws' = "sending" /\ UNCHANGED cards
     ELSE ws' = "sending" /\ UNCHANGED <<known, cards>>
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, writes, cardShown, create, events>>

CanDismiss == ws \in OpenCard /\ (ws = "unsure" => On("unsure-can-close"))

CancelOrDismiss ==
  /\ Open /\ CanDismiss
  /\ ws' = "canceled" /\ cards' = cards - 1
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, known, writes, cardShown, create, events>>

-----------------------------------------------------------------------------
(* Delete history. The model deletes the range that has everything in it. *)

DeleteRefusal ==
  IF run # "none" THEN "reply-running"
  ELSE IF choice \in NotDone \/ \E m \in Msgs : msg[m] \in NotDone THEN "message-waiting"
  ELSE IF ws = "sending" THEN "workout-sending" ELSE "none"

DeleteHistory ==
  /\ Open /\ events < MaxEvents /\ events' = events + 1
  /\ On("delete-waits") => DeleteRefusal = "none"
  /\ msg' = [m \in Msgs |-> IF msg[m] \in NotDone THEN "erased" ELSE msg[m]]
  /\ stamp' = [m \in Msgs |-> FALSE]
  /\ saw' = [m \in Msgs |-> saw[m] /\ msg[m] = "outbox"]
  /\ question' = "none" /\ choice' = "none"
  /\ IF ws \in OpenCard /\ On("delete-closes-workouts")
     THEN ws' = "closed" /\ cards' = cards - 1 /\ UNCHANGED cardShown
     ELSE UNCHANGED <<ws, cards>> /\ cardShown' = (cardShown /\ ws \notin OpenCard \cup {"sending"})
  /\ change' = (IF change \in {"pending", "paused"} /\ ~On("delete-keeps-plan-change") THEN "none" ELSE change)
  /\ Tell
  /\ UNCHANGED <<up, unacked, answered, reply, access, check, oldCheck, prior, rev, okRev, known, writes, create>>

-----------------------------------------------------------------------------
(* Outside events *)

Event == events < MaxEvents /\ events' = events + 1

\* A changed AI waits for the running reply, so a reply never changes its AI.
AiChanges ==
  /\ up /\ Event /\ run = "none"
  /\ ai' \in {"none", "ok", "bad"} \ {ai}
  /\ held' = (held /\ ~On("hold-ends-with-its-cause"))
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, cap, asked, plan, workout, create>>

\* The limit is reached, or the next day comes or the athlete raises it.
CapChanges ==
  /\ up /\ Event /\ cap' = ~cap
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, ai, held, asked, plan, workout, create>>

DayOrAccountChanges ==
  /\ up /\ Event /\ ws \in {"ready", "partial", "unsure"}
  /\ ws' = "expired"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, known, writes, cards, cardShown, create>>

\* The app quits or crashes at any point. A write that was on its way can land.
Quit ==
  /\ up /\ Event
  /\ up' = FALSE /\ check' = FALSE
  /\ link' = "closed" /\ shown' = [rev |-> 0, question |-> FALSE, draft |-> "none"]
  /\ \/ UNCHANGED writes
     \/ ws = "sending" /\ known # Items /\ Wrote(Next1)
  /\ UNCHANGED <<talk, reply, access, asked, change, oldCheck, ws, prior, rev, okRev, known, cards, cardShown, create>>

\* What the coach process repairs before it answers the window.
Start ==
  /\ ~up /\ up' = TRUE
  /\ LET after == IF stage = "stored" /\ On("close-stored-turns") THEN "replied"
                  ELSE IF On("quit-means-stopped") THEN "stopped" ELSE "again"
     IN /\ msg' = [m \in Msgs |-> IF msg[m] = "running" THEN after ELSE msg[m]]
        /\ choice' = (IF choice = "running" THEN after
                      ELSE IF choice = "waiting" /\ events = 0 THEN "stopped" ELSE choice)
  /\ run' = "none" /\ stage' = "talk"
  /\ oldCheck' = (oldCheck /\ ~On("close-old-check"))
  /\ IF ws = "sending" THEN ws' = "unsure" /\ UNCHANGED prior ELSE Rollback
  /\ UNCHANGED <<saw, stamp, unacked, answered, made, access, question, check, change, rev, okRev,
                 known, writes, cards, cardShown, create, window, events>>

-----------------------------------------------------------------------------
(* The window *)

OpenWindow ==
  /\ up /\ link = "closed" /\ link' = "current" /\ shown' = Truth
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create, events>>

CloseWindow ==
  /\ Open /\ Event /\ link' = "closed"
  /\ shown' = [rev |-> 0, question |-> FALSE, draft |-> "none"]
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create>>

ReadChange ==
  /\ up /\ link = "lagging" /\ link' = "current" /\ shown' = Truth
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create, events>>

LoseChange ==
  /\ up /\ link = "lagging" /\ Event /\ link' = "missed"
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create, shown>>

\* The next change or tick has a number that does not follow. The window reads
\* the whole state again.
NoticeGap ==
  /\ up /\ link = "missed" /\ link' = "current"
  /\ shown' = (IF On("count-the-changes") THEN Truth ELSE shown)
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create, events>>

-----------------------------------------------------------------------------

SenderStarts == StartQueue \/ StartChoice
ReplyEnds    == SaveCards \/ StoreTurn \/ CloseTurn \/ Refused \/ CheckEnds
WindowReads  == ReadChange \/ NoticeGap

Next ==
  \/ \E m \in Msgs : Send(m) \/ Accept(m) \/ SendAgain(m) \/ Remove(m)
  \/ SenderStarts \/ ReplyEnds
  \/ CoachAsks \/ StartCheck \/ CoachChangesDraft
  \/ PrepareWorkout \/ ReviseWorkout \/ SecondCard \/ DirectWrite
  \/ StopOrFail \/ Retry \/ Discard
  \/ PressOption \/ PressSkip
  \/ DecideChange \/ SyncResumesChange \/ CreateOrDiscardDraft \/ ApproveDraft
  \/ SendWorkout \/ Preflight \/ Write \/ RetryRemaining \/ CheckAndTryAgain \/ CancelOrDismiss
  \/ DeleteHistory
  \/ AiChanges \/ CapChanges \/ DayOrAccountChanges \/ Quit \/ Start
  \/ OpenWindow \/ CloseWindow \/ LoseChange \/ WindowReads

\* Fair: what the app does by itself. Not fair: what the athlete, the provider
\* and the outside world do.
Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(SenderStarts) /\ WF_vars(ReplyEnds) /\ WF_vars(Write)
  /\ WF_vars(WindowReads) /\ WF_vars(Start)
  /\ WF_vars(\E m \in Msgs : Accept(m)) /\ WF_vars(\E m \in Msgs : SendAgain(m))
  /\ SF_vars(SaveCards)   \* the limits of one reply end it, also after many checks

-----------------------------------------------------------------------------
(* What must always be true. The comment names the spec rules. *)

\* FR-001, FR-002, US 1.1: the athlete can always send the next message.
TextBoxNeverLocks ==
  up => \A m \in Msgs :
    (msg[m] = "new" /\ \A e \in Msgs : e < m => msg[e] # "new") => ENABLED Send(m)

\* C-002, FR-004: one reply at a time.
OneReplyAtATime ==
  up => /\ (Running # {}) = (run = "queue")
        /\ (choice = "running") = (run = "choice")

\* FR-004, SC-001: each message gets at most one stored reply.
RepliedAtMostOnce == \A m \in Msgs : answered[m] <= 1

\* FR-004: in order.
InOrder == \A a, b \in Msgs :
  (a < b /\ msg[b] \in {"running", "stopped", "again", "replied"}) => msg[a] \notin {"outbox", "waiting"}

\* FR-022, US 4: only the message that was sent as the answer closes the question.
OnlyTheAnswerCloses == question = "message" => \E m \in Msgs : stamp[m]

\* "A message that was already waiting when the question appeared" is not the answer.
AnswerHadSeenTheQuestion == \A m \in Msgs : stamp[m] => saw[m]

\* FR-021, FR-022, "two actions at the same moment": one answer, so one reply.
OneAnswer == Cardinality({m \in Msgs : stamp[m]}) + (IF choice = "none" THEN 0 ELSE 1) <= 1

\* "Retry does not make a second one".
OneCardPerTurn == \A card \in DOMAIN made : made[card] <= 1

\* FR-017, "Stop during a Plan Change check".
CheckLivesInsideTheReply == check => run # "none" /\ stage = "talk"

\* "Stop while the Coach prepares a workout": no half-finished card.
NoHalfCard == (up /\ ws = "staged") => run # "none"

\* A stored reply that announces a card has that card.
StoredReplyHasItsCard == stage = "stored" => ws # "staged"

\* FR-013: at most one workout card.
OneWorkoutCard ==
  cards = (IF ws \in OpenCard \cup {"sending"} \/ (ws = "staged" /\ prior) THEN 1 ELSE 0)

\* FR-010, FR-012, SC-002: a write needs a click on the version on the screen.
NoUnreviewedWrite ==
  (ws = "sending" \/ \E i \in Items : writes[i] > 0) => okRev # 0 /\ okRev = rev

\* FR-012, SC-002.
NoDuplicateWrite == \A i \in Items : writes[i] <= 1

\* FR-014, FR-015: a card never says "sent" for a workout that is not there.
SentIsTrue == \A i \in known : writes[i] > 0

\* FR-014, ADR-0096: every open card can be closed.
NoDeadEndCard == ws \in OpenCard => CanDismiss

\* FR-037: nothing unanswered is erased.
NothingErasedUnanswered == \A m \in Msgs : msg[m] # "erased"

\* FR-006, FR-037: while no reply runs, the athlete can clear everything that
\* stops Delete history.
DeleteIsNeverStuck ==
  (Open /\ DeleteRefusal = "message-waiting") =>
    (Stopped \/ ENABLED PressSkip \/ \E m \in Msgs : ENABLED Remove(m))

\* FR-037, ADR-0096 decision 8: no workout waits or is sent without its card.
NoHiddenWorkout == ws \in OpenCard \cup {"sending"} => cardShown

\* FR-035.
OldCheckIsGone == up => ~oldCheck

\* FR-032, US 7.3: the Plan is the draft that the athlete saw.
ApprovedDraftWasShown == draft # "wrong"

\* C-003, C-004: a window that thinks it is current shows the truth.
WindowShowsTheTruth == link = "current" => shown = Truth

(* What must be true of every step *)

\* "App quit during a reply": it does not start again by itself.
QuitNeverRestarts ==
  [][ (~up /\ up') =>
      /\ \A m \in Msgs : msg[m] = "running" => msg'[m] \in {"stopped", "replied"}
      /\ choice = "running" => choice' \in {"stopped", "replied"} ]_vars

\* FR-018, FR-037: only the athlete ends a Plan Change that waits for approval.
PlanChangeWaitsForTheAthlete == [][ (change \in {"pending", "paused"}) => (change' # "none") ]_vars

\* "The day of a waiting workout passes", "the account changes".
ExpiredIsNeverSent == [][ ws = "expired" => ws' \in {"expired", "canceled", "closed"} ]_vars

(* What must happen in the end *)

\* FR-004, SC-001, "Window closed": a message or an answer never stays waiting
\* while the AI works and no reply is stopped.
WaitingGoes ==
  /\ \A m \in Msgs : []<>~(msg[m] \in Waits /\ up /\ AiWorks /\ ~Stopped)
  /\ \A m \in Msgs : []<>~(msg[m] = "outbox" /\ Open)
  /\ []<>~(choice \in Waits /\ up /\ AiWorks /\ ~Stopped)

\* FR-005, FR-017: no reply runs for ever.
EveryReplyEnds == []<>(run = "none")

\* FR-014: Sending… always ends.
EverySendEnds == []<>(ws # "sending")

\* C-003, FR-028: the window catches up, also after a missed change.
WindowCatchesUp == []<>(link \in {"current", "closed"})

=============================================================================
