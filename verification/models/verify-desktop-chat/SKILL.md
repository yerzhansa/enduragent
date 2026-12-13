---
name: verify-desktop-chat
description: Formally verify the design of the rebuilt Desktop Chat (spec 004) with TLC TLA+ models - sending and waiting messages, replies, Coach Questions, Plan Changes, the workout card, Plan creation, Delete history, restart and the window feed. Use before or after changing the coach process chat module, the chat queue, Workout Change Sets in Chat, the Plan Change check inside a reply, Delete history, or the window's chat feed.
---

# Verify Desktop Chat (formal verification)

One model of the whole new Chat, and a small one for a reply that cannot be saved, checked with **TLC (`tla2tools@1.7.4`)**. They prove the design in [`architecture.md`](../../../specs/004-desktop-chat-simplification/architecture.md) before the product code exists. The first one, `DesktopChat.tla`, extends the workout card model of ADR-0096 to the conversation around the card. The small one is `ReplySaving.tla`.

The models describe a design, not code. They have no source fingerprints yet. The build part that adds the coach process chat module must add them, in the way that `verify-desktop-chat-turn-queue` does it.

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

Every configuration has every rule on (`Without = {}`).

- `DesktopChat.cfg` checks what must always be true and what must be true of every step.
- `DesktopChatQuestions.cfg` has the same checks with two questions and no workout, so that a message can hold the id of an older question.
- `DesktopChatProgress.cfg` checks what must happen in the end, for two messages and no workout.
- `DesktopChatCardProgress.cfg` has the same checks for one message and a workout.
- `DesktopChatMixedProgress.cfg` has them for two messages together with a workout. It leaves out questions, Plan Changes and Plan creation.
- `ReplySaving.cfg` checks `ReplySaving.tla`: the AI finished a reply, and the history cannot take it.

Each row names the property and the rules that were taken out to show that it can break. `scripts/check.ts` takes out one rule, runs TLC with only that property, and expects it to break. A property that is not in this table is not checked.

| Property | Plain meaning | Spec 004 | Breaks without |
| --- | --- | --- | --- |
| `OneReplyAtATime` | One sender, one reply | C-002 | `one-reply-at-a-time` |
| `RepliedAtMostOnce` | No message gets two stored replies, also after a lost answer or a restart | FR-004, SC-001 | `accept-once`, `close-stored-turns` |
| `InOrder` | Messages go in the order they were written | FR-004 | `go-in-order` |
| `WaitingGoes` | A waiting message goes by itself when it can, with the window open or closed. It goes also when the AI works again and nothing in the app shows it, and when the daily limit lifts. | FR-004, SC-001 | `check-the-ai-again`, `read-the-limit-again`, `coach-process-sends`, `cards-never-block` |
| `NothingIsLost` | A message, or the answer to a question, leaves the queue only with a stored reply, or because the athlete took it out. Together with `WaitingGoes`, every accepted message reaches the Coach. | FR-002, FR-004, SC-001 | `keep-what-waits` |
| `OneRemoveTakesOne` | One Remove takes out one message, also from a turn of two that the AI refused | FR-003 | `remove-takes-one` |
| `RemovedStaysRemoved` | A removed or discarded message never goes, also when its send arrives after the Remove | FR-003 | `removed-stays-removed` |
| `RemoveArrives` | A Remove reaches the coach process, also after a lost answer | FR-003 | `window-keeps-the-remove` |
| `StoppedHoldsTheQueue` | After a stop or a failure no reply starts until Retry or Discard | FR-004 | `stopped-holds-the-queue` |
| `OnlyRetryRestarts` | A stopped reply goes again only after Retry | FR-006 | `stopped-waits-for-retry` |
| `QuitNeverRestarts` | A reply that a quit stopped does not go again by itself | FR-006, edge case | `quit-means-stopped` |
| `EveryReplyEnds` | No reply runs for ever | FR-005, FR-017 | `check-has-a-limit` |
| `OnlyTheAnswerCloses` | An earlier message never closes the question | FR-022, edge case | `only-the-answer-closes` |
| `AnswerHadSeenTheQuestion` | A message is the answer only if this question was on the screen, not none and not an older one | FR-022, edge case | `answer-names-the-question`, `answer-names-which-question` |
| `OneAnswer` | A question has one answer and one reply | FR-021, FR-022, edge case | `first-answer-counts` |
| `OneCardPerTurn` | Retry makes no second card or question | Edge case | `one-card-per-turn` |
| `TurnKeepsItsCards` | A turn that stops, is refused or loses one message stays the same turn, so it knows the cards that it made | Edge case | `remove-keeps-the-turn`, `retried-turn-goes-first` |
| `CheckLivesInsideTheReply` | Stop ends the Plan Change check, and no card comes later | FR-017, edge case | `stop-ends-the-check` |
| `PlanChangeWaitsForTheAthlete` | A waiting Plan Change ends only with a press, or when a sync finds another Plan | FR-018, FR-037 | `delete-keeps-plan-change` |
| `OnlyAPressApplies` | The Coach never applies a Plan Change itself | FR-018 | `only-a-press-applies` |
| `NoHalfCard` | Stop leaves no half-finished workout card | Edge case | `stop-removes-half-cards` |
| `StoredReplyHasItsCard` | A stored reply that announces a card has it | FR-015 | `commit-before-store` |
| `CardComesAfterItsReply` | The card entry comes after the turn is stored, or after the athlete took out the last message of its turn | US 2.1, FR-015 | `card-after-the-turn` |
| `NoHiddenWorkout` | When its turn is over, a workout that waits, is sent or was decided is in the conversation. This holds after a quit between two saves, after the athlete left the turn, and after Delete history. | FR-015, FR-037 | `post-before-close`, `start-posts-the-card`, `leaving-posts-the-card`, `delete-closes-workouts` |
| `OneWorkoutCard` | At most one workout card waits | FR-013 | `one-workout-card` |
| `NoUnreviewedWrite` | Every write has a click on the version on the screen | FR-010, FR-012, SC-002 | `card-only-writes`, `send-names-the-version` |
| `NoDuplicateWrite` | No workout is written twice | FR-012, SC-002 | `probe-before-writing-again`, `look-checks-the-account` |
| `SentIsTrue` | The card never says sent for a workout that is not there | FR-014 | `sent-needs-an-answer` |
| `NotSentIsTrue` | Neither a card nor its result says "not sent" for a workout that is there. When the app does not know, it says so. | FR-014 | `dismiss-looks-first` |
| `CardWaitsForTheAthlete` | A new request closes a waiting card only when the card is expired and nothing of it was sent or is unknown | FR-013, edge cases | `request-keeps-the-card` |
| `ExpiredIsNeverSent` | A card for a passed day or another account never starts to send | FR-030, edge cases | `expired-is-never-sent` |
| `OnlyTheRightAccount` | Every write goes to the account that the card had before the write. This holds when the account changes between two writes, and when it changes while the card has no account. | Edge case, US 2.9 | `each-write-checks-the-account`, `send-takes-the-account` |
| `NoDeadEndCard` | Every open card can be closed | FR-014 | `unsure-can-close` |
| `EverySendEnds` | "Sending…" always ends | FR-014 | `send-needs-no-window` |
| `NothingErasedUnanswered` | Delete history never erases a message or an option that waits | FR-037 | `delete-waits-for-messages`, `delete-waits-for-options` |
| `DeleteIsNeverStuck` | While a message or an option blocks Delete history, the athlete can clear it | FR-003, FR-006, FR-037 | `waiting-option-can-go` |
| `OldCheckIsGone` | The old answer-box check is closed after the first start | FR-035 | `close-old-check` |
| `ApprovedDraftWasShown` | The Plan is the Draft that was on the screen | FR-032 | `approve-names-the-draft` |
| `WindowShowsTheTruth` | A window that thinks it is current has the card version, the question and the draft that its buttons send back | C-003, C-004 | `count-the-changes` |
| `EveryChangeIsTold` | The window hears of every change of what it draws: messages, the reply, questions, the check, Plan Changes, the workout card, the Draft and the AI | C-003, C-004, FR-028 | `tell-every-change` |
| `WindowCatchesUp` | The window catches up, also after a missed change | C-003, FR-028 | `tick-shows-a-gap` |

### A reply that cannot be saved

`DesktopChat.tla` has slow saves, but no failed save. `ReplySaving.tla` has the steps that this adds: the coach process keeps the reply (`not-saved`), saves it again by itself, and Retry only saves. From a saved reply on, the steps are the same as in `DesktopChat.tla`, so this model has no cards and no questions.

| Property | Plain meaning | Spec 004 | Breaks without |
| --- | --- | --- | --- |
| `SavedAtMostOnce` | The history has a reply at most once, also when the app quits right after the save | FR-004, SC-001 | `forget-after-saving`, `close-saved-turns` |
| `DiscardedIsNeverSaved` | After Discard the reply never comes into the history, and a saved reply cannot be discarded | FR-006 | `one-save-at-a-time`, `save-only-this-turn` |
| `FinishedIsNotAskedAgain` | The AI is not asked again for a reply that it finished. Only a quit loses the reply. | FR-006 | `keep-the-reply`, `retry-only-saves` |
| `LaterMessagesWait` | A later message goes only after the earlier ones are saved or discarded | FR-004 | `unsaved-holds-the-queue`, `send-in-order` |
| `KeptReplyEnds` | A kept reply does not stay for ever. It is saved without a press when the disk has room again. | FR-004 | `save-again-without-a-press` |
| `NextMessageGoes` | When the kept reply is saved or discarded, the next message goes by itself | FR-004 | `saving-wakes-the-queue` |

## What the model leaves out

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
- **Replace of a Plan ride.** FR-043 is Release 2.

## Bounds

| | Messages | Workouts in a set | Card versions | Questions | Outside events in one run |
| --- | ---: | ---: | ---: | ---: | ---: |
| `DesktopChat.cfg` | 2 | 2 | 2 | 1 | 2 |
| `DesktopChatQuestions.cfg` | 2 | – | 0 | 2 | 2 |
| `DesktopChatProgress.cfg` | 2 | – | 0 | 1 | 1 |
| `DesktopChatCardProgress.cfg` | 1 | 1 | 1 | 1 | 1 |
| `DesktopChatMixedProgress.cfg` | 2 | 1 | 1 | 0 | 2 |
| `ReplySaving.cfg` | 3 | – | 0 | 0 | 4 |

An outside event is a quit, a changed AI, an AI that stops working, a reached spend limit, a passed day, a changed account, a lost answer or change, a closed window, or Delete history. In `ReplySaving.cfg` it is a quit or a disk that fills. An event that only repairs does not count: an AI that works again, a limit that lifts, and a disk that has room again. So one run of `DesktopChatProgress.cfg` can reach the limit and lift it again.

What must happen in the end is not checked for two messages together with a workout and a question, a Plan Change or a Draft. The other properties are: `DesktopChat.cfg` has all of them at once.

`DesktopChat.cfg` takes hours with 6 workers and 16 GB. TLC compares states by a hash, so with this many states it can miss one. `architecture.md` section 12 has the results, with the chance of that.

## What it keeps from the ADR-0096 model

| ADR-0096 check | Here |
| --- | --- |
| `ComposerAlwaysReachesCoach` | `WaitingGoes` for the queue. The text box is not in this model. |
| `NoDeadEndCard` (the Plan Change answer box) | The states are gone. `OldCheckIsGone` closes the saved ones. |
| `AtMostOneReviewCard`, `CardOnlyWhenActionable` | `OneWorkoutCard` |
| `NoDuplicateWrite`, `NoUnreviewedWrite` | The same names, counted for each workout |
| `DeleteHistoryLeavesNothingWaiting` | `NoHiddenWorkout` for the workout card. A waiting Plan Change now stays (FR-037), so `PlanChangeWaitsForTheAthlete` checks the opposite. |
| `CustomNeverDeletesPlanRide` | Not here. Replace (FR-043) is Release 2, and its build part must extend this model. |

## When a rule breaks

Read the trace first. If the design allows every step, the design has a bug: change `architecture.md` and the model together. If the design forbids a step, fix the model. Do not weaken a check to make TLC pass.
