---
name: verify-desktop-chat
description: Formally verify the design of the rebuilt Desktop Chat (spec 004) with TLC TLA+ models - sending and waiting messages, replies, Coach Questions, Plan Changes, the workout card, Plan creation, Delete history, restart, the window feed, and Keep, Restore and Remove of a custom workout. Use before or after changing the coach process chat module, the chat queue, Workout Change Sets in Chat, the Plan Change check inside a reply, Delete history, the window's chat feed, or the coach's custom workouts.
---

# Verify Desktop Chat (formal verification)

Three small models of the new Chat, one for a reply that cannot be saved, and one for Keep, Restore and Remove of a custom workout, checked with **TLC (`tla2tools@1.7.4`)**. They prove the design in [`architecture.md`](../../../specs/004-desktop-chat-simplification/architecture.md) before the product code exists. `ChatWorkout.tla` extends the workout card model of ADR-0096. The whole run takes about 5 minutes.

`scripts/facts.ts` ties each rule to the functions that keep it, with a fingerprint of each. `check.ts --facts` names every function that changed since it was read; read it again for its rules, then set its new fingerprint.

Read a broken rule with the pstack `/statechart` skill. `model/chat/view.ts` has the words for it.

## Run

```sh
node verification/models/verify-desktop-chat/scripts/check.ts
```

```sh
node verification/models/verify-desktop-chat/scripts/check.ts --only design
node verification/models/verify-desktop-chat/scripts/check.ts --only delete-waits-for-options --trace
```

It needs Java 11 or newer (`JAVA` can point at it). TLC is downloaded once to `~/.cache/enduragent-verify/`, or set `TLA2TOOLS`.

Exit code `0`: the design holds with every rule on, and each planted fault was caught. Exit code `1`: something else happened.

## What it checks

Each model has a config of the same name, with every rule on (`Without = {}`). Each config checks what must always be true, what must be true of every step, and what must happen in the end.

- `ChatQueue.tla`: messages, the one sender, replies and Coach Questions.
- `ChatWorkout.tla`: the workout card, its writes and its account.
- `ChatFeed.tla`: the window feed, the Plan Change check, Plan Changes, the Draft Plan, and the whole step of Delete history.
- `ReplySaving.tla`: the AI finished a reply, and the history cannot take it.
- `CustomWorkoutActions.tla`: Keep, Restore and Remove of one custom workout in the coach process, when the window gave up on a call and the athlete pressed again.
- `ChatParts.tla` is not a model. It has the window, which each Chat model has whole, and the borders between the models.

### How the models fit together

Each model has the parts of the other models that it reads only in a short form, which can take any step that the border allows. The model that owns the part proves that it takes only those steps. Nothing goes in a circle: ChatWorkout reads ChatQueue, and ChatFeed reads both.

| Short form | In | Owner | The owner proves |
| --- | --- | --- | --- |
| `turn`: none talk saved stored posted paused | ChatWorkout, ChatFeed | ChatQueue | `TurnTakesItsSteps`: only the steps of `TurnSteps` and `TurnStartSteps` |
| `made`: this turn made a workout | ChatWorkout | ChatQueue | `TurnKeepsItsCards`: it never goes back while the turn is open |
| `queue`: empty waits erased | ChatFeed | ChatQueue | Nothing: in ChatFeed it moves freely. `NothingErasedUnanswered` and `DeleteWaitsForTheTurn` hold in ChatQueue. |
| `workout`: none open sending over | ChatFeed | ChatWorkout | `WorkoutTakesItsSteps` |
| `entry`: the card is in the conversation | ChatFeed | ChatWorkout | `CardComesAfterItsReply` and `NoHiddenWorkout` |

ChatFeed assumes that a reply with checks ends (`SF_vars(TurnSaves)`): the limits of one reply end it. ChatQueue proves `EveryReplyEnds` without the check.

Each row names the property and the rules that were taken out to show that it can break. `scripts/check.ts` takes out one rule, runs TLC with only that property, and expects it to break. A property that is not in this table is not checked.

| Property | Model | Plain meaning | Spec 004 | Breaks without |
| --- | --- | --- | --- | --- |
| `OneReplyAtATime` | ChatQueue | One sender, one reply | C-002 | `one-reply-at-a-time` |
| `RepliedAtMostOnce` | ChatQueue | No message gets two stored replies, also after a lost answer or a restart | FR-004, SC-001 | `accept-once`, `close-stored-turns` |
| `InOrder` | ChatQueue | Messages go in the order they were written | FR-004 | `go-in-order` |
| `WaitingGoes` | ChatQueue | A waiting message goes by itself when it can, with the window open or closed. It goes also when the AI works again and nothing in the app shows it, and when the daily limit lifts. | FR-004, SC-001 | `check-the-ai-again`, `read-the-limit-again`, `coach-process-sends`, `cards-never-block` |
| `NothingIsLost` | ChatQueue | A message, or the answer to a question, leaves the queue only with a stored reply, or because the athlete took it out. Together with `WaitingGoes`, every accepted message reaches the Coach. | FR-002, FR-004, SC-001 | `keep-what-waits` |
| `OneRemoveTakesOne` | ChatQueue | One Remove takes out one message, also from a turn of two that the AI refused | FR-003 | `remove-takes-one` |
| `RemovedStaysRemoved` | ChatQueue | A removed or discarded message never goes, also when its send arrives after the Remove | FR-003 | `removed-stays-removed` |
| `RemoveArrives` | ChatQueue | A Remove reaches the coach process, also after a lost answer | FR-003 | `window-keeps-the-remove` |
| `StoppedHoldsTheQueue` | ChatQueue | After a stop or a failure no reply starts until Retry or Discard | FR-004 | `stopped-holds-the-queue` |
| `OnlyRetryRestarts` | ChatQueue | A stopped reply goes again only after Retry | FR-006 | `stopped-waits-for-retry` |
| `QuitNeverRestarts` | ChatQueue | A reply that a quit stopped does not go again by itself | FR-006, edge case | `quit-means-stopped` |
| `EveryReplyEnds` | ChatQueue, ChatFeed | No reply runs for ever | FR-005, FR-017 | `check-has-a-limit` |
| `OnlyTheAnswerCloses` | ChatQueue | An earlier message never closes the question | FR-022, edge case | `only-the-answer-closes` |
| `AnswerHadSeenTheQuestion` | ChatQueue | A message is the answer only if this question was on the screen, not none and not an older one | FR-022, edge case | `answer-names-the-question`, `answer-names-which-question` |
| `OneAnswer` | ChatQueue | A question has one answer and one reply | FR-021, FR-022, edge case | `first-answer-counts` |
| `OneCardPerTurn` | ChatQueue | Retry makes no second card or question | Edge case | `one-card-per-turn` |
| `TurnKeepsItsCards` | ChatQueue | A turn that stops, is refused or loses one message stays the same turn, so it knows the cards that it made | Edge case | `remove-keeps-the-turn`, `retried-turn-goes-first` |
| `CheckLivesInsideTheReply` | ChatFeed | Stop ends the Plan Change check, and no card comes later | FR-017, edge case | `stop-ends-the-check` |
| `PlanChangeWaitsForTheAthlete` | ChatFeed | A waiting Plan Change ends only with a press, or when a sync finds another Plan | FR-018, FR-037 | `delete-keeps-plan-change` |
| `OnlyAPressApplies` | ChatFeed | The Coach never applies a Plan Change itself | FR-018 | `only-a-press-applies` |
| `NoHalfCard` | ChatWorkout | Stop leaves no half-finished workout card | Edge case | `stop-removes-half-cards` |
| `StoredReplyHasItsCard` | ChatWorkout | A stored reply that announces a card has it | FR-015 | `commit-before-store` |
| `CardComesAfterItsReply` | ChatWorkout | The card entry comes after the turn is stored, or after the athlete took out the last message of its turn | US 2.1, FR-015 | `card-after-the-turn` |
| `NoHiddenWorkout` | ChatWorkout | When its turn is over, a workout that waits, is sent or was decided is in the conversation. This holds after a quit between two saves, after the athlete left the turn, and after Delete history. | FR-015, FR-037 | `post-before-close`, `start-posts-the-card`, `leaving-posts-the-card`, `delete-closes-workouts` |
| `OneWorkoutCard` | ChatWorkout | At most one workout card waits | FR-013 | `one-workout-card` |
| `NoUnreviewedWrite` | ChatWorkout | Every write has a click on the version on the screen | FR-010, FR-012, SC-002 | `card-only-writes`, `send-names-the-version` |
| `NoDuplicateWrite` | ChatWorkout | No workout is written twice | FR-012, SC-002 | `probe-before-writing-again`, `look-checks-the-account` |
| `SentIsTrue` | ChatWorkout | The card never says sent for a workout that is not there | FR-014 | `sent-needs-an-answer` |
| `NotSentIsTrue` | ChatWorkout | Neither a card nor its result says "not sent" for a workout that is there. When the app does not know, it says so. | FR-014 | `dismiss-looks-first` |
| `CardWaitsForTheAthlete` | ChatWorkout | A new request closes a waiting card only when the card is expired and nothing of it was sent or is unknown | FR-013, edge cases | `request-keeps-the-card` |
| `ExpiredIsNeverSent` | ChatWorkout | A card for a passed day or another account never starts to send | FR-030, edge cases | `expired-is-never-sent` |
| `OnlyTheRightAccount` | ChatWorkout | Every write goes to the account that the card had before the write. This holds when the account changes between two writes, and when it changes while the card has no account. | Edge case, US 2.9 | `each-write-checks-the-account`, `send-takes-the-account` |
| `NoDeadEndCard` | ChatWorkout | Every open card can be closed | FR-014 | `unsure-can-close` |
| `EverySendEnds` | ChatWorkout | "Sending…" always ends | FR-014 | `send-needs-no-window` |
| `ReplacedAfterSend` | ChatWorkout | Replace marks the Plan ride only after the workout that replaces it was sent. Nothing deletes the Plan ride. | US 11.3, FR-043 | `mark-after-send` |
| `ReplacedWhenPosted` | ChatWorkout | When the result of a sent Replace card is posted, its Plan ride is marked. A post that runs while the last workout is written does not lose the mark. | US 11.2, FR-043 | `record-what-is-posted` |
| `ReplaceWasClickedOnThisVersion` | ChatWorkout | A ready card shows Replace only when the athlete clicked it on this version. A refused click on an older version does not carry over. | US 11.1 | `choice-names-the-version` |
| `OnlyASendChangesTheChoice` | ChatWorkout | The same-day choice changes only with an accepted Send or a new version. A Send that is refused while the card sends, or was sent in part, changes neither the choice nor the mark. | US 11.1, US 11.2, FR-043 | `refused-send-keeps-the-choice` |
| `NothingErasedUnanswered` | ChatQueue | Delete history never erases a message or an option that waits | FR-037 | `delete-waits-for-messages`, `delete-waits-for-options` |
| `DeleteIsNeverStuck` | ChatQueue | While a message or an option blocks Delete history, the athlete can clear it | FR-003, FR-006, FR-037 | `waiting-option-can-go` |
| `OldCheckIsGone` | ChatFeed | The old answer-box check is closed after the first start | FR-035 | `close-old-check` |
| `ApprovedDraftWasShown` | ChatFeed | The Plan is the Draft that was on the screen | FR-032 | `approve-names-the-draft` |
| `WindowShowsTheTruth` | ChatQueue, ChatWorkout, ChatFeed | A window that thinks it is current has the card version, the question and the draft that its buttons send back | C-003, C-004 | `count-the-changes` |
| `EveryChangeIsTold` | ChatQueue, ChatWorkout, ChatFeed | The window hears of every change of what it draws: messages, the reply, questions, the check, Plan Changes, the workout card, the Draft and the AI | C-003, C-004, FR-028 | `tell-every-change` |
| `WindowCatchesUp` | ChatFeed | The window catches up, also after a missed change | C-003, FR-028 | `tick-shows-a-gap` |
| `TurnTakesItsSteps` | ChatQueue | The border: the reply takes only the steps that ChatWorkout and ChatFeed allow | – | `stopped-holds-the-queue` |
| `DeleteWaitsForTheTurn` | ChatQueue | The border: Delete history comes only when no turn is open | FR-037 | `delete-waits-for-messages` |
| `WorkoutTakesItsSteps` | ChatWorkout | The border: the workout card takes only the steps that ChatFeed allows | – | `one-workout-card` |
| `DeleteIsWhole` | ChatFeed | The whole Delete history, over all parts, erases nothing that waits and hides no workout | FR-037 | `delete-waits-for-messages`, `delete-closes-workouts` |

### A reply that cannot be saved

`ChatQueue.tla` has slow saves, but no failed save. `ReplySaving.tla` has the steps that this adds: the coach process keeps the reply (`not-saved`), saves it again by itself, and Retry only saves. From a saved reply on, the steps are the same as in `ChatQueue.tla`, so this model has no cards and no questions.

It also has a reply that was cut off before its end (`CutOff`). Its written part goes into the history as a try that did not finish. When that save fails, the part is lost: it is not kept in memory, so it never becomes `kept`, and Retry asks the AI again. The claim keeps how the reply ended (`ended`), and `truth` is how it really ended.

The note that the Coach saves during a reply (`SaveNote`) is here too, and not in `ChatQueue.tla`: with it, that model did not finish in 5 minutes. Nothing is lost by that. `ChatQueue.tla` lets every running reply be refused or stop, with or without a note, and in both cases the turn keeps its place in the queue.

| Property | Plain meaning | Spec 004 | Breaks without |
| --- | --- | --- | --- |
| `SavedAtMostOnce` | The history has a reply at most once, also when the app quits right after the save | FR-004, SC-001 | `forget-after-saving`, `close-saved-turns` |
| `DiscardedIsNeverSaved` | After Discard the reply never comes into the history, and a saved reply cannot be discarded | FR-006 | `one-save-at-a-time`, `save-only-this-turn` |
| `FinishedIsNotAskedAgain` | The AI is not asked again for a reply that it finished. Only a quit loses the reply. | FR-006 | `keep-the-reply`, `retry-only-saves` |
| `LaterMessagesWait` | A later message goes only after the earlier ones are saved or discarded | FR-004 | `unsaved-holds-the-queue`, `send-in-order` |
| `OnlyAFinishedReplyIsSaved` | The written part of a cut reply never comes into the history as the answer | Issue 516 | `part-is-no-reply` |
| `EndIsTrue` | What the window says after a restart about how the reply ended is how the last try ended. When the app closed during the reply, it says nothing of an end. | Issue 516 | `new-try-forgets-the-end` |
| `NothingIsSavedTwice` | A new try of a turn does not save the same note as an earlier try again, because the claim keeps the note and the app compares each save with the notes of earlier tries. This is true after Retry, after the AI refused the turn, and after a restart. When a step fails, a tool call of that step never starts, so the try that the engine starts by itself does not save the note again. It holds for the same words only. | Issue 519 | `same-note-is-not-written`, `claim-keeps-the-note`, `restart-keeps-the-note`, `failed-step-starts-nothing` |
| `NewFactIsWritten` | A finished reply has no new fact that the app did not write. After Retry the app writes every save that is not the same note. It never drops one because the AI calls it old. | Issue 631 | `write-every-other-save` |
| `KeptReplyEnds` | A kept reply does not stay for ever. It is saved without a press when the disk has room again. | FR-004 | `save-again-without-a-press` |
| `NextMessageGoes` | When the kept reply is saved or discarded, the next message goes by itself | FR-004 | `saving-wakes-the-queue` |

### Keep, Restore and Remove of a custom workout

The window gives up on a call after 30 seconds and offers Keep and Restore again with the same seen, while the coach process still finishes the first call. Each call reads intervals.icu and the ledger, checks, and then writes. `createCustomWorkouts` runs one call per workout at a time. Each button is pressed at most once, and any read or write can fail.

| Property | Plain meaning | Spec 004 | Breaks without |
| --- | --- | --- | --- |
| `KeepOrRestoreNotBoth` | Keep and Restore are opposite answers to the same seen, so at most one applies | FR-042 | `one-action-at-a-time` |
| `WritesWhatItChecked` | Nothing changes what a call checked before the call writes | FR-042 | `one-action-at-a-time` |
| `LedgerMatchesIntervals` | After a write, once no call runs, the ledger and intervals.icu agree: no changed mark comes back, and a removed workout leaves no ledger entry | FR-041, FR-042 | `one-action-at-a-time` |
| `EveryPressIsAnswered` | Every press gets its answer, also after another call for the workout failed | FR-042 | `free-the-workout-on-failure` |

It leaves out a write that lands while its answer is lost, an edit in intervals.icu from another device between a check and its write (the intervals.icu API has no conditional write), and a second press with the newer seen of a changed answer. Tests cover them.

## What the model leaves out

- **How a reply ends for each AI.** Which answer counts as cut, empty or failed is in `reply-end-on-every-route.test.ts`.
- **A tool that still runs when its try ends.** The model has only calls of a step that failed. A tool of a whole step that is still running when a time limit ends the try is not in it.
- **A note without its claim.** The model saves the note and its line in the claim in one step. When the app quits between the two, or the claim cannot be written, Retry can save the note again.
- **A message that counts as sent.** A note counts as an answer of the AI, so a refusal after it is a failure that waits for Retry, and the message counts as sent one time. `ReplySaving.tla` has the rule for a refusal: only a try that saved nothing goes again by itself. `ChatQueue.tla` has both ends of a refused reply, but not the rule. The count of sent messages is in no model. `reply-after-a-saved-note.test.ts` has it.
- **A note on a full disk.** The memory is on the same disk, so the model saves no note while the disk is full.
- **The old note in other words.** The app cannot tell it from a new fact, so it writes it, and the note can stand twice. That is an accepted exception to issue 519, and the model does not count it. The request of a new try names the saved notes, so that the AI does not save them again, but nothing here depends on it.
- **What the same note is.** The model knows the same note from any other save. In the code it has the same kind and the same words, after a clean-up of spaces, capital letters, the Unicode form and a full stop at the end. An event also has the same date and type, and an event that was kept without one of them is another note. `saved-notes.test.ts` checks each.
- **The same note twice in one try.** The app compares only with notes of earlier tries. The memory itself leaves out a line that it has already. The model has at most one save of the note in one try.
- **A failure and a Stop are one end.** `ended` has `stopped` for both. `desktop-chat-sender.test.ts` checks each word that the claim keeps.
- **The text box.** The model has no text box, so it does not check that it stays on (FR-001, FR-002, C-005). It checks only that a card never stops the queue. `coach-chat-composer.test.tsx` checks the text box.
- **How fast a fix of the AI is seen.** The model has one step for all the ways to check again: the window gets the focus, a sign-in ends, or 30 minutes pass. Only the last one always comes. The start of the coach process is in the model. Tests check each way.
- **A Remove that comes too late.** With no connection, the reply can start before the coach process hears of the Remove. Then the message was sent, and the window shows it again.
- **The words of the Coach.** Whether a request is for the same workout or a different one, and whether the athlete agreed to replace a card, is the Coach's judgement (FR-013). The coach eval covers it (SC-008).
- **Kinds of workout change.** Create, change and delete use one state machine.
- **The range of Delete history.** The model deletes the range that has everything in it. A test must cover a range that does not reach the card or the question.
- **Files and Plan creation steps.** They save fields and read nothing from Chat.
- **The old conversations that still move.** A card entry that waits for the end of the move needs a test.
- **A new card after an expired one.** The model checks when a request may close the old card. That the request then makes the new card needs a test (T061).
- **The look in the calendar takes no time.** A quit during the look of **Dismiss** leaves the card unsure.
- **A Send with no connection.** It saves no account, so in the model nothing happens.
- **A very late write.** After a lost answer, the model assumes that the write landed or never will before the app trusts a look that finds nothing. This is so for **Check and try again**, for the look of **Dismiss** and for the look at a start. The wait of 60 seconds after a write with no answer, also after a restart, must make it true. The model has no clock, so tests must check the wait. A write that lands after more than 60 seconds is not covered. In the same way, a write that was already on its way when the account changed counts as sent before the change.
- **Time.** "Within 2 seconds" (FR-028) needs a test.
- **More than one Plan ride.** The model has one Plan ride, on the day of the last workout of the set. The code marks each Plan ride on its own, when the workout on its day was sent.

## Bounds

| | Messages | Workouts in a set | Card versions | Questions | Outside events in one run |
| --- | ---: | ---: | ---: | ---: | ---: |
| `ChatQueue.cfg` | 2 | – | – | 2 | 2 |
| `ChatWorkout.cfg` | – | 2 | 2 | – | 4 |
| `ChatFeed.cfg` | – | – | – | – | 4 |
| `ReplySaving.cfg` | 3 | – | 0 | 0 | 4 |
| `CustomWorkoutActions.cfg` | – | – | – | – | 3 |

An outside event is a quit, a changed AI, an AI that stops working, a reached spend limit, a passed day, a changed account, a lost answer or change, a closed window, or Delete history. In `ReplySaving.cfg` it is a quit, a disk that fills, a refusal of the AI or a step that fails. An event that only repairs does not count: an AI that works again, a limit that lifts, and a disk that has room again. So one run of `ChatQueue.cfg` can reach the limit and lift it again. A short form in ChatWorkout and ChatFeed moves without an event. `CustomWorkoutActions.cfg` has one workout and three presses (Keep, Restore and Remove), and each press can fail once.

No model has more than 15 variables or 3 million states. `ChatWorkout.tla` has 15: the same-day choice (`ride`), the posted result (`told`) and the version of the Replace click (`chosenAt`) are the last three. `architecture.md` section 12 has the results.

## What it keeps from the ADR-0096 model

| ADR-0096 check | Here |
| --- | --- |
| `ComposerAlwaysReachesCoach` | `WaitingGoes` for the queue. The text box is not in this model. |
| `NoDeadEndCard` (the Plan Change answer box) | The states are gone. `OldCheckIsGone` closes the saved ones. |
| `AtMostOneReviewCard`, `CardOnlyWhenActionable` | `OneWorkoutCard` |
| `NoDuplicateWrite`, `NoUnreviewedWrite` | The same names, counted for each workout |
| `DeleteHistoryLeavesNothingWaiting` | `NoHiddenWorkout` for the workout card. A waiting Plan Change now stays (FR-037), so `PlanChangeWaitsForTheAthlete` checks the opposite. |
| `CustomNeverDeletesPlanRide` | `ReplacedAfterSend`. Replace only marks the Plan ride, and no step of the model writes it. |

## When a rule breaks

Read the trace first. If the design allows every step, the design has a bug: change `architecture.md` and the model together. If the design forbids a step, fix the model. Do not weaken a check to make TLC pass.
