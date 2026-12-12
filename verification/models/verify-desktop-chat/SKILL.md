---
name: verify-desktop-chat
description: Formally verify the design of the rebuilt Desktop Chat (spec 004) with one TLC TLA+ model - sending and waiting messages, replies, Coach Questions, Plan Changes, the workout card, Plan creation, Delete history, restart and the window feed. Use before or after changing the coach process chat module, the chat queue, Workout Change Sets in Chat, the Plan Change check inside a reply, Delete history, or the window's chat feed.
---

# Verify Desktop Chat (formal verification)

One model of the whole new Chat, checked with **TLC (`tla2tools@1.7.4`)**. It proves the design in [`architecture.md`](../../../specs/004-desktop-chat-simplification/architecture.md) before the product code exists. It extends the workout card model of ADR-0096 to the conversation around the card.

The model describes a design, not code. It has no source fingerprints yet. The build part that adds the coach process chat module must add them, in the way that `verify-desktop-chat-turn-queue` does it.

Read a broken rule with the pstack `/statechart` skill. `model/chat/view.ts` has the words for it.

## Run

```sh
node verification/models/verify-desktop-chat/scripts/check.ts
```

```sh
node verification/models/verify-desktop-chat/scripts/check.ts --only design
node verification/models/verify-desktop-chat/scripts/check.ts --only delete-waits --trace
```

It needs Java 11 or newer (`JAVA` can point at it). TLC is downloaded once to `~/.cache/enduragent-verify/`, or set `TLA2TOOLS`.

Exit code `0`: the design holds with every rule on, and each planted fault was caught. Exit code `1`: something else happened.

## What it checks

`DesktopChat.cfg` has every rule on and checks what must always be true. `DesktopChatProgress.cfg` has every rule on and checks what must happen in the end, with smaller bounds, because TLC keeps the whole graph for that.

| Rule checked | Plain meaning | Spec 004 |
| --- | --- | --- |
| `TextBoxNeverLocks` | The athlete can always send the next message | FR-001, FR-002, C-005 |
| `OneReplyAtATime` | One sender, one reply | C-002 |
| `RepliedAtMostOnce` | No message gets two replies, also after a lost answer or a restart | FR-004, SC-001 |
| `InOrder` | Messages go in the order they were written | FR-004 |
| `WaitingGoes` | A waiting message goes by itself when it can, with the window open or closed | FR-004, SC-001 |
| `QuitNeverRestarts` | A reply that a quit stopped waits for Retry or Discard | FR-006, edge case |
| `EveryReplyEnds` | No reply runs for ever | FR-005, FR-017 |
| `OnlyTheAnswerCloses` | An earlier message never closes the question | FR-022, edge case |
| `AnswerHadSeenTheQuestion` | A message is the answer only if the question was on the screen | FR-022, edge case |
| `OneAnswer` | A question has one answer and one reply | FR-021, FR-022, edge case |
| `OneCardPerTurn` | Retry makes no second card or question | Edge case |
| `CheckLivesInsideTheReply` | Stop ends the Plan Change check, and no card comes later | FR-017, edge case |
| `PlanChangeWaitsForTheAthlete` | Only a decision or a changed Plan ends a waiting Plan Change | FR-018, FR-037 |
| `NoHalfCard` | Stop leaves no half-finished workout card | Edge case |
| `StoredReplyHasItsCard` | A stored reply that announces a card has it | FR-015 |
| `OneWorkoutCard` | At most one workout card waits | FR-013 |
| `NoUnreviewedWrite` | Every write has a click on the version on the screen | FR-010, FR-012, SC-002 |
| `NoDuplicateWrite` | No workout is written twice | FR-012, SC-002 |
| `SentIsTrue` | The card never says sent for a workout that is not there | FR-014 |
| `ExpiredIsNeverSent` | A card for a passed day or another account is only dismissed | FR-030, edge cases |
| `NoDeadEndCard` | Every open card can be closed | FR-014 |
| `EverySendEnds` | "Sending…" always ends | FR-014 |
| `NothingErasedUnanswered` | Delete history never erases a message that waits | FR-037 |
| `DeleteIsNeverStuck` | While a message or an option blocks Delete history, the athlete can clear it | FR-003, FR-006, FR-037 |
| `NoHiddenWorkout` | No workout waits or is sent after its card was deleted | FR-037 |
| `OldCheckIsGone` | The old answer-box check is closed after the first start | FR-035 |
| `ApprovedDraftWasShown` | The Plan is the Draft that was on the screen | FR-032 |
| `WindowShowsTheTruth` | A window that thinks it is current is current | C-003, C-004 |
| `WindowCatchesUp` | The window catches up, also after a missed change | C-003, FR-028 |

## Planted faults

`scripts/check.ts` takes one design rule out, runs TLC, and expects the named check to break.

| Rule taken out | Must break |
| --- | --- |
| `accept-once`, `close-stored-turns` | `RepliedAtMostOnce` |
| `answer-names-the-question` | `AnswerHadSeenTheQuestion` |
| `one-reply-at-a-time` | `OneReplyAtATime` |
| `go-in-order` | `InOrder` |
| `quit-means-stopped` | `QuitNeverRestarts` |
| `hold-ends-with-its-cause`, `coach-process-sends` | `WaitingGoes` |
| `cards-never-block` | `TextBoxNeverLocks`, `WaitingGoes` |
| `only-the-answer-closes` | `OnlyTheAnswerCloses` |
| `first-answer-counts` | `OneAnswer` |
| `waiting-option-can-go` | `DeleteIsNeverStuck` |
| `one-card-per-turn` | `OneCardPerTurn` |
| `stop-ends-the-check` | `CheckLivesInsideTheReply` |
| `stop-removes-half-cards` | `NoHalfCard` |
| `commit-before-store` | `StoredReplyHasItsCard` |
| `one-workout-card` | `OneWorkoutCard` |
| `card-only-writes`, `send-names-the-version` | `NoUnreviewedWrite` |
| `probe-before-writing-again` | `NoDuplicateWrite` |
| `expired-is-never-sent` | `ExpiredIsNeverSent` |
| `unsure-can-close` | `NoDeadEndCard` |
| `delete-waits` | `NothingErasedUnanswered` |
| `delete-closes-workouts` | `NoHiddenWorkout` |
| `delete-keeps-plan-change` | `PlanChangeWaitsForTheAthlete` |
| `close-old-check` | `OldCheckIsGone` |
| `count-the-changes` | `WindowShowsTheTruth` |
| `approve-names-the-draft` | `ApprovedDraftWasShown` |

## What the model leaves out

- **The words of the Coach.** Whether a request is for the same workout or a different one, and whether the athlete agreed to replace a card, is the Coach's judgement (FR-013). The coach eval covers it (SC-008).
- **Kinds of workout change.** Create, change and delete use one state machine.
- **The range of Delete history.** The model deletes the range that has everything in it. A test must cover a range that does not reach the card or the question.
- **Files and Plan creation steps.** They save fields and read nothing from Chat.
- **A very late write.** After a lost answer, the model assumes that the write landed or never will before the athlete presses **Check and try again**. No probe can rule out a write that arrives after it.
- **Time.** "Within 2 seconds" (FR-028) needs a test.
- **Replace of a Plan ride.** FR-043 is Release 2.

## Bounds

| | Messages | Workouts in a set | Card versions | Outside events in one run |
| --- | ---: | ---: | ---: | ---: |
| `DesktopChat.cfg` | 2 | 2 | 2 | 2 |
| `DesktopChatProgress.cfg` | 2 | 1 | 1 | 1 |

An outside event is a quit, a changed AI, a changed spend limit, a passed day or changed account, a lost answer or change, a closed window, or Delete history. The whole run takes about half an hour. A run with one rule out takes seconds.

## What it keeps from the ADR-0096 model

| ADR-0096 check | Here |
| --- | --- |
| `ComposerAlwaysReachesCoach` | `TextBoxNeverLocks`, `WaitingGoes` |
| `NoDeadEndCard` (the Plan Change answer box) | The states are gone. `OldCheckIsGone` closes the saved ones. |
| `AtMostOneReviewCard`, `CardOnlyWhenActionable` | `OneWorkoutCard` |
| `NoDuplicateWrite`, `NoUnreviewedWrite` | The same names, counted for each workout |
| `DeleteHistoryLeavesNothingWaiting` | `NoHiddenWorkout` for the workout card. A waiting Plan Change now stays (FR-037), so `PlanChangeWaitsForTheAthlete` checks the opposite. |
| `CustomNeverDeletesPlanRide` | Not here. Replace (FR-043) is Release 2, and its build part must extend this model. |

## When a rule breaks

Read the trace first. If the design allows every step, the design has a bug: change `architecture.md` and the model together. If the design forbids a step, fix the model. Do not weaken a check to make TLC pass.
