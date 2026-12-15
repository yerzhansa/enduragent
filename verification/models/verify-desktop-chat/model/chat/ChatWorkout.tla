---------------------------- MODULE ChatWorkout ----------------------------
EXTENDS ChatParts

(*
  The workout card: one Workout Change Set, its writes to intervals.icu, and its
  entry in the conversation. It extends the workout card model of ADR-0096.

  The reply around it is only `turn`. ChatParts.tla says which steps a turn can
  take, and ChatQueue.tla proves it. Here the turn takes any of them at any time.
*)

CONSTANTS
  Items,      \* workouts in one Workout Change Set
  MaxRev      \* how many versions of the workout card there can be

Rules == {
  "stop-removes-half-cards", "commit-before-store", "card-after-the-turn",
  "post-before-close", "start-posts-the-card", "leaving-posts-the-card",
  "one-workout-card", "card-only-writes", "send-names-the-version",
  "send-takes-the-account", "each-write-checks-the-account", "look-checks-the-account",
  "probe-before-writing-again", "sent-needs-an-answer", "dismiss-looks-first",
  "request-keeps-the-card", "send-needs-no-window", "expired-is-never-sent",
  "unsure-can-close", "delete-closes-workouts", "mark-after-send",
  "record-what-is-posted", "choice-names-the-version", "refused-send-keeps-the-choice",
  "tell-every-change", "count-the-changes" }

ASSUME Without \subseteq Rules

VARIABLES
  turn,      \* see TurnStates in ChatParts.tla
  made,      \* this turn already made a set; Retry keeps it
  ws,        \* Workout Change Set, see WorkoutStates
  rev,       \* version of the workout card
  says,      \* what the card, or its result, says of each workout: unsent sent unknown
  writes,    \* how often each workout really was written to intervals.icu
  account,   \* the account that is saved in the card: none yet, or, compared with
             \* the connected one, same or other
  past,      \* the day of the workout passed
  entry,     \* the conversation has the entry of the workout card, or its result
  ride,      \* the Plan ride on the day of workout R, see RideStates
  told,      \* the result of a sent or canceled card is posted; the sender no longer sees the set
  chosenAt   \* the version on which the athlete clicked Replace, or 0

choice == <<ride, told, chosenAt>>
card == <<ws, rev, says, writes, account, past, entry, choice>>
vars == <<window, events, turn, made, card>>

WorkoutStates == {
  "none",      \* no card
  "staged",    \* the Coach prepares it in this reply
  "revised",   \* the Coach prepares a new version, and the reviewed one waits behind it
  "ready",     \* waits for Send
  "sending",   \* saved as sending, writes go out one by one
  "partial",   \* some were not sent, Retry remaining
  "unsure",    \* an answer was lost, Check and try again
  "sent", "canceled",
  "closed" }   \* Delete history closed it

OpenCard == {"ready", "partial", "unsure"}

\* FR-043: the same-day choice for the Plan ride on the day of workout R.
RideStates == {
  "none",       \* the day has no Plan ride
  "alongside",  \* the card keeps both rides (the default)
  "replace",    \* the athlete sent the card with Replace
  "replaced" }  \* the Plan ride is marked Replaced. Nothing deletes it.

\* The workout that replaces the Plan ride. It is written last, so a set can be
\* sent in part without it.
R == CHOOSE i \in Items : \A j \in Items : j <= i

TypeOK ==
  /\ WindowTypeOK /\ shown \in 0..MaxRev
  /\ turn \in TurnStates /\ made \in BOOLEAN
  /\ ws \in WorkoutStates /\ rev \in 0..MaxRev
  /\ says \in [Items -> {"unsent", "sent", "unknown"}]
  /\ writes \in [Items -> 0..2]
  /\ account \in {"none", "same", "other"}
  /\ past \in BOOLEAN /\ entry \in BOOLEAN
  /\ ride \in RideStates /\ told \in BOOLEAN /\ chosenAt \in 0..MaxRev

-----------------------------------------------------------------------------
(* What the rules read *)

Known == {i \in Items : says[i] = "sent"}

\* The card is not for the connected account, or its day passed. Neither is saved
\* as a state: a card for another account works again when the athlete connects
\* the old account. A card with no account is for every account.
Expired == ws \in OpenCard /\ (past \/ account = "other")

\* What a button of the window sends back.
Truth == IF ws = "ready" /\ ~Expired THEN rev ELSE 0

MissingEntry == ~entry /\ ws \in OpenCard \cup {"sending", "sent", "canceled"}

\* What ChatFeed.tla sees of this model.
Workout ==
  CASE ws \in OpenCard \cup {"revised"} -> "open"
    [] ws = "sending" -> "sending"
    [] ws \in {"sent", "canceled"} -> "over"
    [] OTHER -> "none"

Visible == <<turn, ws, rev, says, Expired, entry, ride, told>>

Init ==
  /\ link = "off" /\ shown = 0 /\ events = 0
  /\ turn \in {"none", "talk", "paused"} /\ made = FALSE
  /\ ws = "none" /\ rev = 0
  /\ says = [i \in Items |-> "unsent"] /\ writes = [i \in Items |-> 0]
  /\ account = "same" /\ past = FALSE /\ entry = FALSE /\ ride = "none"
  /\ told = FALSE /\ chosenAt = 0

-----------------------------------------------------------------------------
(* The Coach, inside a reply *)

\* Nothing reads the account and the day of a card that is closed, so the model
\* forgets them to stay small.
CardIsOver == account' = "same" /\ past' = FALSE

Next1 == CHOOSE i \in Items \ Known : \A j \in Items \ Known : i <= j
IsThere == account # "other" /\ writes[Next1] > 0

\* Every card closes in this way. After a lost answer the app looks once. A look
\* with no answer, or with another account connected, leaves the workout unknown.
CloseCard ==
  /\ CardIsOver
  /\ IF ws = "unsure" /\ On("dismiss-looks-first")
     THEN \/ /\ On("look-checks-the-account") => account # "other"
             /\ says' = (IF IsThere THEN [says EXCEPT ![Next1] = "sent"] ELSE says)
             /\ ws' = (IF \A i \in Items : says'[i] = "sent" THEN "sent" ELSE "canceled")
          \/ says' = [says EXCEPT ![Next1] = "unknown"] /\ ws' = "canceled"
     ELSE ws' = "canceled" /\ UNCHANGED says

Talking == Up /\ turn = "talk" /\ ~made

\* A new set takes the connected account, or none when intervals.icu did not answer.
PrepareWorkout ==
  /\ Talking /\ rev < MaxRev
  /\ ws \in {"none", "sent", "canceled", "closed"} \cup (IF On("one-workout-card") THEN {} ELSE OpenCard)
  /\ ws' = "staged" /\ entry' = FALSE
  /\ account' \in {"none", "same"}
  /\ Tell
  /\ UNCHANGED <<events, turn, made, rev, says, writes, past, choice>>

\* A request for a new workout first closes an expired card of which nothing was
\* sent. When something was sent, or may be, the athlete must press Dismiss.
RequestClosesCard ==
  /\ Talking /\ ws \in OpenCard /\ rev < MaxRev
  /\ On("request-keeps-the-card") => (Expired /\ Known = {} /\ ws # "unsure")
  /\ CloseCard
  /\ Tell
  /\ UNCHANGED <<events, turn, made, rev, writes, entry, choice>>

ReviseWorkout ==
  /\ Talking /\ ws = "ready" /\ ~Expired /\ rev < MaxRev
  /\ ws' = "revised"
  /\ Tell
  /\ UNCHANGED <<events, turn, made, rev, says, writes, account, past, entry, choice>>

DirectWrite ==
  /\ ~On("card-only-writes")
  /\ Up /\ turn = "talk"
  /\ \E i \in Items : writes[i] < 2 /\ writes' = [writes EXCEPT ![i] = @ + 1]
  /\ Tell
  /\ UNCHANGED <<events, turn, made, ws, rev, says, account, past, entry, choice>>

-----------------------------------------------------------------------------
(* The steps of the turn, and what each one does with the card *)

Commit ==
  IF ws \in {"staged", "revised"}
  THEN /\ ws' = "ready" /\ rev' = rev + 1
       /\ says' = [i \in Items |-> "unsent"] /\ writes' = [i \in Items |-> 0]
       /\ entry' = (entry \/ ~On("card-after-the-turn"))
       /\ account' \in (IF ws = "revised" /\ account = "none" THEN {"none", "same"} ELSE {account})
       /\ UNCHANGED past
       \* US11.1: a new version shows Add alongside first.
       /\ ride' \in {"none", "alongside"} /\ told' = FALSE /\ chosenAt' = 0
       /\ made' = TRUE
  ELSE UNCHANGED <<card, made>>

\* A half-made card goes back to the version that the athlete reviewed.
Rollback ==
  /\ IF ws \in {"staged", "revised"} /\ On("stop-removes-half-cards")
     THEN /\ ws' = (IF ws = "revised" THEN "ready" ELSE "none")
          /\ IF ws = "revised" THEN UNCHANGED <<account, past>> ELSE CardIsOver
     ELSE UNCHANGED <<ws, account, past>>
  /\ UNCHANGED <<rev, says, writes, entry, made, choice>>

EntryComes ==
  /\ entry' = (entry \/ MissingEntry)
  /\ UNCHANGED <<ws, rev, says, writes, account, past, choice>>

\* Every step that ChatQueue.tla allows, at any moment.
TurnMoves ==
  /\ Up
  /\ \E step \in TurnSteps \cup (IF On("post-before-close") THEN {} ELSE {<<"stored", "none">>}) :
       /\ turn = step[1] /\ turn' = step[2]
       /\ CASE step = <<"talk", "saved">> ->
                 IF On("commit-before-store") THEN Commit ELSE UNCHANGED <<card, made>>
            [] step = <<"talk", "paused">> -> Rollback
            \* A set that the athlete already decided gets its card and its result together.
            [] step = <<"stored", "posted">> -> EntryComes /\ UNCHANGED made
            \* A turn that the athlete leaves has no reply to wait for, so its workout
            \* card gets its entry now.
            [] step = <<"paused", "none">> ->
                 /\ IF On("leaving-posts-the-card") THEN EntryComes ELSE UNCHANGED card
                 /\ made' = FALSE
            [] step[2] = "none" /\ turn # "paused" ->
                 IF On("commit-before-store")
                 THEN UNCHANGED card /\ made' = FALSE
                 ELSE Commit
            [] OTHER -> UNCHANGED <<card, made>>
  /\ Tell
  /\ UNCHANGED events

-----------------------------------------------------------------------------
(* The athlete and the sender of the workouts *)

NotExpired == On("expired-is-never-sent") => ~Expired

\* The click carries the version on the screen. A second click, or a click on an
\* old version, changes nothing. A card with no account takes the one that is
\* connected now, also when another one was connected before. With no connection
\* the press saves nothing.
\* The click also carries the same-day choice. Without mark-after-send, Replace
\* marks the Plan ride at the click.
SendWorkout ==
  /\ Open /\ shown # 0 /\ NotExpired /\ ws = "ready"
  /\ On("send-names-the-version") => shown = rev
  /\ ws' = "sending"
  /\ account' = (IF account = "none" /\ On("send-takes-the-account") THEN "same" ELSE account)
  /\ ride' \in
       IF ride \in {"alongside", "replace"}
       THEN {"alongside", IF On("mark-after-send") THEN "replace" ELSE "replaced"}
       ELSE {ride}
  /\ chosenAt' = (IF ride' \in {"replace", "replaced"} /\ ride # ride' THEN rev ELSE chosenAt)
  /\ UNCHANGED told
  /\ Tell
  /\ UNCHANGED <<events, turn, made, rev, says, writes, past, entry>>

\* Before the first write the app reads the day again.
Preflight ==
  /\ Up /\ ws = "sending" /\ Known = {} /\ \A i \in Items : writes[i] = 0
  /\ \/ rev < MaxRev /\ rev' = rev + 1        \* the day changed, review again
     \/ UNCHANGED rev                         \* no key or no network, nothing was sent
  /\ ws' = "ready"
  \* A new version shows Add alongside again (US11.1).
  /\ ride' = (IF rev' # rev /\ ride = "replace" THEN "alongside" ELSE ride)
  /\ Tell
  /\ UNCHANGED <<events, turn, made, says, writes, account, past, entry, told, chosenAt>>

Wrote(i) == writes' = [writes EXCEPT ![i] = IF @ < 2 THEN @ + 1 ELSE @]
Confirmed(rest) ==
  /\ says' = [says EXCEPT ![Next1] = "sent"]
  /\ IF \A i \in Items : says'[i] = "sent"
     THEN ws' = "sent" /\ CardIsOver
     ELSE ws' = rest /\ UNCHANGED <<account, past>>
Becomes(state) == ws' = state /\ UNCHANGED <<says, account, past>>

\* One client reads its account and then writes. So an account that changes
\* between two writes ends the send, and the rest stays on the card.
Write ==
  /\ Up /\ ws = "sending"
  /\ On("send-needs-no-window") \/ link = "current"
  /\ IF account = "other" /\ On("each-write-checks-the-account")
     THEN Becomes("partial") /\ UNCHANGED writes
     ELSE \/ Wrote(Next1) /\ Confirmed("sending")
          \/ Becomes("partial") /\ UNCHANGED writes      \* refused
          \/ Wrote(Next1) /\ Becomes("unsure")           \* landed, answer lost
          \/ IF On("sent-needs-an-answer")               \* never landed
             THEN Becomes("unsure") /\ UNCHANGED writes
             ELSE Confirmed("sending") /\ UNCHANGED writes
  /\ Tell
  /\ UNCHANGED <<events, turn, made, rev, entry, choice>>

RetryRemaining ==
  /\ Open /\ ws = "partial" /\ NotExpired /\ ws' = "sending"
  /\ Tell
  /\ UNCHANGED <<events, turn, made, rev, says, writes, account, past, entry, choice>>

CheckAndTryAgain ==
  /\ Open /\ ws = "unsure" /\ NotExpired
  /\ IF On("probe-before-writing-again") /\ IsThere THEN Confirmed("sending") ELSE Becomes("sending")
  /\ Tell
  /\ UNCHANGED <<events, turn, made, rev, writes, entry, choice>>

\* The coach process also looks by itself, for example after a start. It never
\* writes. When the workout is not there, the card can stay unsure, or offer the rest.
LookForLostAnswer ==
  /\ Up /\ ws = "unsure" /\ (On("look-checks-the-account") => account # "other")
  /\ IF IsThere THEN Confirmed("partial") ELSE Becomes("partial")
  /\ TellByRule
  /\ UNCHANGED <<events, turn, made, rev, writes, entry, choice>>

CanDismiss == ws \in OpenCard /\ (ws = "unsure" => On("unsure-can-close"))

CancelOrDismiss ==
  /\ Open /\ CanDismiss /\ CloseCard
  /\ Tell
  /\ UNCHANGED <<events, turn, made, rev, writes, entry, choice>>

\* Delete history, for the workout card. ChatFeed.tla has the whole step.
DeleteHistory ==
  /\ Open /\ Event /\ turn = "none" /\ ws # "sending"
  /\ entry' = FALSE
  /\ IF ws \in OpenCard /\ On("delete-closes-workouts")
     THEN ws' = "closed" /\ CardIsOver
     ELSE ws' = (IF ws \in {"sent", "canceled"} THEN "closed" ELSE ws) /\ UNCHANGED <<account, past>>
  /\ Tell
  /\ UNCHANGED <<turn, made, rev, says, writes, choice>>

\* FR-043: the coach process marks the Plan ride once workout R is there, also
\* after a restart, as long as the result of the card is not posted yet.
MarkReplaced ==
  /\ Up /\ ride = "replace" /\ says[R] = "sent" /\ ~told
  /\ ride' = "replaced"
  /\ Tell
  /\ UNCHANGED <<events, turn, made, ws, rev, says, writes, account, past, entry, told, chosenAt>>

\* The coach process posts the result of a decided card. After that the sender
\* never sees the set again, so the mark must come with the post at the latest.
\* Without record-what-is-posted, the post does not record what it posts: only a
\* record that ran on an older snapshot, while R was being written, can mark.
PostResult ==
  /\ Up /\ ws \in {"sent", "canceled"} /\ ~told
  /\ told' = TRUE
  /\ ride' =
       IF On("record-what-is-posted") /\ ride = "replace" /\ says[R] = "sent"
       THEN "replaced" ELSE ride
  /\ Tell
  /\ UNCHANGED <<events, turn, made, ws, rev, says, writes, account, past, entry, chosenAt>>

\* Without choice-names-the-version, a Replace click on an older version is refused,
\* and its choice is still kept and shown on the version the card has now.
StaleReplaceClick ==
  /\ ~On("choice-names-the-version")
  /\ Open /\ ws = "ready" /\ shown \notin {0, rev} /\ ride \in {"alongside", "replace"}
  /\ ride' = "replace" /\ chosenAt' = shown
  /\ Tell
  /\ UNCHANGED <<events, turn, made, ws, rev, says, writes, account, past, entry, told>>

\* Without refused-send-keeps-the-choice, a Send that the coach process refuses,
\* because the card is already sending or was sent in part, still saves its same-day
\* choice. The writes that follow then mark by the refused choice.
RefusedSendClick ==
  /\ ~On("refused-send-keeps-the-choice")
  /\ Open /\ shown # 0 /\ ws \in {"sending", "partial", "unsure"}
  /\ ride \in {"alongside", "replace"}
  /\ ride' \in {"alongside", "replace"} \ {ride}
  /\ chosenAt' = (IF ride' = "replace" THEN rev ELSE chosenAt)
  /\ Tell
  /\ UNCHANGED <<events, turn, made, ws, rev, says, writes, account, past, entry, told>>

-----------------------------------------------------------------------------
(* Outside events *)

\* Also while the Coach makes the card, and while it is being sent.
CardLives == ws \in OpenCard \cup {"staged", "revised", "sending"}

DayPasses ==
  /\ Up /\ Event /\ CardLives /\ ~past /\ past' = TRUE
  /\ Tell
  /\ UNCHANGED <<turn, made, ws, rev, says, writes, account, entry, choice>>

\* Another intervals.icu account, or the first one again. Also between two writes,
\* and while the card has no account: then nothing changes for the card.
AccountChanges ==
  /\ Up /\ Event /\ CardLives
  /\ account' = (CASE account = "same" -> "other" [] account = "other" -> "same" [] OTHER -> "none")
  /\ Tell
  /\ UNCHANGED <<turn, made, ws, rev, says, writes, past, entry, choice>>

\* A write that was on its way can land.
Quit ==
  /\ QuitApp
  /\ \/ UNCHANGED writes
     \/ ws = "sending" /\ account # "other" /\ Wrote(Next1)
  /\ UNCHANGED <<turn, made, ws, rev, says, account, past, entry, choice>>

\* What the coach process repairs before it answers the window.
Start ==
  /\ StartApp
  /\ \E step \in TurnStartSteps : turn = step[1] /\ turn' = step[2]
  /\ IF ws = "sending"
     THEN ws' = "unsure" /\ UNCHANGED <<account, past, rev, says, writes>>
     ELSE IF ws \in {"staged", "revised"} /\ On("stop-removes-half-cards")
     THEN /\ ws' = (IF ws = "revised" THEN "ready" ELSE "none")
          /\ IF ws = "revised" THEN UNCHANGED <<account, past>> ELSE CardIsOver
          /\ UNCHANGED <<rev, says, writes>>
     ELSE UNCHANGED <<ws, account, past, rev, says, writes>>
  /\ entry' = (entry \/ (turn \in {"stored", "posted"} /\ MissingEntry /\ On("start-posts-the-card")))
  /\ made' = (made /\ turn' # "none")
  /\ UNCHANGED choice

-----------------------------------------------------------------------------

Window == WindowMoves(Truth) /\ UNCHANGED <<turn, made, card>>
Reads  == WindowReads(Truth) /\ UNCHANGED <<turn, made, card>>

Next ==
  \/ PrepareWorkout \/ RequestClosesCard \/ ReviseWorkout \/ DirectWrite
  \/ TurnMoves
  \/ SendWorkout \/ Preflight \/ Write \/ RetryRemaining \/ CheckAndTryAgain
  \/ LookForLostAnswer \/ CancelOrDismiss \/ DeleteHistory \/ MarkReplaced \/ PostResult \/ StaleReplaceClick
  \/ RefusedSendClick
  \/ DayPasses \/ AccountChanges \/ Quit \/ Start \/ Window

\* Fair: what the app does by itself.
Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(Write) /\ WF_vars(Start) /\ WF_vars(Reads)

-----------------------------------------------------------------------------
(* What must always be true. The comment names the spec rules. *)

\* "Stop while the Coach prepares a workout": no half-finished card.
NoHalfCard == (Up /\ ws \in {"staged", "revised"}) => ReplyRuns(turn)

\* FR-015: a stored reply that announces a card has that card.
StoredReplyHasItsCard == turn \in {"stored", "posted"} => ws \notin {"staged", "revised"}

\* FR-012, SC-002.
NoDuplicateWrite == \A i \in Items : writes[i] <= 1

\* FR-014, FR-015: a card never says "sent" for a workout that is not there.
SentIsTrue == \A i \in Known : writes[i] > 0

\* FR-014: neither a card nor its result says "not sent" for a workout that is
\* there. When the app does not know it, it says so.
NotSentIsTrue == ws \in {"partial", "canceled"} =>
  \A i \in Items : says[i] = "unsent" => writes[i] = 0

\* FR-014, ADR-0096: every open card can be closed.
NoDeadEndCard == ws \in OpenCard => CanDismiss

\* FR-015, FR-037, ADR-0096 decision 8: when its turn is over, a workout that
\* waits, is sent or was decided has its card or its result in the conversation.
NoHiddenWorkout == (Up /\ turn = "none") => ~MissingEntry

\* C-003, C-004: a window that thinks it is current has the card version that its
\* buttons send back.
WindowShowsTheTruth == link = "current" => shown = Truth

\* US11.3, FR-043: the Plan ride is marked Replaced only after workout R was sent.
ReplacedAfterSend == ride = "replaced" => says[R] = "sent"

\* US11.2, FR-043: once the result of a card is posted, a sent Replace has its mark.
ReplacedWhenPosted == (told /\ says[R] = "sent") => ride # "replace"

\* US11.1: a ready card shows Replace only when the athlete clicked it on this version.
ReplaceWasClickedOnThisVersion == (ws = "ready" /\ ride = "replace") => chosenAt = rev

(* What must be true of every step *)

\* FR-013: at most one workout card. A new one never comes while another one is open.
OneWorkoutCard == [][ ws' = "staged" /\ ws # "staged" => ws \notin OpenCard \cup {"revised", "sending"} ]_vars

\* FR-010, FR-012, SC-002: a write needs a click on the version on the screen. A new
\* version needs a new click.
NoUnreviewedWrite ==
  [][ /\ (ws \notin {"sending", "partial", "unsure"} /\ ws' = "sending") => (shown # 0 /\ shown = rev)
      /\ (\E i \in Items : writes'[i] > writes[i]) => ws = "sending"
      /\ rev' # rev => ws' = "ready" ]_vars

\* "The day of a waiting workout passes", "the account changes".
ExpiredIsNeverSent == [][ Expired => ws' # "sending" ]_vars

\* "The account changes", also while a set is being sent. Each write goes to the
\* account that the card had before the write.
OnlyTheRightAccount == [][ (\E i \in Items : writes'[i] > writes[i]) => account = "same" ]_vars

\* FR-013, "the day passes", "the account changes": the Coach closes a waiting card
\* only when it is expired and nothing of it was sent or is unknown.
CardWaitsForTheAthlete ==
  [][ (ws \in OpenCard /\ ws' = "canceled") =>
        CancelOrDismiss \/ (Expired /\ Known = {} /\ ws # "unsure") ]_vars

\* US 2.1, FR-015: message, reply, card. The entry comes after the turn is stored,
\* or after the athlete took the last message of its turn out.
CardComesAfterItsReply ==
  [][ (~entry /\ entry') => turn = "stored" \/ (turn = "paused" /\ turn' = "none") ]_vars

\* C-003, C-004, FR-028: the window hears of every change that it draws.
EveryChangeIsTold == [][ (link = "current" /\ Visible' # Visible) => link' # "current" ]_vars

\* US11.1, US11.2: the same-day choice changes only with an accepted Send, or with
\* a new version of the card. A refused click changes neither the choice nor the mark.
OnlyASendChangesTheChoice ==
  [][ (ride \in {"alongside", "replace"} /\ ride' \in {"alongside", "replace"} /\ ride' # ride) =>
        (ws = "ready" /\ ws' = "sending") \/ rev' # rev ]_vars

(* The border: what ChatFeed.tla uses from this model *)

\* A card opens only when a reply commits it, and goes away only when the Coach
\* prepares the next one or Delete history takes it.
WorkoutTakesItsSteps ==
  [][ \/ Workout' = Workout
      \/ <<Workout, Workout'>> \in WorkoutSteps
      \/ Workout' = "open" /\ turn = "talk" /\ turn' = "saved"
      \/ Workout = "over" /\ Workout' = "none" /\ turn = "talk" /\ ~entry'
      \/ DeleteHistory /\ Workout # "sending" /\ Workout' = "none" /\ ~entry' ]_vars

(* What must happen in the end *)

\* FR-014: Sending… always ends.
EverySendEnds == []<>(ws # "sending")

=============================================================================
