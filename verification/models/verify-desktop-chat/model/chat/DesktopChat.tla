---------------------------- MODULE DesktopChat ----------------------------
EXTENDS Integers, FiniteSets, TLC

(*
  The rebuilt Desktop Chat, described in
  specs/004-desktop-chat-simplification/architecture.md.
  It extends the workout card model of ADR-0096 to the whole Chat.

  The coach process owns every variable except four. `link` and `shown` are the
  window: how far it is behind, and the last versions that it showed to the
  athlete. `unacked` and `removing`, with a message in "outbox", are what the
  athlete did and the coach process has not confirmed yet.

  Without is the set of design rules that are taken out. The real design has
  none. scripts/check.ts takes out one rule at a time and expects TLC to find
  the bug that the rule prevents.
*)

CONSTANTS
  Msgs,       \* messages that the athlete can send, in this order
  Items,      \* workouts in one Workout Change Set
  MaxRev,     \* how many versions of the workout card there can be
  MaxAsk,     \* how many questions the Coach can ask
  Plans,      \* FALSE leaves out Plan Changes and Plan creation
  MaxEvents,  \* how many outside events one run can have
  Without     \* the design rules that are taken out

AllRules == {
  "accept-once", "removed-stays-removed", "window-keeps-the-remove", "remove-takes-one",
  "remove-keeps-the-turn", "keep-what-waits",
  "answer-names-the-question", "answer-names-which-question",
  "one-reply-at-a-time", "go-in-order", "retried-turn-goes-first", "close-stored-turns", "quit-means-stopped",
  "stopped-holds-the-queue", "stopped-waits-for-retry",
  "check-the-ai-again", "read-the-limit-again", "coach-process-sends", "cards-never-block",
  "only-the-answer-closes", "first-answer-counts", "waiting-option-can-go", "one-card-per-turn",
  "only-a-press-applies", "stop-ends-the-check", "check-has-a-limit",
  "stop-removes-half-cards", "commit-before-store", "card-after-the-turn",
  "post-before-close", "start-posts-the-card", "leaving-posts-the-card",
  "one-workout-card", "card-only-writes", "send-names-the-version",
  "send-takes-the-account", "each-write-checks-the-account", "look-checks-the-account",
  "probe-before-writing-again", "sent-needs-an-answer", "dismiss-looks-first",
  "request-keeps-the-card",
  "send-needs-no-window", "expired-is-never-sent", "unsure-can-close",
  "delete-waits-for-messages", "delete-waits-for-options", "delete-closes-workouts",
  "delete-keeps-plan-change", "close-old-check", "tell-every-change",
  "count-the-changes", "tick-shows-a-gap",
  "approve-names-the-draft" }

ASSUME Without \subseteq AllRules

On(rule) == rule \notin Without

Asks == 1..MaxAsk

VARIABLES
  up,        \* the coach process runs
  msg,       \* each message: new outbox waiting again running stopped replied gone erased
  saw,       \* the question that was on the screen when the athlete sent it, or 0
  stamp,     \* the question that the coach process took it as the answer to, or 0
  unacked,   \* messages that the window will send again, because the answer was lost
  removing,  \* messages that the athlete removed, and the coach process has not confirmed
  answered,  \* how many stored replies each message has
  run,       \* who holds the one reply slot: none queue choice
  stage,     \* talk, saved (cards are committed), stored (the turn is), posted (the card entry is)
  made,      \* what this turn already made; Retry keeps it
  ai,        \* none ok bad (the provider refuses the key, credit or model)
  cap,       \* the daily limit stops the Coach: no yes, or lifted and nobody looked
  held,      \* the last try was refused
  ask,       \* the number of the last question, or 0
  question,  \* the last question: none open message option skip
  choice,    \* for each question, the reply to its option: none waiting again running stopped replied gone erased
  check,     \* a Plan Change check runs
  change,    \* Plan Change: none pending paused applied closed
  oldCheck,  \* the old version left a check in its answer box
  ws,        \* Workout Change Set, see WorkoutStates
  prior,     \* a revision is being made and the reviewed version waits behind it
  rev,       \* version of the workout card
  okRev,     \* the version that was on the screen when the athlete pressed Send
  known,     \* workouts that the app knows are on intervals.icu
  unclear,   \* workouts that a closed card shows as unknown
  writes,    \* how often each workout really was written to intervals.icu
  cards,     \* open workout cards
  account,   \* the account that is saved in the card: first, second, or unknown
  conn,      \* the connected intervals.icu account: first or second
  past,      \* the day of the workout passed
  entry,     \* the conversation has the entry of the workout card, or its result
  draft,     \* Plan creation: none v1 v2 active, or wrong: a draft became the
             \* Plan that was not the one on the screen
  link,      \* the window: closed current lagging missed
  shown,     \* what the window shows
  events     \* outside events so far

talk    == <<msg, saw, stamp, unacked, removing, answered>>
reply   == <<run, stage, made>>
access  == <<ai, cap, held>>
asked   == <<ask, question, choice>>
plan    == <<check, change, oldCheck>>
delivery == <<known, unclear, writes>>
holder  == <<account, conn, past>>
workout == <<ws, prior, rev, okRev, delivery, cards, holder, entry>>
create  == <<draft>>
window  == <<link, shown>>
vars    == <<up, talk, reply, access, asked, plan, workout, create, window, events>>

WorkoutStates == {
  "none",      \* no card
  "staged",    \* the Coach prepares it in this reply
  "ready",     \* waits for Send
  "sending",   \* saved as sending, writes go out one by one
  "partial",   \* some were not sent, Retry remaining
  "unsure",    \* an answer was lost, Check and try again
  "sent", "canceled",
  "closed" }   \* Delete history closed it

Waits     == {"waiting", "again"}
NotDone   == Waits \cup {"running", "stopped"}
OpenCard  == {"ready", "partial", "unsure"}
Nothing   == [plan |-> 0, workout |-> 0, question |-> 0]
NoWindow  == [rev |-> 0, question |-> 0, draft |-> "none"]

TypeOK ==
  /\ up \in BOOLEAN
  /\ msg \in [Msgs -> {"new", "outbox", "replied", "gone", "erased"} \cup NotDone]
  /\ saw \in [Msgs -> 0..MaxAsk] /\ stamp \in [Msgs -> 0..MaxAsk]
  /\ unacked \subseteq Msgs /\ removing \subseteq Msgs
  /\ answered \in [Msgs -> 0..2]
  /\ run \in {"none", "queue", "choice"}
  /\ stage \in {"talk", "saved", "stored", "posted"}
  /\ made \in [{"plan", "workout", "question"} -> 0..2]
  /\ ai \in {"none", "ok", "bad"}
  /\ cap \in {"no", "yes", "lifted"} /\ held \in BOOLEAN
  /\ ask \in 0..MaxAsk
  /\ question \in {"none", "open", "message", "option", "skip"}
  /\ choice \in [Asks -> {"none", "replied", "gone", "erased"} \cup NotDone]
  /\ check \in BOOLEAN
  /\ change \in {"none", "pending", "paused", "applied", "closed"}
  /\ oldCheck \in BOOLEAN
  /\ ws \in WorkoutStates
  /\ prior \in BOOLEAN
  /\ rev \in 0..MaxRev /\ okRev \in 0..MaxRev
  /\ known \subseteq Items
  /\ unclear \subseteq Items
  /\ writes \in [Items -> 0..2]
  /\ cards \in 0..2
  /\ account \in {"unknown", "first", "second"} /\ conn \in {"first", "second"}
  /\ past \in BOOLEAN
  /\ entry \in BOOLEAN
  /\ draft \in {"none", "v1", "v2", "active", "wrong"}
  /\ link \in {"closed", "current", "lagging", "missed"}
  /\ events \in 0..MaxEvents

-----------------------------------------------------------------------------
(* What the rules read *)

Open      == up /\ link # "closed"                 \* the athlete can press things
AiReady   == ai # "none" /\ cap = "no" /\ ~held
AiWorks   == ai = "ok" /\ cap # "yes"
Some(states) == \/ \E m \in Msgs : msg[m] \in states
                \/ \E q \in Asks : choice[q] \in states
Stopped   == Some({"stopped"})
Running   == {m \in Msgs : msg[m] = "running"}
Again     == \E m \in Msgs : msg[m] = "again"
AnswerWaits == ask # 0 /\ \E m \in Msgs : stamp[m] = ask /\ msg[m] = "waiting"
QuestionOpen == question = "open" /\ ~AnswerWaits  \* the options can be pressed
CardsWait == question = "open" \/ change \in {"pending", "paused"} \/ ws \in OpenCard
               \/ draft \in {"v1", "v2"}

\* The card is not for the connected account, or its day passed. Neither is saved
\* as a state: a card for another account works again when the athlete connects
\* the old account. A card with no account is for every account.
OtherAccount == account \notin {"unknown", conn}
Expired      == ws \in OpenCard /\ (past \/ OtherAccount)

\* What a button of the window sends back.
Truth == [ rev      |-> IF ws = "ready" /\ ~Expired THEN rev ELSE 0,
           question |-> IF QuestionOpen THEN ask ELSE 0,
           draft    |-> IF draft \in {"v1", "v2"} THEN draft ELSE "none" ]

\* Every change in the coach process goes to the window.
Tell == link' = (IF link = "current" THEN "lagging" ELSE link) /\ UNCHANGED shown

MissingEntry == ~entry /\ ws \in OpenCard \cup {"sending", "sent", "canceled"}

\* Everything from the coach process that the window draws. A message that the
\* coach process does not have yet comes from the window itself.
Visible == << [m \in Msgs |-> IF msg[m] \in {"new", "outbox"} THEN "none" ELSE msg[m]],
              answered, run, choice, ask, question, check, change,
              ws, rev, known, unclear, Expired, entry, draft, ai = "none", cap, held >>

-----------------------------------------------------------------------------
(* The data that the old version can leave behind *)

Init ==
  /\ up = FALSE
  /\ \E first \in {"new", "waiting", "running", "stopped"} :
       msg = [m \in Msgs |-> IF m = 1 THEN first ELSE "new"]
  /\ saw = [m \in Msgs |-> 0] /\ stamp = saw /\ unacked = {} /\ removing = {}
  /\ answered = [m \in Msgs |-> 0]
  /\ run = (IF msg[1] = "running" THEN "queue" ELSE "none")
  /\ stage = "talk"
  /\ made = Nothing
  /\ ai \in {"none", "ok", "bad"} /\ cap = "no" /\ held = FALSE
  /\ \/ ask = 0 /\ question = "none" /\ choice = [q \in Asks |-> "none"]
     \/ MaxAsk > 0 /\ ask = 1 /\ question = "open" /\ choice = [q \in Asks |-> "none"]
     \/ MaxAsk > 0 /\ ask = 1 /\ question = "option" /\ run = "none" /\ msg[1] = "new"
        /\ choice = [q \in Asks |-> IF q = 1 THEN "waiting" ELSE "none"]
  /\ check = FALSE
  /\ change \in {"none", "pending"}
  /\ oldCheck \in BOOLEAN
  /\ oldCheck => change = "none"
  /\ ws = "none" /\ prior = FALSE /\ rev = 0 /\ okRev = 0
  /\ known = {} /\ unclear = {} /\ writes = [i \in Items |-> 0]
  /\ cards = 0 /\ account = "first" /\ conn = "first" /\ past = FALSE /\ entry = FALSE
  /\ draft \in {"none", "v1"}
  /\ ~Plans => (change = "none" /\ ~oldCheck /\ draft = "none")
  /\ link = "closed" /\ shown = NoWindow
  /\ events = 0

Event == events < MaxEvents /\ events' = events + 1

-----------------------------------------------------------------------------
(* The athlete writes *)

\* Also while the window is still connecting: the message waits in the window.
Send(m) ==
  /\ up
  /\ msg[m] = "new"
  /\ \A earlier \in Msgs : earlier < m => msg[earlier] # "new"
  /\ msg' = [msg EXCEPT ![m] = "outbox"]
  /\ saw' = [saw EXCEPT ![m] = shown.question]
  /\ UNCHANGED <<up, stamp, unacked, removing, answered, reply, access, asked, plan, workout, create, window, events>>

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
                     /\ On("answer-names-the-question") => saw[m] # 0
                     /\ On("answer-names-which-question") => saw[m] \in {0, ask}
     IN stamp' = [stamp EXCEPT ![m] = IF isAnswer THEN ask ELSE 0]
  /\ saw' = [saw EXCEPT ![m] = IF QuestionOpen /\ @ = ask THEN @ ELSE 0]
  /\ \/ UNCHANGED <<unacked, events>>
     \/ m \notin removing /\ Event /\ unacked' = unacked \cup {m}
  /\ Tell
  /\ UNCHANGED <<up, removing, answered, reply, access, asked, plan, workout, create>>

\* The window sends it again with the same id.
SendAgain(m) ==
  /\ Open /\ m \in unacked /\ unacked' = unacked \ {m}
  /\ msg' = (IF msg[m] = "replied" /\ ~On("accept-once")
             THEN [msg EXCEPT ![m] = "waiting"] ELSE msg)
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, removing, answered, reply, access, asked, plan, workout, create, events>>

\* A turn that was stopped or refused and then left has no reply to wait for,
\* so its workout card gets its entry now.
LeaveTurn ==
  /\ entry' = (entry \/ (MissingEntry /\ On("leaving-posts-the-card")))
  /\ made' = Nothing

\* Takes one message out of the queue. An answer that is removed opens the question
\* again, because the question closes only when the answer goes. A refused turn
\* keeps its other messages and its turn id, until the last one leaves.
TakeOut(m) ==
  IF msg[m] = "again"
  THEN /\ msg' = [x \in Msgs |-> IF x = m \/ (msg[x] = "again" /\ ~On("remove-takes-one"))
                                 THEN "gone" ELSE msg[x]]
       /\ IF \E x \in Msgs : msg'[x] = "again"
          THEN made' = (IF On("remove-keeps-the-turn") THEN made ELSE Nothing) /\ UNCHANGED entry
          ELSE LeaveTurn
       /\ UNCHANGED <<saw, stamp>>
  ELSE /\ msg' = [msg EXCEPT ![m] = IF @ \in {"outbox", "waiting"} THEN "gone" ELSE @]
       /\ IF msg[m] \in {"outbox", "waiting"}
          THEN saw' = [saw EXCEPT ![m] = 0] /\ stamp' = [stamp EXCEPT ![m] = 0]
          ELSE UNCHANGED <<saw, stamp>>
       /\ UNCHANGED <<entry, made>>

\* Remove works until the message goes. For a message that the window still
\* holds, the window keeps the Remove until the coach process confirms it.
Remove(m) ==
  \/ /\ Open /\ msg[m] \in Waits /\ m \notin unacked \cup removing
     /\ TakeOut(m) /\ Tell
     /\ UNCHANGED <<up, unacked, removing, answered, run, stage, access, asked, plan,
                    ws, prior, rev, okRev, delivery, cards, holder, create, events>>
  \/ /\ up /\ (msg[m] = "outbox" \/ m \in unacked) /\ m \notin removing
     /\ removing' = removing \cup {m} /\ unacked' = unacked \ {m}
     /\ UNCHANGED <<up, msg, saw, stamp, answered, reply, access, asked, plan, workout, create, window, events>>

\* The coach process gets the Remove. When the reply already started, it says so,
\* and the window shows the message again.
RemoveLands(m) ==
  /\ Open /\ m \in removing /\ On("window-keeps-the-remove")
  /\ removing' = removing \ {m}
  /\ TakeOut(m) /\ Tell
  /\ UNCHANGED <<up, unacked, answered, run, stage, access, asked, plan,
                 ws, prior, rev, okRev, delivery, cards, holder, create, events>>

-----------------------------------------------------------------------------
(* The one sender, in the coach process *)

SenderMay ==
  /\ up /\ AiReady
  /\ On("stopped-holds-the-queue") => ~Stopped
  /\ On("cards-never-block") \/ ~CardsWait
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
  /\ SenderMay /\ (Again \/ \A q \in Asks : choice[q] \notin Waits)
  /\ \E batch \in Batches :
       /\ msg' = [m \in Msgs |-> IF m \in batch THEN "running" ELSE msg[m]]
       /\ made' = (IF \E m \in batch : msg[m] = "again" THEN made ELSE Nothing)
       /\ question' = (IF question = "open"
                            /\ (\E m \in batch : stamp[m] = ask \/ ~On("only-the-answer-closes"))
                       THEN "message" ELSE question)
  /\ run' = "queue" /\ stage' = "talk"
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, removing, answered, access, ask, choice, plan, workout, create, events>>

\* The answer to an option is a queue item too, so it uses the same slot. It goes
\* before waiting messages, because it continues the reply that asked. A turn that
\* goes again is first, because the queue knows only one turn and its cards.
StartChoice ==
  /\ SenderMay /\ ~Again
  /\ \E q \in Asks :
       /\ choice[q] \in Waits
       /\ On("retried-turn-goes-first") =>
            (choice[q] = "again" \/ \A other \in Asks : choice[other] # "again")
       /\ made' = (IF choice[q] = "again" THEN made ELSE Nothing)
       /\ choice' = [choice EXCEPT ![q] = "running"]
  /\ run' = "choice" /\ stage' = "talk"
  /\ Tell
  /\ UNCHANGED <<up, talk, access, ask, question, plan, workout, create, events>>

\* The reply that runs becomes `state`.
RunningBecomes(state) ==
  /\ msg' = [m \in Msgs |-> IF msg[m] = "running" THEN state ELSE msg[m]]
  /\ choice' = [q \in Asks |-> IF choice[q] = "running" THEN state ELSE choice[q]]

\* The provider refuses the key, credit or model before any answer: the turn
\* waits and goes by itself.
Refused ==
  /\ up /\ run # "none" /\ stage = "talk" /\ ai = "bad"
  /\ RunningBecomes("again")
  /\ held' = TRUE /\ run' = "none"
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, removing, answered, stage, made, ai, cap, ask, question, plan, workout, create, events>>

\* Adding credit changes nothing in the app, so the app cannot see it. The coach
\* process tries again by itself after some time, at its start, and when the
\* athlete comes back to the window.
CheckAiAgain ==
  /\ up /\ held /\ Some(Waits) /\ On("check-the-ai-again")
  /\ held' = FALSE
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, ai, cap, asked, plan, workout, create, events>>

Answering == up /\ run # "none" /\ stage = "talk" /\ ai = "ok"
May(card) == On("one-card-per-turn") => made[card] = 0
Made(card) == made' = [made EXCEPT ![card] = IF @ < 2 THEN @ + 1 ELSE @]

\* One question at a time: the Coach cannot ask while a question is open or its
\* option waits. The reply to an option can ask the next one.
CoachAsks ==
  /\ Answering /\ ~check /\ May("question")
  /\ ask < MaxAsk /\ question # "open" /\ \A q \in Asks : choice[q] \notin Waits
  /\ ask' = ask + 1 /\ question' = "open" /\ Made("question")
  /\ Tell
  /\ UNCHANGED <<up, talk, run, stage, access, choice, plan, workout, create, events>>

\* The check runs inside the reply. While a Plan Change waits there is no check:
\* the Coach says so in words.
StartCheck ==
  /\ Plans /\ Answering /\ ~check /\ change \notin {"pending", "paused"} /\ ws # "staged" /\ May("plan")
  /\ check' = TRUE
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, change, oldCheck, workout, create, events>>

CheckEnds ==
  /\ up /\ check /\ check' = FALSE /\ On("check-has-a-limit")
  /\ \/ change' = "pending" /\ Made("plan")     \* a card
     \/ UNCHANGED <<change, made>>              \* the Coach explains in words
  /\ IF On("tell-every-change") THEN Tell ELSE UNCHANGED window
  /\ UNCHANGED <<up, talk, run, stage, access, asked, oldCheck, workout, create, events>>

CoachApplies ==
  /\ ~On("only-a-press-applies")
  /\ Answering /\ ~check /\ change = "pending" /\ change' = "applied"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, check, oldCheck, workout, create, events>>

CoachChangesDraft ==
  /\ Answering /\ ~check /\ draft = "v1"
  /\ draft' = "v2"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, events>>

\* Nothing reads the account and the day of a card that is closed, so the model
\* forgets them to stay small.
CardIsOver == account' = "first" /\ conn' = "first" /\ past' = FALSE

Next1 == CHOOSE i \in Items \ known : \A j \in Items \ known : i <= j
IsThere == ~OtherAccount /\ writes[Next1] > 0

\* Every card closes in this way. After a lost answer the app looks once. A look
\* with no answer, or with another account connected, leaves the workout unknown.
CloseCard ==
  /\ cards' = cards - 1 /\ CardIsOver
  /\ IF ws = "unsure" /\ On("dismiss-looks-first")
     THEN \/ /\ On("look-checks-the-account") => ~OtherAccount
             /\ known' = (IF IsThere THEN known \cup {Next1} ELSE known)
             /\ ws' = (IF known' = Items THEN "sent" ELSE "canceled")
             /\ UNCHANGED unclear
          \/ unclear' = {Next1} /\ ws' = "canceled" /\ UNCHANGED known
     ELSE ws' = "canceled" /\ UNCHANGED <<known, unclear>>

\* A new set takes the connected account, or none when intervals.icu did not answer.
PrepareWorkout ==
  /\ Answering /\ ~check /\ ws \in {"none", "sent", "canceled", "closed"}
  /\ rev < MaxRev /\ May("workout")
  /\ ws' = "staged" /\ prior' = FALSE /\ entry' = FALSE
  /\ account' \in {"unknown", conn}
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, rev, okRev, delivery, cards, conn, past, create, events>>

\* A request for a new workout first closes a card that can only be dismissed. But
\* when something was sent, or may be, to another account, the athlete does it.
RequestClosesCard ==
  /\ Answering /\ ~check /\ ws \in OpenCard /\ rev < MaxRev /\ May("workout")
  /\ On("request-keeps-the-card") => (past \/ (OtherAccount /\ known = {} /\ ws # "unsure"))
  /\ CloseCard
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, writes, entry, create, events>>

ReviseWorkout ==
  /\ Answering /\ ~check /\ ws = "ready" /\ ~Expired /\ rev < MaxRev /\ May("workout")
  /\ ws' = "staged" /\ prior' = TRUE
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, rev, okRev, delivery, cards, holder, entry, create, events>>

SecondCard ==
  /\ ~On("one-workout-card")
  /\ Answering /\ ws \in OpenCard /\ cards < 2
  /\ cards' = cards + 1
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, ws, prior, rev, okRev, delivery, holder, entry, create, events>>

DirectWrite ==
  /\ ~On("card-only-writes")
  /\ Answering
  /\ \E i \in Items : writes[i] < 2 /\ writes' = [writes EXCEPT ![i] = @ + 1]
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, ws, prior, rev, okRev, known, unclear, cards, holder, entry, create, events>>

\* The reply ends in four saved steps: the set, the turn, the card entry, the claim.
Commit ==
  IF ws = "staged"
  THEN /\ ws' = "ready" /\ prior' = FALSE /\ rev' = rev + 1 /\ okRev' = 0
       /\ known' = {} /\ unclear' = {} /\ writes' = [i \in Items |-> 0]
       /\ cards' = (IF prior THEN cards ELSE cards + 1)
       /\ entry' = (entry \/ ~On("card-after-the-turn"))
       /\ Made("workout")
       /\ account' \in (IF prior /\ account = "unknown" THEN {"unknown", conn} ELSE {account})
       /\ UNCHANGED <<conn, past>>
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
  /\ UNCHANGED <<up, msg, saw, stamp, unacked, removing, run, made, access, asked, plan, workout, create, events>>

\* A set that the athlete already decided gets its card and its result together.
PostCard ==
  /\ up /\ run # "none" /\ stage = "stored"
  /\ stage' = "posted" /\ entry' = (entry \/ MissingEntry)
  /\ Tell
  /\ UNCHANGED <<up, talk, run, made, access, asked, plan,
                 ws, prior, rev, okRev, delivery, cards, holder, create, events>>

CloseTurn ==
  /\ up /\ run # "none"
  /\ stage = "posted" \/ (stage = "stored" /\ ~On("post-before-close"))
  /\ IF On("commit-before-store") THEN made' = Nothing /\ UNCHANGED workout ELSE Commit
  /\ RunningBecomes("replied")
  /\ run' = "none" /\ stage' = "talk"
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, removing, answered, access, ask, question, plan, create, events>>

\* A half-made card goes back to the version that the athlete reviewed.
Rollback ==
  IF ws = "staged" /\ On("stop-removes-half-cards")
  THEN /\ ws' = (IF prior THEN "ready" ELSE "none") /\ prior' = FALSE
       /\ IF prior THEN UNCHANGED holder ELSE CardIsOver
  ELSE UNCHANGED <<ws, prior, holder>>

\* Stop, or any failure that is not a refusal. A Stop that fails changes nothing.
StopOrFail ==
  /\ up /\ run # "none" /\ stage = "talk"
  /\ RunningBecomes("stopped")
  /\ run' = "none"
  /\ check' = (check /\ ~On("stop-ends-the-check"))
  /\ Rollback
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, removing, answered, stage, made, access, ask, question, change, oldCheck,
                 rev, okRev, delivery, cards, entry, create, events>>

StoppedBecomes(state) ==
  /\ msg' = [m \in Msgs |-> IF msg[m] = "stopped" THEN state ELSE msg[m]]
  /\ choice' = [q \in Asks |-> IF choice[q] = "stopped" THEN state ELSE choice[q]]

Retry ==
  /\ Open /\ Stopped /\ ai # "none" /\ run = "none"
  /\ StoppedBecomes("again")
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, removing, answered, reply, access, ask, question, plan, workout, create, events>>

RetryByItself ==
  /\ ~On("stopped-waits-for-retry")
  /\ up /\ Stopped /\ AiReady /\ run = "none"
  /\ StoppedBecomes("again")
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, removing, answered, reply, access, ask, question, plan, workout, create, events>>

Discard ==
  /\ Open /\ Stopped
  /\ StoppedBecomes("gone") /\ LeaveTurn
  /\ Tell
  /\ UNCHANGED <<up, saw, stamp, unacked, removing, answered, run, stage, access, ask, question, plan,
                 ws, prior, rev, okRev, delivery, cards, holder, create, events>>

-----------------------------------------------------------------------------
(* Coach Question. The window may be behind, so the coach process checks again. *)

PressOption ==
  /\ Open /\ shown.question # 0 /\ ai # "none"
  /\ IF On("first-answer-counts") THEN QuestionOpen /\ shown.question = ask
                                  ELSE choice[shown.question] = "none"
  /\ question' = "option" /\ choice' = [choice EXCEPT ![shown.question] = "waiting"]
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, ask, plan, workout, create, events>>

\* Skip also takes back an option whose reply has not gone yet. Without it, an
\* option that waits for an AI could never be removed.
PressSkip ==
  /\ Open
  /\ \/ shown.question # 0 /\ shown.question = ask /\ QuestionOpen
        /\ question' = "skip" /\ UNCHANGED <<choice, entry, made>>
     \/ \E q \in Asks :
          /\ On("waiting-option-can-go") /\ choice[q] \in Waits
          /\ choice' = [choice EXCEPT ![q] = "gone"]
          /\ question' = (IF q = ask THEN "skip" ELSE question)
          /\ IF choice[q] = "again" THEN LeaveTurn ELSE UNCHANGED <<entry, made>>
  /\ Tell
  /\ UNCHANGED <<up, talk, run, stage, access, ask, plan,
                 ws, prior, rev, okRev, delivery, cards, holder, create, events>>

-----------------------------------------------------------------------------
(* Plan Change and Plan creation *)

\* Apply or Cancel. With training data that is too old, Apply changes nothing and
\* the same card says why. When the Plan changed first, the card only closes.
DecideChange ==
  /\ Open
  /\ \/ change = "pending" /\ change' \in {"applied", "closed", "paused"}
     \/ change = "paused" /\ change' = "closed"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, check, oldCheck, workout, create, events>>

\* After a sync the same card can be applied, or the Plan changed first.
SyncResumesChange ==
  /\ up /\ change = "paused" /\ change' \in {"pending", "closed"}
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, check, oldCheck, workout, create, events>>

\* The three steps are one step here: they save fields and read nothing from Chat.
CreateOrDiscardDraft ==
  /\ Plans /\ Open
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

NotExpired == On("expired-is-never-sent") => ~Expired

\* The click carries the version on the screen. A second click, or a click on an
\* old version, changes nothing. A card with no account takes the one that is
\* connected now, also when another one was connected before. With no connection
\* the press saves nothing.
SendWorkout ==
  /\ Open /\ shown.rev # 0 /\ NotExpired /\ ws = "ready"
  /\ On("send-names-the-version") => shown.rev = rev
  /\ okRev' = shown.rev /\ ws' = "sending"
  /\ account' = (IF account = "unknown" /\ On("send-takes-the-account") THEN conn ELSE account)
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, delivery, cards, conn, past, entry, create, events>>

\* Before the first write the app reads the day again.
Preflight ==
  /\ up /\ ws = "sending" /\ known = {} /\ \A i \in Items : writes[i] = 0
  /\ \/ rev < MaxRev /\ rev' = rev + 1        \* the day changed, review again
     \/ UNCHANGED rev                         \* no key or no network, nothing was sent
  /\ ws' = "ready" /\ okRev' = 0
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, delivery, cards, holder, entry, create, events>>

Wrote(i) == writes' = [writes EXCEPT ![i] = IF @ < 2 THEN @ + 1 ELSE @]
Confirmed(rest) ==
  /\ known' = known \cup {Next1}
  /\ IF known' = Items THEN ws' = "sent" /\ cards' = cards - 1 /\ CardIsOver
                       ELSE ws' = rest /\ UNCHANGED <<cards, holder>>
Becomes(state) == ws' = state /\ UNCHANGED <<known, cards, holder>>

\* One client reads its account and then writes. So an account that changes
\* between two writes ends the send, and the rest stays on the card.
Write ==
  /\ up /\ ws = "sending" /\ known # Items
  /\ On("send-needs-no-window") \/ link = "current"
  /\ IF OtherAccount /\ On("each-write-checks-the-account")
     THEN Becomes("partial") /\ UNCHANGED writes
     ELSE \/ Wrote(Next1) /\ Confirmed("sending")
          \/ Becomes("partial") /\ UNCHANGED writes      \* refused
          \/ Wrote(Next1) /\ Becomes("unsure")           \* landed, answer lost
          \/ IF On("sent-needs-an-answer")               \* never landed
             THEN Becomes("unsure") /\ UNCHANGED writes
             ELSE Confirmed("sending") /\ UNCHANGED writes
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, unclear, entry, create, events>>

RetryRemaining ==
  /\ Open /\ ws = "partial" /\ NotExpired /\ ws' = "sending"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, delivery, cards, holder, entry, create, events>>

CheckAndTryAgain ==
  /\ Open /\ ws = "unsure" /\ NotExpired
  /\ IF On("probe-before-writing-again") /\ IsThere THEN Confirmed("sending") ELSE Becomes("sending")
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, unclear, writes, entry, create, events>>

\* The coach process also looks by itself, for example after a start. It never
\* writes. When the workout is not there, the card can stay unsure, or offer the rest.
LookForLostAnswer ==
  /\ up /\ ws = "unsure" /\ (On("look-checks-the-account") => ~OtherAccount)
  /\ IF IsThere THEN Confirmed("partial") ELSE Becomes("partial")
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, unclear, writes, entry, create, events>>

CanDismiss == ws \in OpenCard /\ (ws = "unsure" => On("unsure-can-close"))

CancelOrDismiss ==
  /\ Open /\ CanDismiss /\ CloseCard
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, prior, rev, okRev, writes, entry, create, events>>

-----------------------------------------------------------------------------
(* Delete history. The model deletes the range that has everything in it. *)

MessagesWait == \E m \in Msgs : msg[m] \in NotDone
OptionsWait  == \E q \in Asks : choice[q] \in NotDone

DeleteHistory ==
  /\ Open /\ Event /\ run = "none" /\ ws # "sending"
  /\ On("delete-waits-for-messages") => ~MessagesWait
  /\ On("delete-waits-for-options") => ~OptionsWait
  /\ msg' = [m \in Msgs |-> IF msg[m] \in NotDone THEN "erased" ELSE msg[m]]
  /\ choice' = [q \in Asks |-> IF choice[q] \in NotDone THEN "erased" ELSE "none"]
  /\ stamp' = [m \in Msgs |-> 0]
  /\ saw' = [m \in Msgs |-> IF msg[m] = "outbox" THEN saw[m] ELSE 0]
  /\ question' = "none"
  /\ entry' = FALSE
  /\ IF ws \in OpenCard /\ On("delete-closes-workouts")
     THEN ws' = "closed" /\ cards' = cards - 1 /\ CardIsOver
     ELSE ws' = (IF ws \in {"sent", "canceled"} THEN "closed" ELSE ws) /\ UNCHANGED <<cards, holder>>
  /\ change' = (IF change \in {"pending", "paused"} /\ ~On("delete-keeps-plan-change") THEN "none" ELSE change)
  /\ Tell
  /\ UNCHANGED <<up, unacked, removing, answered, reply, access, ask, check, oldCheck,
                 prior, rev, okRev, delivery, create>>

-----------------------------------------------------------------------------
(* Outside events. What only repairs something does not count as an event. *)

\* A new key, sign-in or model. It waits for the running reply, so a reply never
\* changes its AI. The app sees it, so it tries again at once.
AiChanges ==
  /\ up /\ Event /\ run = "none"
  /\ ai' \in {"none", "ok", "bad"} \ {ai}
  /\ held' = FALSE
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, cap, asked, plan, workout, create>>

\* The credit runs out, or the provider takes the key or the model away. Nothing
\* in the app changes.
ProviderStops ==
  /\ up /\ Event /\ run = "none" /\ ai = "ok" /\ ai' = "bad"
  /\ UNCHANGED <<up, talk, reply, cap, held, asked, plan, workout, create, window>>

\* The athlete adds credit on the provider's site. Nothing in the app changes.
ProviderWorksAgain ==
  /\ up /\ ai = "bad" /\ ai' = "ok"
  /\ UNCHANGED <<up, talk, reply, cap, held, asked, plan, workout, create, window, events>>

LimitReached ==
  /\ up /\ Event /\ cap = "no" /\ cap' = "yes"
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, ai, held, asked, plan, workout, create>>

\* The next day comes, or the athlete raises the limit or turns the stop off.
LimitLifts ==
  /\ up /\ cap = "yes" /\ cap' = (IF On("read-the-limit-again") THEN "no" ELSE "lifted")
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, ai, held, asked, plan, workout, create, events>>

\* Also while the Coach makes the card, and while it is being sent.
CardLives == ws \in OpenCard \cup {"staged", "sending"}

DayPasses ==
  /\ up /\ Event /\ CardLives /\ ~past /\ past' = TRUE
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, ws, prior, rev, okRev, delivery, cards, account, conn, entry, create>>

\* Another intervals.icu account, or the first one again. Also between two writes,
\* and while the card has no account.
AccountChanges ==
  /\ up /\ Event /\ CardLives /\ conn' = (IF conn = "first" THEN "second" ELSE "first")
  /\ Tell
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, ws, prior, rev, okRev, delivery, cards, account, past, entry, create>>

\* The app quits or crashes at any point. A write that was on its way can land.
Quit ==
  /\ up /\ Event
  /\ up' = FALSE /\ check' = FALSE
  /\ link' = "closed" /\ shown' = NoWindow
  /\ \/ UNCHANGED writes
     \/ ws = "sending" /\ known # Items /\ ~OtherAccount /\ Wrote(Next1)
  /\ UNCHANGED <<talk, reply, access, asked, change, oldCheck, ws, prior, rev, okRev, known, unclear, cards, holder, entry, create>>

\* What the coach process repairs before it answers the window.
Start ==
  /\ ~up /\ up' = TRUE
  /\ LET stored == stage \in {"stored", "posted"}
         after  == IF stored /\ On("close-stored-turns") THEN "replied"
                   ELSE IF On("quit-means-stopped") THEN "stopped" ELSE "again"
     IN /\ msg' = [m \in Msgs |-> IF msg[m] = "running" THEN after
                                  ELSE IF msg[m] = "waiting" /\ ~On("keep-what-waits") THEN "gone"
                                  ELSE msg[m]]
        /\ made' = (IF stored /\ after = "replied" THEN Nothing ELSE made)
        /\ choice' = [q \in Asks |-> IF choice[q] = "running" THEN after
                                     ELSE IF choice[q] = "waiting" /\ events = 0 THEN "stopped"
                                     ELSE choice[q]]
        /\ entry' = (entry \/ (stored /\ MissingEntry /\ On("start-posts-the-card")))
  /\ run' = "none" /\ stage' = "talk"
  /\ held' = (held /\ ~On("check-the-ai-again"))
  /\ oldCheck' = (oldCheck /\ ~On("close-old-check"))
  /\ IF ws = "sending" THEN ws' = "unsure" /\ UNCHANGED <<prior, holder>> ELSE Rollback
  /\ UNCHANGED <<saw, stamp, unacked, removing, answered, ai, cap, ask, question, check, change,
                 rev, okRev, delivery, cards, create, window, events>>

-----------------------------------------------------------------------------
(* The window *)

OpenWindow ==
  /\ up /\ link = "closed" /\ link' = "current" /\ shown' = Truth
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create, events>>

\* The athlete closes the window, or it loses its connection.
CloseWindow ==
  /\ Open /\ Event /\ link' = "closed" /\ shown' = NoWindow
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create>>

ReadChange ==
  /\ up /\ link = "lagging" /\ link' = "current" /\ shown' = Truth
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create, events>>

LoseChange ==
  /\ up /\ link = "lagging" /\ Event /\ link' = "missed"
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create, shown>>

\* The next tick has a number that does not follow. The window reads the whole
\* state again.
NoticeGap ==
  /\ up /\ link = "missed" /\ On("tick-shows-a-gap") /\ link' = "current"
  /\ shown' = (IF On("count-the-changes") THEN Truth ELSE shown)
  /\ UNCHANGED <<up, talk, reply, access, asked, plan, workout, create, events>>

-----------------------------------------------------------------------------

SenderStarts == StartQueue \/ StartChoice
ReplyEnds    == SaveCards \/ StoreTurn \/ PostCard \/ CloseTurn \/ Refused \/ CheckEnds
WindowReads  == ReadChange \/ NoticeGap

Next ==
  \/ \E m \in Msgs : Send(m) \/ Accept(m) \/ SendAgain(m) \/ Remove(m) \/ RemoveLands(m)
  \/ SenderStarts \/ ReplyEnds \/ CheckAiAgain
  \/ CoachAsks \/ StartCheck \/ CoachApplies \/ CoachChangesDraft
  \/ PrepareWorkout \/ RequestClosesCard \/ ReviseWorkout \/ SecondCard \/ DirectWrite
  \/ StopOrFail \/ Retry \/ RetryByItself \/ Discard
  \/ PressOption \/ PressSkip
  \/ DecideChange \/ SyncResumesChange \/ CreateOrDiscardDraft \/ ApproveDraft
  \/ SendWorkout \/ Preflight \/ Write \/ RetryRemaining \/ CheckAndTryAgain
  \/ LookForLostAnswer \/ CancelOrDismiss
  \/ DeleteHistory
  \/ AiChanges \/ ProviderStops \/ ProviderWorksAgain \/ LimitReached \/ LimitLifts
  \/ DayPasses \/ AccountChanges \/ Quit \/ Start
  \/ OpenWindow \/ CloseWindow \/ LoseChange \/ WindowReads

\* Fair: what the app does by itself. Not fair: what the athlete, the provider
\* and the outside world do.
Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(SenderStarts) /\ WF_vars(ReplyEnds) /\ WF_vars(CheckAiAgain) /\ WF_vars(Write)
  /\ WF_vars(WindowReads) /\ WF_vars(Start)
  /\ WF_vars(\E m \in Msgs : Accept(m)) /\ WF_vars(\E m \in Msgs : SendAgain(m))
  /\ WF_vars(\E m \in Msgs : RemoveLands(m))
  /\ SF_vars(SaveCards)   \* the limits of one reply end it, also after many checks

-----------------------------------------------------------------------------
(* What must always be true. The comment names the spec rules. *)

\* C-002, FR-004: one reply at a time.
OneReplyAtATime ==
  up => /\ (Running # {}) = (run = "queue")
        /\ (\E q \in Asks : choice[q] = "running") = (run = "choice")

\* FR-004, SC-001: each message gets at most one stored reply.
RepliedAtMostOnce == \A m \in Msgs : answered[m] <= 1

\* FR-004: in order.
InOrder == \A a, b \in Msgs :
  (a < b /\ msg[b] \in {"running", "stopped", "again", "replied"}) => msg[a] \notin {"outbox", "waiting"}

\* FR-022, US 4: only the message that was sent as the answer closes the question.
OnlyTheAnswerCloses == question = "message" => \E m \in Msgs : stamp[m] = ask

\* "A message that was already waiting when the question appeared" is not the
\* answer, and neither is a message that saw an older question.
AnswerHadSeenTheQuestion == \A m \in Msgs : stamp[m] # 0 => saw[m] = stamp[m]

\* FR-021, FR-022, "two actions at the same moment": one answer, so one reply.
OneAnswer == \A q \in Asks :
  Cardinality({m \in Msgs : stamp[m] = q}) + (IF choice[q] = "none" THEN 0 ELSE 1) <= 1

\* "Retry does not make a second one".
OneCardPerTurn == \A card \in DOMAIN made : made[card] <= 1

\* FR-017, "Stop during a Plan Change check".
CheckLivesInsideTheReply == check => run # "none" /\ stage = "talk"

\* "Stop while the Coach prepares a workout": no half-finished card.
NoHalfCard == (up /\ ws = "staged") => run # "none"

\* FR-015: a stored reply that announces a card has that card.
StoredReplyHasItsCard == stage \in {"stored", "posted"} => ws # "staged"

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

\* FR-014: neither a card nor its result says "not sent" for a workout that is
\* there. When the app does not know it, it says so.
NotSentIsTrue == ws \in {"partial", "canceled"} =>
  \A i \in Items \ (known \cup unclear) : writes[i] = 0

\* FR-014, ADR-0096: every open card can be closed.
NoDeadEndCard == ws \in OpenCard => CanDismiss

\* FR-037: nothing unanswered is erased.
NothingErasedUnanswered == ~Some({"erased"})

\* FR-006, FR-037: while no reply runs, the athlete can clear everything that
\* stops Delete history, or it is on its way out.
DeleteIsNeverStuck ==
  (Open /\ run = "none" /\ (MessagesWait \/ OptionsWait)) =>
    (Stopped \/ removing # {} \/ ENABLED PressSkip \/ \E m \in Msgs : ENABLED Remove(m))

\* FR-015, FR-037, ADR-0096 decision 8: when its turn is over, a workout that
\* waits, is sent or was decided has its card or its result in the conversation.
NoHiddenWorkout ==
  (up /\ run = "none" /\ ~Some({"stopped", "again"})) => ~MissingEntry

\* FR-035.
OldCheckIsGone == up => ~oldCheck

\* FR-032, US 7.3: the Plan is the draft that the athlete saw.
ApprovedDraftWasShown == draft # "wrong"

\* C-003, C-004: a window that thinks it is current has the versions and ids that its
\* buttons send back: the workout, the question and the draft.
WindowShowsTheTruth == link = "current" => shown = Truth

(* What must be true of every step *)

Restarts(from, to) ==
  \/ \E m \in Msgs : msg[m] = from /\ msg'[m] \in to
  \/ \E q \in Asks : choice[q] = from /\ choice'[q] \in to

\* "App quit during a reply": it does not start again by itself.
QuitNeverRestarts == [][ (~up /\ up') => ~Restarts("running", {"running"} \cup Waits) ]_vars

\* FR-004, FR-006: after a stop or a failure, no reply starts until Retry or Discard.
StoppedHoldsTheQueue == [][ (run = "none" /\ run' # "none") => ~Stopped ]_vars
OnlyRetryRestarts    == [][ Restarts("stopped", {"running"} \cup Waits) => Retry ]_vars

\* FR-003: a message that was removed or discarded never goes.
RemovedStaysRemoved == [][ \A m \in Msgs : msg[m] = "gone" => msg'[m] = "gone" ]_vars

\* FR-003: one Remove takes out one message, also when the AI refused a turn of two.
OneRemoveTakesOne ==
  [][ Cardinality({m \in Msgs : msg[m] # "gone" /\ msg'[m] = "gone"}) > 1 => Discard ]_vars

\* "Retry does not make a second one": a turn that stops, is refused or loses one
\* message is still the same turn, so it knows the cards that it made.
Claimed == Some({"running", "stopped", "again"})
TurnKeepsItsCards ==
  [][ (Claimed /\ Claimed') => \A card \in DOMAIN made : made'[card] >= made[card] ]_vars

\* FR-004, SC-001: what the athlete sent leaves the queue only with a stored reply,
\* or because the athlete took it out.
NothingIsLost ==
  [][ /\ \A m \in Msgs :
           (msg[m] \in NotDone \cup {"outbox"} /\ msg'[m] \notin NotDone \cup {"outbox"}) =>
             \/ msg'[m] = "replied" /\ answered[m] > 0
             \/ Remove(m) \/ RemoveLands(m) \/ Discard
      /\ \A q \in Asks :
           (choice[q] \in NotDone /\ choice'[q] \notin NotDone) =>
             \/ choice'[q] = "replied" /\ stage \in {"stored", "posted"}
             \/ PressSkip \/ Discard ]_vars

\* C-003, C-004, FR-028: the window hears of every change that it draws.
EveryChangeIsTold == [][ (link = "current" /\ Visible' # Visible) => link' # "current" ]_vars

\* FR-018, FR-037: a Plan Change that waits ends only with a press, or when a sync
\* finds another Plan.
PlanChangeWaitsForTheAthlete ==
  [][ (change \in {"pending", "paused"} /\ change' # change) => (DecideChange \/ SyncResumesChange) ]_vars

\* FR-018: only a press applies it.
OnlyAPressApplies == [][ (change # "applied" /\ change' = "applied") => DecideChange ]_vars

\* "The day of a waiting workout passes", "the account changes".
ExpiredIsNeverSent == [][ Expired => ws' # "sending" ]_vars

\* "The account changes", also while a set is being sent. Each write goes to the
\* account that the card had before the write.
OnlyTheRightAccount == [][ (\E i \in Items : writes'[i] > writes[i]) => account = conn ]_vars

\* FR-013, "the day passes", "the account changes": the Coach closes a waiting card
\* only when its day passed, or when nothing of it went to the other account.
CardWaitsForTheAthlete ==
  [][ (ws \in OpenCard /\ ws' = "canceled") =>
        CancelOrDismiss \/ past \/ (OtherAccount /\ known = {} /\ ws # "unsure") ]_vars

\* US 2.1, FR-015: message, reply, card. The entry comes after the turn is stored,
\* or after the athlete took the last message of its turn out.
CardComesAfterItsReply ==
  [][ (~entry /\ entry') =>
        stage = "stored" \/ (run = "none" /\ ~(Some({"stopped", "again"}))') ]_vars

(* What must happen in the end *)

\* FR-004, SC-001, "Window closed": a message or an answer never stays waiting
\* while the AI works, the limit allows it and no reply is stopped.
WaitingGoes ==
  /\ \A m \in Msgs : []<>~(msg[m] \in Waits /\ up /\ AiWorks /\ ~Stopped)
  /\ \A m \in Msgs : []<>~(msg[m] = "outbox" /\ Open)
  /\ []<>~((\E q \in Asks : choice[q] \in Waits) /\ up /\ AiWorks /\ ~Stopped)

\* FR-003: a Remove reaches the coach process, also after a lost answer.
RemoveArrives == []<>~(removing # {} /\ Open)

\* FR-005, FR-017: no reply runs for ever.
EveryReplyEnds == []<>(run = "none")

\* FR-014: Sending… always ends.
EverySendEnds == []<>(ws # "sending")

\* C-003, FR-028: the window catches up, also after a missed change.
WindowCatchesUp == []<>(link \in {"current", "closed"})

=============================================================================
