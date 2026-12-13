# Implementation Plan: Desktop Chat simplification

**Branch**: `epic/desktop-chat-simplification` | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)

**Input**: [spec.md](spec.md), [architecture.md](architecture.md), [carry-over.md](carry-over.md). The spec wins over this plan. This plan wins over the architecture.

**Status**: Waiting for its review. No product code is written.

## Summary

The coach process gets a small module that owns the Chat: one sender, one feed to the window, one request for every action. The window gets a new Chat. The old Chat is then deleted.

The work has 12 parts for Release 1 and 3 parts for Release 2. Each part is one pull request into the epic branch of its release. A test switch keeps the old Chat as the default until part I, so the branch works after every part. [tasks.md](tasks.md) has the tasks.

## Technical Context

**Language**: TypeScript 6, Node 24, React in Electron.
**Parts of the repository**: `packages/engine`, `packages/core`, `packages/coach`, `packages/coach-contract`, `packages/coach-client`, `apps/desktop`, `apps/desktop-renderer`.
**Storage**: the stores that exist. SQLite for the conversation and the Plan. JSON files for the chat queue and the Workout Change Sets.
**Testing**: Vitest for units and integrations, Playwright for the real Electron app, TLC for the model.
**Platforms**: macOS and Windows. The Linux CI jobs run the same app.
**Speed**: a new card shows within 2 seconds. With 10,000 messages, the newest show within 1 second after the coach process is ready.
**Limits**: 800 lines for each file. The total has no limit. The code follows the rules of the spec ([Quality of the code](spec.md#quality-of-the-code)).
**Unknown until tested**: what intervals.icu does when two writes with one `uid` arrive at the same moment. See [answer 1](#1-can-intervalsicu-stop-a-duplicate).

## Rules check

This repository has no separate constitution. Its rules are in `AGENTS.md`. The plan follows them:

| Rule | How this plan follows it |
| --- | --- |
| One pull request, one concern, one squash commit | Each part has one goal. Part F is the largest and is split into commits that can be read one by one. |
| The umbrella pull request is merged with a merge commit, and only with the maintainer's approval | #1511 stays a draft until part L, and the umbrella of Release 2 until part O. No part targets `main`. |
| Before and after videos for a change that the athlete sees | Steps 5 and 6 of "What every part does", and part L |
| A changeset with a `User-facing:` line | One for each release, in parts I and O. Parts behind the switch change nothing for the athlete. |
| No new entry in the code-quality baseline | Part A makes room in the frozen files first. New files have no entry. |
| An epic branch starts from `origin/main` | Release 1 does. Release 2 starts from the Release 1 epic branch, because the maintainer wants no pause between them. See [Release 2 starts without a pause](#release-2-starts-without-a-pause). |
| No real athlete data in fixtures | Made-up content, dates in 1998, `check:fixture-privacy` |
| Finish English text before translating | Part F writes the final English text. Part L translates. |
| Workflow files need the maintainer's approval | No part changes a workflow file. See [answer 2](#2-which-ci-checks-run-on-the-epic-branch). |

The start of Release 2 is the one exception, and the maintainer decided it. So there is no complexity table.

## Services and stores

```mermaid
flowchart LR
  subgraph W[Window · apps/desktop-renderer]
    UI[ui/coach-chat] --> CS[coach-chat: feed, actions]
    CS --> LS[(localStorage<br/>outbox)]
  end
  subgraph M[Main process · apps/desktop]
    MB[bridge: timeline pages,<br/>files, feedback]
  end
  subgraph P[Coach process · packages/coach]
    RPC[daemon/chat-rpc.ts] --> ACT[desktop-chat/actions.ts]
    ACT --> SND[sender.ts]
    SND --> ENG[packages/engine<br/>one reply slot]
    ACT --> WC[workout-card.ts]
    ENG --> WC
    ENG --> PCR[plan-change-in-reply.ts]
    FEED[feed.ts, state.ts, waiting.ts]
    Q[(chat queue file v4)]
    TL[(SQLite: conversation, cards)]
    PL[(SQLite: Plan, Plan Change)]
    WS[(workout-change-sets/desktop)]
    SND --- Q
    ENG --- TL
    PCR --- PL
    WC --- WS
    Q & TL & PL & WS --> FEED
  end
  CS -- "chat.act" --> RPC
  FEED -- "chat.watch" --> CS
  UI --> MB
  ENG --> AI[AI provider]
  WC -- "after Send" --> I[intervals.icu]
  PL -- "after approval" --> I
  MB -- "Feedback form" --> FB[Feedback mailbox]
  ENG --> EV[Usage events]
```

## Project structure

```text
specs/004-desktop-chat-simplification/
├── spec.md  carry-over.md  architecture.md  plan.md  tasks.md
packages/coach-contract/src/desktop-chat.ts, chat-rpc.ts
packages/coach/src/desktop-chat/
├── wire.ts  ports.ts  engine-ports.ts  new-chat-switch.ts (until part I)
├── feed.ts  state.ts  waiting.ts
├── sender.ts  actions.ts  start.ts  history-guard.ts
└── workout-card.ts  plan-change-in-reply.ts
apps/desktop-renderer/src/
├── coach-chat/            control code
├── ui/coach-chat/         screen parts
├── state/coach-chat-slice.ts
└── ui/feedback/, feedback/
```

**Structure decision**: the new window code has its own folders, and keeps them. The names in the first architecture, such as `ui/chat/ChatView.tsx`, exist today, so both Chats could not be on one branch.

## Answers to the open questions

### 1. Can intervals.icu stop a duplicate?

**Yes for a late write, as far as its API documentation says. The live test must confirm it.**

- `POST /api/v1/athlete/{id}/events` has the option `upsertOnUid`: "Update event with matching uid instead of creating a new one". Sources: the API documentation at <https://intervals.icu/api/v1/docs>, and the same text in the types of `intervals-icu-api` 0.4.0, which this repository uses.
- The app does not use it today. `write()` in `packages/core/src/workout-change-sets/calendar.ts` creates an event with an `externalId` and no `uid`.
- Part D gives each new workout a fixed `uid` and creates it with `upsertOnUid: true`. If the first write arrives after the second one, intervals.icu updates the same event.
- A change and a delete name an event id, so they cannot make a second workout.
- The documentation does not say three things: that a `uid` from the app is stored, what happens when two requests arrive at the same moment, and what happens after the athlete deleted the event. So the app still looks first before it writes again, and still waits for the first request to end or time out.
- Looking first has a bug today. `recoverRecords()` in `packages/core/src/workout-change-sets/service.ts` finds the event by its external id, and then also wants the same duration, load and steps. intervals.icu may fill these in, so a workout that was sent looks lost. Part D changes the rule for Chat: one event with the external id or the `uid` means sent. The fakes return what they got, so no test shows this bug today. The new fakes of part D fill in these fields. The terminal and the npm bot keep their rule (C-008).
- A late first write can also undo an edit that the athlete made in intervals.icu in those seconds, or bring back a deleted workout. It cannot make two.
- The live duplicate check (`tools/live-checks/workout-duplicate.ts`) writes one `uid` two times, first in turn and then at the same moment, and expects one event. **It runs before part D is merged**, and it needs the maintainer's yes. If it fails, part D is not merged until the maintainer decides if the small risk is acceptable for FR-012.

### 2. Which CI checks run on the epic branch?

**All CI jobs run. Nothing forces them to pass.**

`.github/workflows/ci.yml` runs on pull requests to `main`, `desktop` and `epic/**`. Pull request #1136 had an epic branch as its base, and every job ran there, also macOS, Windows, the packaged app and the end-to-end tests.

| Not covered by CI on a part's pull request | How the part proves it |
| --- | --- |
| No ruleset protects the epic branch, so a red pull request can be merged | The coordinator merges only after `gh pr checks <number>` shows every job as passed |
| In `pnpm check`, only the build, the package checks and the types can fail the job. The other checks run through `tools/run-warn-only.ts` and only warn. | The part runs the strict checks below and puts the output in its pull request |
| The TLC models do not run in CI | Parts B and I run the check of the source fingerprints. Part L runs the whole model. |
| The paid coach eval runs only by hand | Part L |
| Design match, videos, the live intervals.icu test | Part L |
| The job `desktop-integration-linux` runs seven named files. A new file there needs a workflow change. | Parts keep those seven file names. New tests go in the folders that CI already runs. |
| A push to the epic branch starts no CI by itself | The umbrella pull request of the release (#1511 for Release 1) runs CI after each merge |

The strict checks:

```sh
export BASE_SHA="$(git merge-base origin/epic/desktop-chat-simplification HEAD)"
for check in lint check:trademarks check:fixture-privacy check:registry-isolation \
  check:changeset-userfacing check:contract-deps check:package-deps check:kernel-discipline \
  check:renderer-imports check:reference-discipline check:test-determinism check:ts-only \
  check:tracked-ignored check:ui-tokens check:codex-schema check:bundled-markdown-eol \
  check:verification-catalog i18n:check check:catalogs check:ui-copy check:code-quality; do
  pnpm -s "$check" || echo "FAILED $check"
done
```

`check:code-quality` already fails on `main`, for the length of `apps/desktop/src/main/index.ts`, `packages/coach-contract/src/rpc.ts` and `packages/coach/src/composition.ts`. Part A fixes the last two. No part may touch the first one until `main` fixes it.

### 3. How do the old and the new Chat live side by side?

**One test switch chooses the whole Chat, in the window and in the coach process. The old Chat is the default until part I.**

- The switch is the environment variable `ENDURAGENT_NEW_CHAT=1`. The coach process inherits it. The window gets it through `additionalArguments`, in the way that it gets the first day of the week today.
- With the switch off, nothing changes: the old window sends the messages, the Coach has its tools of today, and the Plan Change check runs after the reply. The feed answers nobody, and the new sender does not run. So there are never two senders.
- The window and the coach process each read the variable, and the app can join a coach process that it did not start. So the coach process decides. With the switch on, it refuses the queue and question requests of the old window. With it off, it refuses `chat.watch` and `chat.act`. The new window then stops with a clear error. `new-chat-switch.test.ts` has both cases.
- With the switch on, the new window, the new sender, the workout card tools and the check inside the reply are all on. One switch for all of them means that no mixed state exists.
- The new files have their own folders, so the old files do not change until part I.
- The end-to-end tests choose the new Chat with `newChat: true`. A test moves to the new Chat when the part that builds its behavior is done. The [table below](#existing-tests) says which part moves which test.
- Part I deletes the switch and the old Chat in one pull request. `one-chat.test.ts` fails if the name of the switch, an old file or an old request is still there.
- They can never ship together. Releases come from `main`. Only #1511 brings this branch to `main`. It stays a draft until part L, and part L needs `one-chat.test.ts`.

## Build parts

```mermaid
flowchart LR
  subgraph G1[Group 1]
    A[A · Contract, feed, room]
    C[C · Tools for each chat]
    J[J · Feedback form]
  end
  subgraph G2[Group 2]
    B[B · Sender, questions, delete]
    D[D · Workout set]
    E[E · Plan Change check]
  end
  F[F · Window base]
  subgraph G4[Group 4]
    G[G · Cards and files]
    K[K · Workout card]
    H[H · Plan creation]
  end
  I[I · Remove the old Chat]
  L[L · Translations, checks]
  G1 --> G2
  B --> F
  F --> G4
  D --> K
  E --> G
  G4 --> I --> L
  L -- "the agents' work is done" --> M[M · Release 2: coach process] --> N[N · Release 2: Calendar] --> O[O · Release 2: checks]
```

Release 1 is A to L. Release 2 is M to O. Nothing in A to L needs M to O.

A part starts when every part that points to it is merged. The groups show what can run at the same time. F needs only B, so it can start while D and E still run.

The parts differ from the first split in the architecture:

- A, C and J run first. They can be written at the same time, but C is merged before A, because A connects the two port types that C adds. A also makes room in the frozen files, and C makes the place in the engine that D and E use. So B, D and E can then run at the same time without a shared file.
- B comes after C, because both change `coach-agent.ts`.
- The workout card in the window is its own part, K. G would be too large with it, and K waits only for D and F.
- Translations and the release checks are part L, after the English text is final.

| Part | Needs | Runs with |
| --- | --- | --- |
| A | – | C, J |
| C | – | A, J |
| J | – | A, C |
| B | A, C, J | D, E |
| D | A, C, J | B, E |
| E | A, C | B, D |
| F | B | D, E |
| G | E, F | K, H |
| K | D, F | G, H |
| H | F | G, K |
| I | G, K, H, J | – |
| L | I | – |
| M | The agents' work of L | – |
| N | M | – |
| O | N | – |

### Release 2 starts without a pause

Part M starts as soon as the agents' work of part L is done. That is every task of part L that does not have the word **Operator**. Release 1 can still wait for the maintainer then: the paid eval, the live test, the privacy page, the deploy of the usage events Worker, or the approval.

- Release 2 has its own epic branch, `epic/desktop-calendar-workouts`. It is cut from `epic/desktop-chat-simplification`. Parts M, N and O branch from it and merge into it.
- Its umbrella pull request is a draft from the start. Its base is `epic/desktop-chat-simplification`, so it shows only the changes of Release 2, and the CI runs.
- A fix to Release 1 goes to the Release 1 branch first. The coordinator then merges that branch into the Release 2 branch.
- Right before #1511 is merged, the coordinator changes the base of the Release 2 umbrella to `main`, and then merges #1511. GitHub deletes a merged branch by itself in this repository, so in this order it cannot close the Release 2 umbrella. After that, the coordinator merges `origin/main` into the Release 2 branch.
- Release 2 cannot get into Release 1, because nothing is merged from the Release 2 branch into the Release 1 branch.
- The maintainer still approves each merge to `main` and each release by itself.

### Where the old code says one thing twice

The total size has no limit, but the spec wants one copy of everything. These places are doubled today. The new files must not copy that:

| Place | What to do | Part |
| --- | --- | --- |
| `WeekStep.tsx` and `chip-popovers.tsx` draw the same three controls (hours, days, longest ride) on the same `week-form.ts` | One set of controls | H |
| `AnsweredRow` in `parts.tsx` and `AnswerRow` in `DraftCard.tsx` are nearly the same row | One row | H |
| Day names and durations in `plan-creation/text.ts` | Use the Calendar's text helpers | H |
| `PlanReference.tsx` and `PlanCards.tsx` both write one line for a workout | One function for the line | G, because it owns both files |

`coach-chat-size.test.ts` checks two things in CI from part F on: no Chat file has more than 800 lines, and none has an entry in `tools/code-quality-baseline.json`.

### What every part does

1. Branch from the latest `epic/desktop-chat-simplification`. Open a draft pull request into that branch. Parts M, N and O use `epic/desktop-calendar-workouts` for both, and for `BASE_SHA` in the strict checks.
2. Write the tests of the part first, and keep the output of the failing run. For a Keep row, this is the proof that SC-005 needs. A test that something does **not** happen must first show that it could happen: the tool was called, the card is there, or the same step then works.
3. Change only the files that the part owns. If another file must change, stop and tell the coordinator. Fingerprints of the older models can be out of date until part I, which reads the changed functions again.
4. Run the tests of the part, `pnpm check`, the strict checks and `pnpm test`. Put the output in the pull request.
5. Ask an agent that did not write the part to review the diff. The review also checks each rule of the spec's [Quality of the code](spec.md#quality-of-the-code). Each finding is a P0, P1 or P2. Parts with a screen also check each flow in the real app, in a hidden window with the switch on, compare the boards, and attach a video.
6. The coordinator merges with a squash after every CI job passed. **From part F on:** when the review has no P0 and no P1, the coordinator merges at once when CI is green. P2 findings go to the maintainer's local backlog, and they get no extra round. A P0 or a P1 is fixed first, and the reviewer checks the fix.

The folder `verification/models/verify-desktop-chat/` has its own review now. The tasks of parts B, I and M that change it start only after the fixes of that review are merged. The names of the model rules in the parts below follow the model's table as it is then.

The coordinator merges `origin/main` into the epic branch before each group starts, and checks for changes to the old Chat: `git log <last merge>..origin/main -- apps/desktop-renderer/src/chat apps/desktop-renderer/src/ui/chat`. Each fix found there gets a row in `carry-over.md` and a test in the part that owns the behavior. Until #1511 is merged, Release 2 gets `main` through the Release 1 branch.

### Part A: contract, feed and room

- **Goal**: the coach process can tell a client the whole state of the Chat and every change. The frozen files have room. Later parts each have their own files.
- **Owns**: `packages/coach-contract/src/{desktop-chat,chat-rpc,rpc}.ts`, `packages/coach-client/src/{client,call-timeouts}.ts`, `packages/coach/src/daemon/{rpc-server,chat-rpc}.ts`, `packages/coach/src/composition.ts`, `packages/coach/src/serve.ts`, all first versions in `packages/coach/src/desktop-chat/`, `packages/coach-contract/src/coach-card.ts`, `packages/coach/src/coach-timeline/{cards,card-records,card-lines,sqlite-conversation-store}.ts`, one line in the old `apps/desktop-renderer/src/ui/chat/CoachCards.tsx`, `apps/desktop/src/main/{new-chat-argument,security,platform-copy}.ts`, `apps/desktop-renderer/src/platform-copy.ts`, `packages/coach/tests/fixtures/old-desktop-home/`.
- **Deletes**: nothing.
- **Boards**: none. `B09` and `B13` use its data.
- **Model rules**: `WindowShowsTheTruth`, `EveryChangeIsTold`, `WindowCatchesUp`.
- **Gives to later parts**: the workout card type and its results for D and K; the place of each card after its reply for D, E, F and G; the close cases of Delete history for B and D; the ports with the translator, the Plan Change preview and the cards for D and E.
- **Spec ids**: US5.1, US5.4, US6.1, US6.4, US6.5, FR-003, FR-015, FR-025, FR-028, FR-030, FR-035, FR-036, FR-037, SC-004, SC-006, D-012, D-015, C-001, C-002, C-003, C-005, C-006.
- **Tests**: `packages/coach-contract/tests/`: `desktop-chat-contract.test.ts`; `packages/coach-client/tests/`: `chat-watch.test.ts`; `apps/desktop/tests/`: `new-chat-switch.test.ts`; `packages/coach/tests/`: `desktop-chat-card-entries.test.ts`, `desktop-chat-feed.test.ts`, `desktop-chat-background.test.ts`, `desktop-chat-state.test.ts`, `desktop-chat-plan.test.ts`, `desktop-chat-waiting.test.ts`, `desktop-chat-server.test.ts`, `desktop-chat-tool-mode.test.ts`, `daemon-rpc-failures.test.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: start the coach process with the switch on, open `chat.watch` from `desktop-chat-feed.test.ts`, and see one state and then numbered changes. Start it with the switch off, and see the old end-to-end tests pass with no change. `wc -l` shows `rpc.ts` at 1,939 or fewer and `composition.ts` at 1,681 or fewer.

### Part C: tools and rules for each chat

- **Goal**: the engine picks the workout tools, the rules text and the template hash for each chat, from one mode. Nothing uses a new mode yet, so every chat works as today.
- **Owns**: `packages/engine/src/agent/{coach-agent,coach-tool-assembly,coach-tool-sets,system-prompt,turn-context,plan-creation-tool}.ts`, `packages/engine/src/{host-ports,workout-change-sets}.ts`, `packages/sport-cycling/src/workout-change-set-tool.ts`, `tools/coach-eval/desktop-cases.ts`, `tools/coach-eval/desktop-eval.ts`, `tools/coach-eval/desktop-run.ts`.
- **Deletes**: the sentence that says "with /plan".
- **Boards**: none.
- **Model rules**: the tool half of `NoUnreviewedWrite` (planted fault `card-only-writes`).
- **Spec ids**: US2.1, US2.8, US2.10, EC-05, FR-008, FR-010, FR-011, FR-013, FR-017, FR-019, SC-008, D-001, D-017, C-008.
- **Tests**: `packages/engine/tests/`: `workout-tool-mode.test.ts`, `chat-prompt-by-tool-mode.test.ts`, `turn-context-reply.test.ts`, `review-card-reply.test.ts`; `packages/sport-cycling/tests/`: `requested-duration.test.ts`; `tools/coach-eval/`: `desktop-cases.test.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: `workout-tool-mode.test.ts` lists the tool names for each mode. The list of `review-card` has no name from `replacesTools` in `packages/sport-cycling/src/workout-change-set-tool.ts`. The prompt golden tests of Telegram and the command line change only in the `/plan` sentence.

### Part J: Feedback form

- **Goal**: a Feedback button in the sidebar opens a form that sends a note to the authors.
- **Owns**: `apps/desktop-renderer/src/ui/feedback/`, `apps/desktop-renderer/src/feedback/`, `apps/desktop-renderer/src/ui/sidebar/`, the `feedback.` texts in `packages/i18n/catalogs/en.json`, `packages/i18n/src/unshipped-flags.json`, the feedback section of `guides/privacy.md`.
- **Deletes**: nothing. The `/feedback` command of the old Chat goes in part I.
- **Boards**: `B73`, `B74`, `D09`, `N10`.
- **Model rules**: none.
- **Spec ids**: US9.1, US9.2, US9.3, EC-16, FR-034, FR-047, D-014.
- **Tests**: `apps/desktop-renderer/tests/`: `feedback-form.test.tsx`; `apps/desktop/tests/e2e/`: `feedback-form.spec.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: send a note to a fake mailbox that accepts it, then to one that fails, and see the note stay. The fields on the wire are the same as before.

### Part B: queue, sender, questions and Delete history

- **Goal**: the coach process sends waiting messages, stops, retries, discards, answers questions and deletes history, with no window open.
- **Owns**: `packages/core/src/agent/{chat-queue-store,chat-queue-record,conversation-store,transcript-store}.ts`, `packages/engine/src/{index,chat-queue-runner,chat-queue-hold,host-ports}.ts`, `packages/engine/src/agent/{coach-agent,coach-decisions,coach-decision-tool}.ts`, `packages/coach-contract/src/{coach-decision,coach-timeline}.ts`, `packages/coach/src/desktop-chat/{sender,actions,start}.ts`, `packages/coach/src/coach-timeline/` without the three card files, the two old window files that read an answer, `apps/desktop-renderer/src/settings/conversation-history-controller.ts`, `apps/desktop-renderer/src/ui/settings/ConversationHistory.tsx`, the texts of the five reasons in `en.json`, `verification/models/verify-desktop-chat/scripts/`.
- **Deletes**: nothing yet. The old path stays for the old window.
- **Boards**: `B71`.
- **Model rules**: `OneReplyAtATime`, `RepliedAtMostOnce`, `InOrder`, `WaitingGoes`, `NothingIsLost`, `OneRemoveTakesOne`, `TurnKeepsItsCards`, `RemovedStaysRemoved`, `RemoveArrives`, `QuitNeverRestarts`, `StoppedHoldsTheQueue`, `OnlyRetryRestarts`, `EveryReplyEnds`, `OnlyTheAnswerCloses`, `AnswerHadSeenTheQuestion`, `OneAnswer`, `NothingErasedUnanswered`, `DeleteIsNeverStuck`, `OldCheckIsGone`.
- **Waits for nothing from D**: `packages/coach/tests/helpers/workout-close-cases.ts` from part A describes what a close must do. B proves Delete history with a fake set that passes these cases. D proves that the real set passes the same cases. `coach-chat-delete-history.spec.ts` in part I then proves both together in the app.
- **Takes out code that is there twice**: in `packages/engine/src/index.ts`, where `runQueue` builds the same `response` two times, and in `packages/engine/src/agent/coach-agent.ts`, which calls `createErrorEvent` two times with the same fields.
- **Watch out**: usage events for a reply are recorded only for calls that go through `withUsageTurnRecorder` in `packages/coach/src/serve.ts`. The sender does not come through there, so it must run inside the same recorder. A click on an option does not count as `message_sent`, as today. Its reply counts as `coach_reply_finished`, because it is an ordinary turn now.
- **Already connected by part A** in `wire.ts`: the feed sends the first state only after `startDesktopChat` ends, and then the sender wakes. The sender and the actions get the workout card module: `press` for its buttons and `turnEnded` after a turn is stored or discarded.
- **Fills in the state**: `running` gives the whole `messages` of the reply, with their text and files, because they are no longer in `waiting`. When an option waits in the queue, `optionId` of the question comes from that item. `startDesktopChat` must not fail: the feed sends nothing before it ends.
- **Signals** (architecture section 2): after each save of the queue file give `rest`; while a reply runs give `reply` at its start, at each new text and activity, and at its end; after a send empties the draft give `composer`. `ports.ts` names what the feed reads from the sender: `running` and `stopReason`. The sender can listen for `rest` to wake at midnight and after a new key or limit.
- **Changes a test of part A**: after a quit during a reply, the state shows the claimed message as waiting, because nothing closes the old claim yet. The expected state of `reply-running` in `desktop-chat-state.test.ts` says so. When `start.ts` closes the claim, the message is stopped with the reason `app-closed`, and B changes that expectation.
- **Spec ids**: US1.1, US1.2, US1.3, US1.4, US1.5, US1.8, US1.9, US1.10, US3.5, US4.1, US4.2, US4.4, US4.5, US5.4, US5.5, US5.6, US5.7, EC-01, EC-02, EC-03, EC-06, EC-08, EC-09, EC-10, EC-11, EC-14, FR-002, FR-003, FR-004, FR-005, FR-006, FR-008, FR-021, FR-022, FR-035, FR-037, SC-001, SC-004, D-001, D-002, D-006, D-008, D-013, C-002, C-005, #1261, #1281, #1395, #1457, #1458, #1473, #1475, #1489.
- **Tests**: `packages/core/tests/`: `chat-queue-v4.test.ts`; `packages/coach/tests/`: `desktop-chat-sender.test.ts`, `desktop-chat-actions.test.ts`, `desktop-chat-question.test.ts`, `desktop-chat-start.test.ts`, `desktop-chat-delete-history.test.ts`, `desktop-chat-turn-size.test.ts`, `desktop-chat-check-in-queue.test.ts`; `apps/desktop-renderer/tests/`: `delete-history-reasons.test.tsx`; `verification/models/verify-desktop-chat/scripts/`: `check.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: in `desktop-chat-sender.test.ts`, send three messages with no window, stop the second, quit, start again, press Retry, and see each message answered once and in order.

### Part D: workout set in the coach process

- **Goal**: the Coach prepares a workout for a card, and only a press on Send writes it.
- **Owns**: `packages/core/src/workout-change-sets/`, `packages/engine/src/agent/workout-preparation.ts`, the attempt id in `packages/engine/src/workout-change-sets.ts` (after part C), the new calendar fake in `packages/core/tests/helpers/`, `tools/live-checks/`, `packages/coach/src/desktop-chat/workout-card.ts`, `packages/coach-contract/src/usage-events.ts`, the event rows in `guides/privacy.md`.
- **Deletes**: nothing. Telegram and the terminal keep their way to approve.
- **Boards**: none. It gives the data for `B20` to `B24`.
- **Model rules**: `NoHalfCard`, `StoredReplyHasItsCard`, `CardComesAfterItsReply`, `OneWorkoutCard`, `NoUnreviewedWrite`, `NoDuplicateWrite`, `SentIsTrue`, `ExpiredIsNeverSent`, `OnlyTheRightAccount`, `NoDeadEndCard`, `EverySendEnds`, `NoHiddenWorkout`.
- **Events**: the coach process sends its own events through `createDesktopDaemonUsage` (`packages/core/src/usage-events/desktop.ts`). The list in `apps/desktop/src/main/usage-events-contract.ts` is only for events that the window records, so it does not change.
- **Watch out**: the desktop coach process has no workout set at all today. `openWorkoutChangeSets` is used only by the npm package (`packages/core/src/run-binary.ts`). In the desktop Chat of today, the Coach writes workouts with no question. This part is the first wiring.
- **Already connected by part A**: `createWorkoutCard` is made once, before the engine. It gets a function that returns the Chat ports, which works only after the Chat is open, so call it when a port is used. Add `workoutPreparation` to its `enginePorts`. Until then `desktop` has no workout write tool with the switch on.
- **Fills in the state**: the note `day-changed` names the workouts that are new on that day in `newOnDay` (board B23, 3f). Each workout of a result has its `change`, so a deleted workout is not told as sent.
- **Signals** (architecture section 2): after each save of the set give `rest`. The card entry gives its own signal. When `everything` comes, read `ports.migration()`, because the signal also comes at each start and after Delete history. Act on the end of the move only when the state is `done` or `empty`.
- **Spec ids**: US2.1, US2.2, US2.3, US2.4, US2.6, US2.7, US2.8, US2.9, US2.10, US5.4, EC-04, EC-06, EC-07, EC-12, EC-13, EC-14, EC-15, FR-010, FR-011, FR-012, FR-013, FR-014, FR-015, FR-019, FR-030, FR-046, SC-002, D-017, C-008.
- **Tests**: `packages/core/tests/`: `workout-change-sets-desktop.test.ts`, `usage-events-workout-review.test.ts`; `packages/coach/tests/`: `desktop-chat-workout-card.test.ts`, `desktop-chat-workout-failures.test.ts`, `desktop-chat-tools.test.ts`, `desktop-chat-workout-close.test.ts`; `tools/live-checks/`: `workout-duplicate.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: `desktop-chat-workout-failures.test.ts` has one test for each failure of SC-002, and counts the writes in a fake calendar that fills in steps, load and duration. The result of the live duplicate check is in the pull request. Without it, D is not merged.

### Part E: Plan Change check in the reply

- **Goal**: the Coach checks a Plan change during its reply, and answers in words when it is unclear or not possible.
- **Owns**: `packages/engine/src/intent-translation.ts`, `packages/engine/src/agent/plan-change-request-tool.ts`, `packages/coach/src/{plan-change-operations,plan-change-preview,plan-change-read,plan-change-translator,plan-library-operations}.ts`, `packages/coach/src/daemon/plan-library-rpc.ts`, `packages/coach/src/desktop-chat/{plan-change-in-reply,plan-change-request,plan}.ts`, `packages/coach-contract/src/planning-read.ts`, and the lines of the new request in `packages/coach-contract/src/rpc.ts`, `packages/coach-client/src/call-timeouts.ts`, `packages/coach/src/daemon/rpc-server.ts` and `packages/coach/src/composition.ts`.
- **Deletes**: nothing yet. `runCheck` goes in part I.
- **Boards**: none. It gives the data for `B30` and `B31`.
- **Model rules**: `OneCardPerTurn`, `CheckLivesInsideTheReply`, `PlanChangeWaitsForTheAthlete`.
- **Already connected by part A**: add `planChangeInReply` to the `enginePorts` of `createPlanChangeInReply`. It gets the same function for the Chat ports as part D.
- **Signals** (architecture section 2): after the check in the reply made or changed a Plan Change, give `rest`. Without it the card shows only at the next activity of the reply or at a tick. The id of the preview command is `replyCommandId(turnId)` from `packages/coach/src/desktop-chat/waiting.ts`, which gives the card its place.
- **No second set of operations**: the port `planChangeInReply` is `createPlanChangePreview` (`packages/coach/src/plan-change-preview.ts`), the part of `plan-change-operations.ts` with no state. It has no `ready()` and no list of running checks, so a check in a reply cannot end a typed check that still runs. Only the old Chat starts typed checks. While one runs, or a Plan Change waits, a reply gets `one-at-a-time`. If the old Chat starts one during the check of the reply, it keeps its check and the reply makes no card. A typed check that ended and waits for the athlete's confirmation does not block a reply, and the card of the reply clears it.
- **The athlete's own words**: the AI gives only the number of the athlete's last messages that belong to the request, 1 to 3. `packages/coach/src/desktop-chat/plan-change-request.ts` takes them from the saved conversation, with the Coach's words between them for the checker (architecture section 5). A clicked option gets a reply with tools only with part B, which saves the `decision-answered` record first, with the turn id as its `continuationId`. The check finds the click by that id.
- **Saves once**: the check of the reply looks again for a waiting change and saves the new one in the same transaction, after the AI answered. A Stop, or a failure of the reply, before the end of that transaction leaves nothing.
- **Adds a request that reads one Plan Change by its id**, `plan_change.read`, with its full list of workouts. It answers `found` with the change, or `gone` for an id that is unknown, belongs to an ended Plan, or was deleted with the history. The state has only one line for a decided change, so **See what changed** in part G needs this request.
- **Makes `plan.list` lighter, only with the switch on**: `changes` then has only the waiting Plan Change, in full, and `decided` has one line for each decided one. With the switch off the answer is the same as before, byte for byte, so it can still be over 1 MiB there. The content of a stored Plan Change never changes, so `packages/coach/src/plan-change-read.ts` reads each decided one once, in short form, and remembers it. It reads the waiting one, and the newest applied one for Undo, at each look. One look with 60 large changes took about 650 ms of CPU. Now the first look takes about 75 ms, and each next one 3 ms. The target with 300 large changes: the first look after a start under 400 ms, because it happens once, and each later look under 20 ms. Measured: 230 to 350 ms, then 3 to 10 ms.
- **Who reads `plan.list`**, and what each reader needs with the switch on:

  | Reader | Needs | With the switch on |
  | --- | --- | --- |
  | Chat state: `desktop-chat/plan.ts`, `waiting.ts` | the waiting change in full, one line for each decided one | uses `decided` |
  | Calendar: `calendar/life-happened.ts`, `life-happened-controller.ts`, `coach-change-controller.ts`, `wiring.ts`, `ui/calendar/{LifeHappenedCard,LifeHappenedConfirms,KeepingEasyBanner}.tsx` | only the waiting change, with its kept edits | the same |
  | Plan details and ending a Plan: `ui/calendar/PlanDetailsSheet.tsx` | nothing from `plan.list`; its changes come from `plan.calendar` | the same |
  | Activity review: `activity-review/wiring.ts` | if a change waits | the same |
  | Plan store: `state/{plan-slice,chat-slice}.ts`, `plan/library-refresh.ts` | if a change waits, the Plan and the setup | the same |
  | Plan setup: `chat/plan-creation-flow.ts`, `ui/chat/plan-creation/chrome.tsx` | the Plan and the setup, no changes | the same |
  | Usage events: `usage-events/rpc-tap.ts` | the size and the kind of a change that waited before the athlete decided it | the same |
  | Old Chat: `chat/{controller,controller-helpers}.ts`, `ui/chat/{ChatView,ConversationTimeline,PlanChangeCards}.tsx`, `plan/supporting-events.ts` | its cards of decided changes, in full | **shows only the waiting one** until part F puts the new Chat in its place. With the switch off it keeps all |

  `apps/desktop-renderer/tests/plan-list-short-decided.test.tsx` gives each reader outside the old Chat both forms and expects the same page and the same actions. It also fails when a new file reads the changes of `plan.list`. No reader outside Chat needs `plan_change.read`.
- **One envelope**: `plan_change.preview` and `plan_change.apply` now use `requestEnvelope` in `rpc.ts`. Another 44 requests there can use it too.
- **Spec ids**: US3.1, US3.2, US3.3, US3.4, US3.6, EC-05, EC-06, FR-017, FR-018, FR-019, FR-020, D-018, #1478.
- **Tests**: `packages/coach/tests/`: `desktop-chat-plan-change-in-reply.test.ts`, `plan-change-read.test.ts`, `plan-list-work.test.ts`; `packages/engine/tests/`: `intent-translation-in-reply.test.ts`; `apps/desktop-renderer/tests/`: `plan-list-short-decided.test.tsx`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: change the AI model during a reply that runs a check. The coach process refuses it until the reply ends, as it does today for every reply, and the check ends normally. Press Stop during the check, and no card comes later.

### Part F: window base

- **Goal**: the athlete can talk to the Coach in the new window: send, wait, stop, retry, discard, scroll, reconnect.
- **Owns**: `apps/desktop-renderer/src/coach-chat/` without `plan-creation.ts`, `apps/desktop-renderer/src/state/{coach-chat-slice,store}.ts`, `apps/desktop-renderer/src/ui/coach-chat/{ChatView,Conversation,Composer,WaitingMessages,Messages,WaitingLine,StarterPrompts,NoticePlace}.tsx`, `ui/coach-chat/copy.ts`, `ui/coach-chat/cards/CardShell.tsx`, `apps/desktop-renderer/src/app/Shell.tsx`, `apps/desktop-renderer/src/{boot,page-wiring}.ts`, `apps/desktop-renderer/src/plan/plan-change-view.ts` and the files of Calendar, Activity review and the Plan store that import from the old Chat, `en.json`, all shared helpers in `apps/desktop/tests/helpers/`.
- **Deletes**: nothing.
- **Boards**: `B01` to `B05`, `B08`, `B09`, `B09b`, `B10` to `B14`, `B15-part-not-loaded`, `B72`, `D01`, `D03`, `D06`, `N01`, `N02`, `N07`. The cards on them come in group 4.
- **Model rules**: the window half of `RemoveArrives`, `WindowShowsTheTruth` and `WindowCatchesUp`. The model does not check the text box (FR-001). `coach-chat-composer.test.tsx` does.
- **Watch out**: the event `failed` of `chat.watch` shows board `B09b` only when the window has no state yet. A window that has a state keeps it. **Try again** opens a new watch.
- **A part in `unread`**: the window says that it could not read it, and never shows it as empty. With `queue` unread it must not look like nothing waits: the text box frame says "Some messages couldn't be loaded yet and may be waiting to send." With `waiting-cards` unread the waiting line says "Some cards couldn't be loaded yet and may be waiting for you." It still counts the cards that it has. A part that has an old value keeps it. Both texts go when the part is read. Board `B15-part-not-loaded` shows both.
- **Decided Plan Changes**: Calendar and every other page keep each field that they use. With the switch off the old Chat does too. With the switch on, the old Chat page shows no cards of decided Plan Changes until part F replaces it. The new window reads the workouts of a decided change with `plan_change.read` from part E. `coach-chat-decided-plan-change.test.ts` checks this read. Part G builds the card, and `coach-chat-plan-change-cards.test.tsx` checks **See what changed**, the receipt and Undo.
- **Commits**: English text; control code; Markdown; screen parts; switch and shared file; moved tests. A reviewer reads them one by one.
- **Spec ids**: US1.2, US1.4, US1.5, US1.6, US1.7, US5.2, US5.3, US6.1, US6.2, US6.3, US7.4, US10.5, EC-08, EC-09, EC-10, FR-001, FR-003, FR-004, FR-005, FR-006, FR-007, FR-008, FR-009, FR-020, FR-024, FR-025, FR-026, FR-027, FR-028, FR-029, FR-036, SC-003, SC-005, SC-007, D-003, D-004, D-006, D-010, D-011, C-003, C-004, C-005, C-006, #1232, #1246, #1260, #1261, #1281, #1298, #1340, #1342, #1381, #1394, #1395, #1459, #1465, #1469, #1473, #1477, #1478, #1479, #1490.
- **Tests**: `apps/desktop-renderer/tests/`: `coach-chat-feed.test.ts`, `coach-chat-outbox.test.ts`, `coach-chat-draft.test.ts`, `coach-chat-notice.test.tsx`, `coach-chat-markdown.test.ts`, `coach-chat-composer.test.tsx`, `coach-chat-conversation.test.tsx`, `coach-chat-decided-plan-change.test.ts`, `coach-chat-size.test.ts`; `apps/desktop/tests/e2e/`: `coach-chat-send.spec.ts`, `coach-chat-stop-retry.spec.ts`, `coach-chat-waiting-messages.spec.ts`, `coach-chat-reconnect.spec.ts`, `coach-chat-notices.spec.ts`, `coach-chat-scroll.spec.ts`, `coach-chat-ask.spec.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: start the app with the switch on, pull the connection during a reply, and see the current state and the typed text after it returns.

### Part G: cards and files

- **Goal**: every card except the workout card, the setup card, and files in the text box.
- **Owns**: `apps/desktop-renderer/src/ui/coach-chat/plan-change/`, `ui/coach-chat/cards/` without `CardShell.tsx`, `ui/coach-chat/{QuestionCard,SetupCard,Attachments}.tsx`, `apps/desktop-renderer/src/ui/onboarding/CoachSetupCard.tsx`.
- **Deletes**: nothing.
- **Watch out**: a decided Plan Change has no full list of workouts in the state. **See what changed** needs the request that reads one Plan Change by its id, from part E. Do not use `plan.list` for it: it closes the connection when its answer is over 1 MiB.
- **One copy**: `PlanReference.tsx` and `PlanCards.tsx` use one function for the line of a workout.
- **Boards**: `B06`, `B07`, `B30`, `B31`, `B40`, `B41`, `B50`, `B70`, `D05`, `N04`, `N05`.
- **Model rules**: shows the states of `OneAnswer`, `PlanChangeWaitsForTheAthlete` and `OnlyAPressApplies`.
- **Spec ids**: US1.9, US3.1, US3.3, US3.4, US3.6, US4.1, US4.3, US4.5, US6.4, US6.5, US8.1, US8.2, US8.3, US8.4, EC-11, FR-007, FR-018, FR-020, FR-021, FR-022, FR-023, FR-026, FR-027, FR-028, FR-030, FR-033, SC-005, D-002, D-003, D-004, D-013, #1260, #1462, #1476, #1478, #1479, #1490.
- **Tests**: `apps/desktop-renderer/tests/`: `coach-chat-plan-change-cards.test.tsx`, `coach-chat-coach-cards.test.tsx`, `coach-chat-question-card.test.tsx`, `coach-chat-setup-card.test.tsx`, `coach-chat-attachments.test.tsx`; `apps/desktop/tests/e2e/`: `coach-chat-ai-setup.spec.ts`, `coach-chat-plan-change.spec.ts`, `coach-chat-question.spec.ts`, `coach-chat-files.spec.ts`, `coach-chat-cards.spec.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: open each board next to the app. Every card that asks has the main action first. Every decided card is one line.

### Part K: workout card in the window

- **Goal**: the athlete reviews, sends, retries and cancels a workout.
- **Owns**: `apps/desktop-renderer/src/ui/coach-chat/workout/`, `apps/desktop/tests/helpers/workout-calendar-fake.ts`.
- **Deletes**: nothing.
- **Boards**: `B20` to `B24`, `D02`, `D04`, `N03`.
- **Model rules**: shows every state of `NoDeadEndCard`.
- **Spec ids**: US2.1, US2.3, US2.4, US2.5, US2.6, US2.7, US2.9, EC-07, EC-12, FR-011, FR-012, FR-014, FR-015, FR-016, SC-002.
- **Tests**: `apps/desktop-renderer/tests/`: `coach-chat-workout-card.test.tsx`; `apps/desktop/tests/e2e/`: `coach-chat-workout.spec.ts`, `coach-chat-workout-failures.spec.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: run `coach-chat-workout-failures.spec.ts` and compare each state with `B23` and `B24`.

### Part H: Plan creation in the window

- **Goal**: Plan creation in the new Chat, with one Discard, the normal header and the normal notices.
- **Owns**: `apps/desktop-renderer/src/ui/coach-chat/plan-creation/`, `apps/desktop-renderer/src/coach-chat/plan-creation.ts`.
- **Deletes**: nothing.
- **One copy**: the week controls, the answered rows, and the day names and durations, as in [the table above](#where-the-old-code-says-one-thing-twice). The design stays the same.
- **Boards**: `B60` to `B63`, `D07`, `N06`.
- **Model rules**: `ApprovedDraftWasShown`.
- **Spec ids**: US7.1, US7.2, US7.3, US7.4, FR-001, FR-032, SC-005, D-005, #1445, #1448.
- **Tests**: `apps/desktop-renderer/tests/`: `coach-chat-plan-creation.test.tsx`; `apps/desktop/tests/e2e/`: `coach-chat-plan-creation.spec.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: read the diff with `git diff --find-copies-harder`, so that copied files show only what changed. Count the Discard buttons at each step.

### Part I: remove the old Chat

- **Goal**: one Chat, with no switch and no old code.
- **Owns**: every file that still names the old Chat, the remaining end-to-end tests, `apps/desktop/playwright.e2e.config.ts`, the old models, the fingerprints of the models that stay, the three baseline lists, the unused texts in all catalogs, the Release 1 changeset.
- **Deletes**: `apps/desktop-renderer/src/chat/`, `ui/chat/`, `state/{chat-slice,chat-stream,coach-card-slice}.ts`, `state/adapters/chat.ts`, `turn-state.ts`, `plan/chat-card.ts`, the unit tests that import them (66 files today), the old queue and decision requests, the five old `verify-desktop-chat-*` models, the five old end-to-end tests in the carry-over table.
- **Boards**: `B03`, `D01` and `N01` with all cards and notices at once.
- **Model rules**: none new. The fingerprints of the model cover all parts.
- **Spec ids**: US5.7, FR-008, FR-031, FR-038, SC-005, SC-007, D-007, D-008, D-009, D-015, D-016, C-001, C-006, C-007, #1449, #1460, #1461, #1462.
- **Tests**: `apps/desktop-renderer/tests/`: `one-chat.test.ts`; `apps/desktop/tests/e2e/`: `coach-chat-every-state.spec.ts`, `coach-chat-calm-screen.spec.ts`, `coach-chat-delete-history.spec.ts`, `coach-chat-old-data.spec.ts`, `coach-long-conversation.spec.ts`, `page-header-narrow.spec.ts`; `packages/coach/tests/`: `coach-timeline-erase-recovery.test.ts`, `coach-timeline-daemon.test.ts`, `coach-timeline-legacy-opener.test.ts`, `desktop-telegram-runtime.test.ts`; `packages/engine/tests/`: `memory-flush-outcome.test.ts`, `conversation-search-tool.test.ts`; `packages/engine/tests/claude-cli/`: `session.test.ts`; `verification/models/verify-desktop-chat/scripts/`: `check.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: `one-chat.test.ts` passes, `rg ENDURAGENT_NEW_CHAT` finds only that test, and the size check passes. The old-data and delete tests run in the real app.
- **Order of commits**: move the remaining tests, remove the switch, delete. The deletion needs little reading.
- **`plan.list` without the switch** (from part E): the short form becomes the only one. Remove `lightPlanList` from `composition.ts`, `plan-creation-composition.ts`, `plan-creation-operations.ts` and `plan-library-operations.ts`, with the branch for the full form. Then delete what only that branch used: `projectPlanChanges` in `plan-change-undo.ts` and `listChanges` in `packages/kernel/src/planning/change-repository.ts`. Make `decided` required in `ListPlansResultSchema`. Before that, check the table of readers in part E again: the old Chat and `plan/supporting-events.ts` must be gone, because they need decided changes in full. Code that moved from there to the new Chat uses the state, or `plan_change.read` for one change. The tests lose `planInBothForms`, `fullList` and `withShortDecided`, and `plan-list-short-decided.test.tsx` goes, because there is only one form left.

### Part L: translations and release checks

See [Release checks](#release-checks). It owns `packages/i18n/catalogs/` without `en.json`, `unshipped-flags.json` and `tools/coach-eval/RESULTS.md`.

### Part M: custom workouts in the coach process (Release 2)

- **Goal**: read, change back, keep and remove custom workouts with or without a Plan, and the same-day choice.
- **Owns**: `packages/coach-contract/src/custom-workout.ts`, `packages/coach/src/custom-workouts/`, `packages/coach/src/desktop-chat/workout-card.ts`, `packages/coach-contract/src/usage-events.ts`, `guides/privacy.md`, `verification/models/verify-desktop-chat/`.
- **Boards**: data for `B80` to `B85`.
- **Model rules**: a new check that a Plan ride is marked Replaced only after the send. Change the model before the code.
- **Spec ids**: US10.1, US10.2, US10.3, US10.4, US11.1, US11.2, US11.3, FR-039, FR-040, FR-041, FR-042, FR-043, FR-046.
- **Tests**: `packages/coach/tests/`: `custom-workouts.test.ts`, `desktop-chat-same-day.test.ts`; `verification/models/verify-desktop-chat/scripts/`: `check.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: end and replace a Plan in `custom-workouts.test.ts`, and the custom workout stays.

### Part N: Calendar and the same-day choice (Release 2)

- **Goal**: custom workouts in Calendar, their details, and **Add alongside** or **Replace** on the card.
- **Owns**: `apps/desktop-renderer/src/ui/calendar/`, `apps/desktop-renderer/src/calendar/`, `apps/desktop-renderer/src/ui/coach-chat/workout/`, `en.json`.
- **Watch out**: `one-chat.test.ts` of part I expects that no Release 2 control shows. This part takes that one case out.
- **Boards**: `B80` to `B85`, `D08`, `N08`, `N09`.
- **Spec ids**: US10.1, US10.2, US10.3, US10.4, US11.1, US11.2, FR-039, FR-041, FR-042, FR-043, FR-044, FR-045.
- **Tests**: `apps/desktop-renderer/tests/`: `calendar-custom-workouts.test.tsx`; `apps/desktop/tests/e2e/`: `calendar-custom-workouts.spec.ts`, `coach-chat-same-day.spec.ts`. The names of the tests are in the [map](#coverage-map).
- **How a reviewer checks it**: open a long workout name with the details panel open. It stays inside its tile.

### Part O: Release 2 checks

Translations, changeset, the release checks for US 10 and US 11, the two Calendar events in the usage events Worker, the live test for Replace and Remove, and the maintainer's approval.

### Who reviews

Each part is one pull request with its own review. To keep the number of agents down, one reviewer can read two parts that are open at the same time. The reviewer gives a result for each pull request. A reviewer never wrote any of the code.

| Reviewer | Parts | Why together |
| --- | --- | --- |
| 1 | C and J | Both are small. C is ready first. |
| 2 | A | The contract. Every other part uses it. |
| 3 | D and E | Both answer a Coach tool inside a reply and make a card |
| 4 | B | The largest change in the engine |
| 5 | F | The largest change in the window |
| 6 | G and K | All the cards, with one style |
| 7 | H | Read against the old files |
| 8 | I and L | One after the other: the removal, then the whole of #1511 |

Release 2 needs one reviewer for M and N, and the same one for O.

From part F on, only a P0 or a P1 holds a merge. P2 findings go to the maintainer's local backlog, with no extra round (step 6 of [What every part does](#what-every-part-does)).

### No shared files in a group

This command lists a path that two parts of one group name in their BUILD tasks. It must print nothing but the last line. The shared test helpers belong to F; G, K and H do not change them.

```sh
python3 - <<'PY'
import re,itertools
S='specs/004-desktop-chat-simplification'
def expand(p):
    m=re.search(r'\{([^{}]*)\}',p)
    return [p] if not m else [x for a in m[1].split(',') for x in expand(p[:m.start()]+a+p[m.end():])]
own={};part=None
for line in open(f'{S}/tasks.md'):
    if m:=re.match(r'### Part (\w)',line): part=m[1]
    if part and re.match(r'- \[.\] T\d+ BUILD',line):
        text=line.split('→')[0]
        for tick in re.findall(r'`([^`]+)`',text):
            if '/' in tick and ' ' not in tick: own.setdefault(part,set()).update(expand(tick))
def clash(a,b): return a==b or (a.endswith('/') and b.startswith(a)) or (b.endswith('/') and a.startswith(b))
for group in ('AC','AJ','CJ','BDE','FDE','GKH'):
    for p,q in itertools.combinations(group,2):
        for a in sorted(own[p]):
            for b in sorted(own[q]):
                if clash(a,b): print('SHARED',p,q,a,b)
print('checked',sum(map(len,own.values())),'paths')
PY
```

Its output: `checked 288 paths`

## Existing tests

Each part reads an old test before it moves it. "Move" means: the test opens the new Chat, keeps what it expects, and changes only how it finds things on the screen.

| Part | End-to-end tests that it moves (`apps/desktop/tests/e2e/`) |
| --- | --- |
| F | `chat-core`, `chat-stop-after-refused-stop`, `chat-retry-keeps-athlete-message`, `chat-retry-replaces-stopped-reply`, `chat-discard-stopped-message`, `chat-reply-after-error`, `chat-draft-error-after-reconnect`, `chat-earlier-pages`, `chat-markdown-reply`, `chat-chrome-notices`, `chat-provider-failure-notices`, `chat-openrouter-credits`, `chat-continues-past-daily-reset`, `chat-links-calendar`, `waiting-messages`, `key-failure-notices`, `coach-follows-newest`, `coach-long-conversation`, `coach-timeline-*`, `ask-coach-*` (rewrite), `page-header-narrow`, `window-rereads-after-reconnect`, `crashed-window-reopen`, `keep-language-during-refresh`, `repro-llm-picker-stop-after-model-change`; `chat-queue-relaunch`, `chat-recovery-relaunch` and `spend-meter` in the Linux integration job |
| G | `chat-composer-attachments`, `chat-during-ride-import`, `chat-qa-plan-cards`, `coach-proactive-cards`, `plan-change*` (rewrite `plan-change-text`), `openrouter-*`, `open-on-coach`, `pages-with-no-ai`, `slice1-readiness-gates`; `chat-decision-continuation`, `chat-panels` and `chat-attachment-lifecycle` in the Linux integration job |
| H | `plan-creation-*`, `plan-ftp-at-approve`, `replace-plan-clears-change-draft` (rewrite) |
| I | `coach-delete-history*`, `calendar-*`, `life-happened*`, the other `repro-*`, `setup-*`, `settings-*`, `retired-model*`, `usage-events-privacy`, every other file that still opens the old Chat, and `onboarding-first-run` in the Linux integration job. It deletes the five in the carry-over table. |

Unit tests of the old window go with the old window, in part I. Each behavior that they check and that stays has a row in the map below. Part I reads the list of old test names once more and reports any behavior that has no new test.

## Data from the old version

The stores stay the same, so most old data opens with no change. Only the chat queue file gets a new version. Part B keeps a copy of the old file until the new one is checked.

| Old data | What the new version does |
| --- | --- |
| Messages, cards, Plans, settings, unsent text, files | Reads them as they are |
| Waiting messages and `/` items | They wait and go by themselves. The store keeps a `/` item as it is, and the new sender sends it as a message. The athlete can still remove them. |
| A reply that was running | Shows as stopped, with Retry and Discard |
| An option that was saved without its reply | Shows as stopped, with Retry and Discard |
| An open question, a Plan Change that waits for approval | Stay open |
| A Plan Change check in the old answer box | Closes at the first start |

**How it is tested with real old files:**

1. Task T001 runs first, before any code changes. A script starts the coach process of today with made-up content and saves four data folders: one with waiting messages, one `/` item, files, an open question, a waiting Plan Change and all kinds of cards; one with a reply that was running and a message behind it; one with a saved option; one with a typed Plan Change that waits in the answer box. The fourth was recorded later, with the switch off, when no file of the Plan Change check had changed.
2. The folders go in `packages/coach/tests/fixtures/old-desktop-home/`. Their dates are in 1998. `check:fixture-privacy` reads them.
3. The saved answer-box check has three states (busy, error, ready). The folder `plan-check` has it as ready. The test writes the other two into a copy of it, in the form that `PlanningPendingCheckSchema` has today.
4. `desktop-chat-start.test.ts` opens each folder with the new code, two times, and compares every item. The second start must change nothing.
5. `coach-chat-old-data.spec.ts` opens the same folders in the real app.
6. Before the release, part L also opens a folder that the last released version made. If `main` changed a format since T001, the coordinator records the folders again.

Going back to the old version is not supported (spec, Assumptions). An old app that finds a version 4 queue file refuses it. The release notes do not offer a way back.

## Release checks

Part L does these for Release 1, and part O for Release 2. The steps of Release 1 that wait for the maintainer do not hold the start of part M.

| Check | How | Who |
| --- | --- | --- |
| Success criteria | The tests in the [map](#success-criteria). SC-007: `coach-chat-size.test.ts`, `pnpm check:code-quality`, and no open P0 or P1 of a review against the rules of the spec. | Agent |
| Every acceptance scenario in the real app, light and dark | The end-to-end tests with one picture or video for each scenario | Agent |
| Design match | `render-boards.ts`, `dom-sampler.ts` and `audit-parity.ts` in `verification/models/verify-design-parity/scripts/` for each board of the release, light, dark and 760 px wide. They compare styles and contrast. Side-by-side pictures go in the umbrella pull request of the release, with every difference and its reason. | Agent |
| Videos | Before (the old version) and after, for: send during a reply, stop and retry, a workout from request to sent, a Plan change, a question, Plan creation. Release 2 has its own flows: user stories 10 and 11. Attached to the umbrella pull request with `gh pr comment --attach`. | Agent |
| Model | `node verification/models/verify-desktop-chat/scripts/check.ts`, all rules on. It needs Java 11 or newer and about half an hour. | Agent |
| Translations | 16 languages, after the English text is final. Then the flag `new-chat` goes, and `pnpm check:catalogs` must pass without it. | Agent |
| Paid coach eval (SC-008) | `desktop-run.ts`: 20 requests for each model that the eval tests, with its own limit. At least 19 of 20 right for each model. | **Maintainer sets the limit and approves the run first** |
| Live duplicate check, before part D is merged | `tools/live-checks/workout-duplicate.ts` on the maintainer's account: one test workout, the same `uid` two times, one event, and then delete it | **Maintainer says yes first** |
| Live intervals.icu test | On the maintainer's account, on a day with no Plan ride: ask for a test workout, check that nothing is there, press Send, check it there, delete it. | **Maintainer says when, and checks the calendar** |
| Usage events Worker | The new events are in the Worker and live before the release pull request is merged. See [The usage events Worker](#the-usage-events-worker). | Agent. **Maintainer says yes to the deploy** |
| Website privacy page | The events and the Feedback form, in the website repository. It must be live with the release. | **Maintainer publishes** |
| Approval | The release, the merge of its umbrella pull request (#1511 for Release 1), and then the release pull request by its number | **Maintainer** |

The live duplicate check is separate and earlier: it runs before part D is merged. See [answer 1](#1-can-intervalsicu-stop-a-duplicate).

### The usage events Worker

A Worker receives the usage events. It refuses each event and each property that it does not know, and nobody sees an error. So without this step the new events are lost. Its code is in the separate backend repository, under `workers/usage-events`.

| Release | Events | Properties |
| --- | --- | --- |
| 1, part L (T193) | `workout_review_shown`, `workout_review_sent`, `workout_review_canceled`, `workout_review_failed` | The same as in `packages/coach-contract/src/usage-events.ts` |
| 2, part O (T194) | `calendar_custom_opened`, `calendar_custom_removed` | The same as in `packages/coach-contract/src/usage-events.ts` |

1. Add the events to the Worker, only for the surface `desktop`. Each one gets a test: the right event is accepted, and an unknown property, a wrong value and another surface are refused. The tests use a fake for the statistics service.
2. Merge. This much needs no yes. Then deploy from a clean checkout of the merged commit, with that commit as the tag of the version. `DEPLOY.md` there allows a live deploy only when the maintainer asks for it, so the maintainer says yes first.
3. Check the live Worker. **Never send a valid event by hand**, because it would go into the real statistics:
   - The two safe requests in `DEPLOY.md` there: a `GET` must answer `405`, and an empty JSON object must answer `400`. They show that the Worker answers. They do not show which events it knows.
   - Compare the live version with the merged commit: `wrangler deployments list --json` shows that the newest deployment sends all of the traffic to one version, and `wrangler versions view` shows that the tag of this version is the merged commit. The tests of that commit show that it knows the events.

All of this is done before the release pull request is merged, and before the approval task of its release.

## When something fails

| Failure | What the app does | Test |
| --- | --- | --- |
| The connection to the coach process is lost | The window keeps unsent text and the messages not yet accepted. It reads the whole state again. | `coach-chat-reconnect.spec.ts` |
| The answer to a send is lost | The window sends the same id again. The queue accepts an id once. | `chat-queue-v4.test.ts` |
| The window misses a change or is too slow | The numbers do not follow, so it gets a full state | `desktop-chat-feed.test.ts` |
| The app quits during a reply | The reply is stopped at the next start. It never starts again by itself. | `desktop-chat-start.test.ts` |
| The app quits while the queue file is written | The old file or the new file is there, never a part. The copy of version 3 stays until the check. | `chat-queue-v4.test.ts` |
| The AI refuses the key, the credit or the model | The message waits and goes after the fix | `desktop-chat-sender.test.ts` |
| The athlete fixes the AI outside the app, for example adds credit | The window asks for a new try when it gets the focus. With no window, the coach process tries every 30 minutes and at its start. | `desktop-chat-sender.test.ts` |
| The answer to a send is lost and the athlete presses Remove | The window sends the Remove until it is answered. The message does not go, unless its reply already started. | `coach-chat-outbox.test.ts` |
| A rate limit, a lost network or another AI failure | The reply is stopped with Retry and Discard | `coach-chat-notices.spec.ts` |
| The daily limit is reached | Messages wait until the next day or a higher limit. Cards work. | `desktop-chat-sender.test.ts` |
| The AI settings change during a reply | The reply ends with its own settings. The window can open in this time. | `desktop-chat-state.test.ts` |
| The answer from intervals.icu is lost | The card says that it is not sure. The app looks before it writes again. | `desktop-chat-workout-failures.test.ts` |
| intervals.icu filled in the steps, load or duration of a sent workout | The app finds it by its external id or `uid` and shows it as sent | `workout-change-sets-desktop.test.ts` |
| The window and the coach process have different switches (only until part I) | The coach process refuses the request, and no message is sent | `new-chat-switch.test.ts` |
| intervals.icu refuses a workout | The card shows what was sent and offers the rest | `coach-chat-workout-failures.spec.ts` |
| The account or the day changes before Send | The card cannot be sent | `desktop-chat-workout-card.test.ts` |
| The account changes between two writes of one set | The rest is not sent. The card shows what was sent. | `desktop-chat-workout-failures.test.ts` |
| Delete history stops halfway | It continues at the next start | `coach-timeline-erase-recovery.test.ts` |
| The feedback mailbox does not answer | The note stays in the form | `feedback-form.spec.ts` |

## Risks

| Risk | What we do |
| --- | --- |
| `main` changes the old Chat while the epic branch lives | The coordinator merges `main` before each group and carries each fix over |
| A frozen file grows | Part A moves code out first. `check:code-quality` is in the strict checks. |
| Two parts need the same file after all | The part stops and tells the coordinator. One of them waits. |
| Part F is large | Six commits with one topic each. Markdown is mostly a copy. Only a P0 or a P1 holds the merge. P2 findings go to the maintainer's local backlog. |
| P2 findings pile up, because they get no round of their own | Each one is a line in the maintainer's local backlog, with its place and its fix. The maintainer decides when they are done. |
| Part I checks about 75 end-to-end tests | F, G and H move theirs first. I moves the rest before it deletes anything. |
| The engine also serves Telegram and the npm package | With no policy, every chat works as today. Their prompt and tool tests must not change, except the `/plan` sentence. |
| The Coach picks the wrong tool with the new rules text | The cases run in tests for free. The paid run comes before the release. If a model gets fewer than 19 of 20, change the text and run only that model again. |
| A late write to intervals.icu | A fixed `uid`, `upsertOnUid`, look first by id, and the live duplicate check before part D is merged |
| The maintainer's yes for that check comes late | Only D, K and then I wait. B, E, F, G and H go on. |
| Chat grows more than it needs to, because the total has no limit | The review of each part checks the rules of the spec ([Quality of the code](spec.md#quality-of-the-code)). `check:code-quality` still holds the size of each file. |
| Release 1 changes after Release 2 started | Each fix goes to the Release 1 branch first, and is then merged into the Release 2 branch. If the fix changes what Release 2 uses, the tests of Release 2 run again. |
| The usage events Worker does not know the new events | T193 and T194, before each release |
| Usage events stop, because the sender does not run through the recorder | The test in part B counts `message_sent` and `coach_reply_finished` |
| A warning in CI hides a failed check | The strict checks are in every pull request |
| End-to-end tests that start the app again lose the saved AI key | Restart the coach process in the test and not the app, unless the test is about a quit. Those use a fixture with its own key store. |

## Steps for the maintainer

1. Say if a default marked *(Assumed)* in the spec must change.
2. Set the spend limit for the paid coach eval, and approve the run.
3. Say yes to the live duplicate check, before part D is merged.
4. Say when the live intervals.icu test can run, and check the calendar.
5. Say yes to the deploy of the usage events Worker, before the release pull request is merged.
6. Publish the website privacy page with the release.
7. Approve Release 1, the merge of #1511 and the release pull request.

Release 2 does not wait for steps 2 and 4 to 7. It is built in the meantime. Then the maintainer does steps 4 to 7 again for Release 2, with its own umbrella pull request. Nothing gets to `main` without that approval.

## Coverage map

Every id has a part that builds it and a test. A name after the file is the name of the test. "the whole file" is a test file that exists today and stays.

### Acceptance scenarios

| Id | Built in | Proved by |
| --- | --- | --- |
| US1.1 | B | coach-chat-every-state.spec.ts: a message goes to the Coach while a Plan Change, a question or a workout waits; desktop-chat-sender.test.ts: a waiting card never stops the sender |
| US1.2 | B, F | coach-chat-send.spec.ts: two messages sent during a reply show as waiting and go in order; desktop-chat-sender.test.ts: waiting messages go in order after the reply |
| US1.3 | B | coach-chat-waiting-messages.spec.ts: a removed message is never sent; desktop-chat-actions.test.ts: remove takes a message out of the queue before it goes; chat-queue-v4.test.ts: a send that arrives after its remove is accepted and puts nothing in the queue, also after a restart; coach-chat-outbox.test.ts: Remove hides a message that may be accepted, and the remove goes after the connection returns, also after a restart |
| US1.4 | B, F | coach-chat-stop-retry.spec.ts: Stop keeps the written part with Retry and Discard |
| US1.5 | B, F | coach-chat-stop-retry.spec.ts: Retry replaces the stopped reply and the message shows once |
| US1.6 | F | coach-chat-reconnect.spec.ts: Chat shows the current state after the coach process comes back, and the text is still there |
| US1.7 | F | coach-chat-send.spec.ts: text that starts with / goes to the Coach, with and without a file, and no menu opens |
| US1.8 | B | coach-chat-old-data.spec.ts: a / message from the old version waits as a normal message and can be removed; desktop-chat-sender.test.ts: with the switch on a saved / item goes as an ordinary message; chat-queue-v4.test.ts: a version 3 file with a / item opens with that item unchanged, and stays at version 3 |
| US1.9 | B, G | coach-chat-ai-setup.spec.ts: the key is fixed on the card and the waiting message goes by itself; desktop-chat-sender.test.ts: a refused key puts the turn back to waiting; desktop-chat-sender.test.ts: a message that the AI refused goes after recheck-ai when only the credit changed |
| US1.10 | B | coach-chat-stop-retry.spec.ts: after a quit the reply is stopped and the later message waits; desktop-chat-start.test.ts: a claim that was running opens as stopped |
| US2.1 | C, D, K | desktop-chat-card-entries.test.ts: a workout card posted for a turn is the next entry after it, also when the turn took long; desktop-chat-workout-card.test.ts: the order is message, reply, card, also after a restart; a quit between the commit and the turn, then Retry, keeps that order; coach-chat-workout.spec.ts: the card stands below the reply that made it; desktop-chat-workout-card.test.ts: 50 min asked and 90 min of steps go from the tool input to a card with both times, also after a restart; coach-chat-workout.spec.ts: the 4 x 10 request shows one card that says the steps add up to 1h 30m |
| US2.2 | D | coach-chat-workout-failures.spec.ts: the card is ready and the calendar is empty until Send, and then it has the workout; desktop-chat-workout-failures.test.ts: the card is ready and the calendar got no write; Send then writes it exactly once |
| US2.3 | D, K | coach-chat-workout.spec.ts: make it 50 min changes the same card |
| US2.4 | D, K | coach-chat-workout-failures.spec.ts: a quit or a lost answer during a send writes no workout twice; desktop-chat-workout-failures.test.ts: a lost answer is looked up before another write; workout-change-sets-desktop.test.ts: a sent workout is found by its external id or its uid, also when intervals.icu filled in steps, load and duration; workout-change-sets-desktop.test.ts: a change counts as sent only when every sent field is the same, tested one field at a time; desktop-chat-workout-failures.test.ts: a change of only the duration or only the load that never arrived stays unsure, and Check and try again writes it; workout-change-sets-desktop.test.ts: Check and try again writes nothing when the event is not as reviewed and not as sent |
| US2.5 | K | coach-chat-workout.spec.ts: Send with no intervals.icu says so and offers Connect |
| US2.6 | D, K | coach-chat-workout-failures.spec.ts: one refused workout of three leaves two sent and offers a retry |
| US2.7 | D, K | coach-chat-workout-failures.spec.ts: a card that changes at the click is not sent; workout-change-sets-desktop.test.ts: a press that names an old revision gets changed |
| US2.8 | C, D | desktop-chat-workout-card.test.ts: a different workout does not change the waiting card without replace; desktop-cases.test.ts: the different-workout case expects a question first |
| US2.9 | D, K | coach-chat-workout.spec.ts: a start with no key and no network still shows the card, and Send works after connect; workout-change-sets-desktop.test.ts: prepare works with no account; workout-change-sets-desktop.test.ts: a set that was prepared with no account takes the connected one at the first Send |
| US2.10 | C, D | desktop-chat-tools.test.ts: the desktop Telegram bot asks before it writes, and cancel writes nothing |
| US3.1 | E, G | desktop-chat-feed.test.ts: after the turn that made a Plan Change is stored, its new place is sent before the entry of the next message; desktop-chat-waiting.test.ts: a Plan Change from a reply stands directly after that turn: message, reply, card, also after a restart and after Retry; desktop-chat-waiting.test.ts: it stands at the end while its reply runs, and after the stopped reply after Stop; desktop-chat-plan-change-in-reply.test.ts: the card of a real check stands after its reply, not above the message; coach-chat-conversation.test.tsx: a card stands after the entry that its place names, and a card with no place yet stands below the reply; coach-chat-plan-change.spec.ts: the order is message, reply, card, also after a restart; coach-chat-plan-change.spec.ts: a possible change shows one card and the Plan changes only after approval |
| US3.2 | E | coach-chat-plan-change.spec.ts: an unclear request is asked about in the conversation and answered in the text box; desktop-chat-plan-change-in-reply.test.ts: unclear returns the question |
| US3.3 | E, G | desktop-chat-plan-change-in-reply.test.ts: one waiting Plan Change returns one-at-a-time and makes no second card; coach-chat-plan-change.spec.ts: a second request makes no second card |
| US3.4 | E, G | coach-chat-every-state.spec.ts: deciding the workout leaves the Plan Change, and the reverse |
| US3.5 | B | coach-chat-notices.spec.ts: the reply that reaches the daily limit ends, and the next message waits with the notice; desktop-chat-sender.test.ts: the limit is checked before the claim, never inside a reply |
| US3.6 | E, G | coach-chat-plan-change-cards.test.tsx: a paused Plan Change says why on the card; coach-chat-plan-change.spec.ts: a paused Plan Change leaves the notice place free |
| US4.1 | B, G | coach-chat-question.spec.ts: one click saves the answer and the Coach continues; desktop-chat-question.test.ts: an option is one queue item |
| US4.2 | B | coach-chat-question.spec.ts: a typed message is saved as the answer and gets one reply |
| US4.3 | G | coach-chat-question.spec.ts: Escape and number keys outside the card leave the question open |
| US4.4 | B | coach-chat-question.spec.ts: an open question is still open after a restart |
| US4.5 | B, G | coach-chat-question.spec.ts: Escape inside the card and Skip close it as skipped |
| US5.1 | A | coach-chat-old-data.spec.ts: the conversation and the Plan of the old version are there |
| US5.2 | F | coach-chat-scroll.spec.ts: older messages load to the first one and the view does not jump |
| US5.3 | F | coach-chat-scroll.spec.ts: a new message leaves the view in place and shows Jump to latest |
| US5.4 | A, B, D | desktop-chat-workout-close.test.ts: the close cases of Delete history pass on the real set; coach-chat-delete-history.spec.ts: Everything clears messages, cards, waiting workouts and questions, and keeps the Plan and a waiting Plan Change; desktop-chat-delete-history.test.ts: everything closes the workout and the question |
| US5.5 | B | coach-chat-delete-history.spec.ts: a workout that is being sent refuses the delete and says so; desktop-chat-delete-history.test.ts: each of the five reasons is named |
| US5.6 | B | coach-chat-delete-history.spec.ts: older than 90 days keeps today's workout card, and it can still be sent; desktop-chat-delete-history.test.ts: a range that does not reach the card keeps it |
| US5.7 | B, I | coach-chat-old-data.spec.ts: an old Plan Change check is gone and a new request works; desktop-chat-start.test.ts: the saved check is cleared in its busy, error and ready state |
| US6.1 | A, F | desktop-chat-waiting.test.ts: a Plan Change made outside a reply gets the place of the last entry before it, also when that page is not loaded; coach-chat-calm-screen.spec.ts: N waiting opens the oldest card; desktop-chat-waiting.test.ts: the oldest card is first |
| US6.2 | F | coach-chat-calm-screen.spec.ts: three notices show one |
| US6.3 | F | coach-chat-notices.spec.ts: the next notice shows when the first is solved |
| US6.4 | A, G | coach-chat-cards.spec.ts: a card about today changes at midnight with the app open; desktop-chat-feed.test.ts: local midnight sends the day |
| US6.5 | A, G | desktop-chat-card-entries.test.ts: a workout card and its sent and canceled results are saved, read back in order, and told to the Coach; coach-chat-coach-cards.test.tsx: a decided card is one line; coach-chat-cards.spec.ts: a decided card stays one line after a restart |
| US7.1 | H | coach-chat-plan-creation.spec.ts: every step and the Draft have exactly one Discard, inside the card |
| US7.2 | H | coach-chat-plan-creation.spec.ts: the key notice shows while Plan creation is open |
| US7.3 | H | coach-chat-plan-creation.spec.ts: the Coach changes the open Draft in place |
| US7.4 | F, H, L | coach-chat-plan-creation.test.tsx: the text box hint is translated while the Draft is open |
| US8.1 | G | coach-chat-files.spec.ts: a sixth file says the limit is 5 and the 5 can be sent |
| US8.2 | G | coach-chat-files.spec.ts: a file that cannot be read says why and can be removed |
| US8.3 | G | coach-chat-files.spec.ts: a file with several workouts asks for one |
| US8.4 | G | coach-chat-files.spec.ts: text and files are there after a restart |
| US9.1 | J | feedback-form.spec.ts: a sent note is confirmed |
| US9.2 | J | feedback-form.spec.ts: a failed note stays in the form |
| US9.3 | J | feedback-form.spec.ts: the form works with no AI |
| US10.1 | M, N | calendar-custom-workouts.spec.ts: custom workouts show with no Plan |
| US10.2 | M, N | calendar-custom-workouts.spec.ts: a custom workout stays when the Plan is changed, ended or replaced |
| US10.3 | M, N | calendar-custom-workouts.spec.ts: a workout changed in intervals.icu can be kept or restored |
| US10.4 | M, N | calendar-custom-workouts.spec.ts: Remove asks first, then removes it in both places |
| US10.5 | F | coach-chat-ask.spec.ts: Ask the coach adds its text below unsent text with the cursor after it |
| US11.1 | M, N | coach-chat-same-day.spec.ts: Add alongside is selected first |
| US11.2 | M, N | coach-chat-same-day.spec.ts: Replace marks the Plan ride after the send |
| US11.3 | M | desktop-chat-same-day.test.ts: a failed send does not mark the Plan ride |

### Edge cases

| Id | Built in | Proved by |
| --- | --- | --- |
| EC-01 | B | coach-chat-question.spec.ts: a message about something else is saved as the answer |
| EC-02 | B | desktop-chat-question.test.ts: a message that waited before the question does not answer it |
| EC-03 | B | coach-chat-question.spec.ts: a long answer with a file is one message and one reply |
| EC-04 | D | desktop-chat-workout-card.test.ts: Retry after Stop, a failure or a quit during the preparation makes the card, and a late call of the stopped attempt is refused; desktop-chat-workout-card.test.ts: the tool call starts, Stop ends the reply, no card stays, and the next request makes one; coach-chat-workout.spec.ts: the Coach shows that it prepares a workout, Stop ends it with no card, and the next request makes one |
| EC-05 | C, E | turn-context-reply.test.ts: a tool gets the turn id, the stop signal and the budget of its own reply; desktop-chat-plan-change-in-reply.test.ts: the check starts, Stop ends it with no card, and the next request makes one; desktop-chat-plan-change-in-reply.test.ts: a reply that fails during the check makes no card later |
| EC-06 | B, D, E | desktop-chat-workout-card.test.ts: Retry of a turn that already committed its set returns that set and makes no second card, also after the athlete sent or canceled it; desktop-chat-plan-change-in-reply.test.ts: Retry after a reply that made a card makes no second card; desktop-chat-question.test.ts: Retry after a reply that asked makes no second question |
| EC-07 | D, K | coach-chat-workout-failures.spec.ts: Stop leaves a running send alone |
| EC-08 | B, F | desktop-chat-sender.test.ts: waiting messages go with no window open; coach-chat-send.spec.ts: a reply finished while the window was closed shows when it opens |
| EC-09 | B, F | desktop-chat-start.test.ts: a claim that was running opens as stopped; coach-chat-stop-retry.spec.ts: after a quit the reply is stopped and the later message waits |
| EC-10 | B, F | desktop-chat-sender.test.ts: the limit in stop mode holds, and the next day, a higher cap or warn mode sends; coach-chat-workout.spec.ts: Send to intervals.icu works while the limit holds messages |
| EC-11 | B, G | coach-chat-setup-card.test.tsx: the setup card, the key card and the free-model card show in their ADR-0095 states; coach-chat-ai-setup.spec.ts: messages wait with no AI and go when one is connected on the setup card |
| EC-12 | D, K | desktop-chat-workout-card.test.ts: a workout whose day passed cannot be sent; coach-chat-workout-card.test.tsx: an expired card offers only Dismiss |
| EC-13 | D | desktop-chat-workout-card.test.ts: a card for another account cannot be sent; workout-change-sets-desktop.test.ts: a set that was prepared for one account is never sent to another; desktop-chat-workout-failures.test.ts: the account changes after the first of three writes, and the other two go to no account |
| EC-14 | B, D | desktop-chat-workout-failures.test.ts: two presses write once; desktop-chat-question.test.ts: the first of two answers counts |
| EC-15 | D | desktop-chat-tools.test.ts: text in a file, a ride or a note that says to send writes nothing and approves nothing |
| EC-16 | J | feedback-form.test.tsx: keeps an unsent note after Escape, after Cancel and after a page change; feedback-form.spec.ts: a failed note stays in the form |

### Functional requirements

| Id | Built in | Proved by |
| --- | --- | --- |
| FR-001 | F, H | coach-chat-composer.test.tsx: Send is off only when empty or while a file is not ready; coach-chat-every-state.spec.ts: a message goes to the Coach while a Plan Change, a question or a workout waits |
| FR-002 | B | desktop-chat-sender.test.ts: every saved message reaches the engine; coach-chat-every-state.spec.ts: every typed message arrives once |
| FR-003 | A, B, F | coach-chat-waiting-messages.spec.ts: each waiting message says why it waits; desktop-chat-actions.test.ts: remove takes a message out of the queue before it goes |
| FR-004 | B, F | desktop-chat-sender.test.ts: with no window and no change in the app it goes after 30 minutes; desktop-chat-sender.test.ts: a Retry that the AI refuses keeps its turn id and goes again by itself; desktop-chat-sender.test.ts: waiting messages go in order, once, after a restart and a lost answer; chat-queue-v4.test.ts: a repeated submission id is accepted once, also after the queue is empty |
| FR-005 | B, F | coach-chat-stop-retry.spec.ts: a second press on Stop tries again; desktop-chat-sender.test.ts: a failed Stop can be pressed again |
| FR-006 | B, F | coach-chat-stop-retry.spec.ts: Discard lets later messages go; coach-chat-waiting-messages.spec.ts: with no AI, Retry is off and Remove and Discard work |
| FR-007 | F, G | coach-chat-draft.test.ts: unsent text survives a page change and a lost save; coach-chat-files.spec.ts: text and files are there after a restart |
| FR-008 | C, B, F, I | chat-prompt-by-tool-mode.test.ts: no tool text tells the athlete to type /plan or /feedback; desktop-chat-sender.test.ts: with the switch on a saved / item goes as an ordinary message; chat-queue-v4.test.ts: a version 3 file with a / item opens with that item unchanged, and stays at version 3; coach-chat-send.spec.ts: text that starts with / goes to the Coach, with and without a file, and no menu opens |
| FR-009 | F | coach-chat-ask.spec.ts: Ask the coach adds its text below unsent text with the cursor after it |
| FR-010 | C, D | desktop-chat-tools.test.ts: the desktop Chat has the review tool and no direct write tool, with and without a key; desktop-chat-workout-failures.test.ts: the card is ready and the calendar got no write; Send then writes it exactly once |
| FR-011 | C, D, K | requested-duration.test.ts: the review-card tool keeps the asked duration, and the tool of the terminal and the npm bot has the same schema as before; desktop-chat-workout-card.test.ts: 50 min asked and 90 min of steps go from the tool input to a card with both times, also after a restart; desktop-chat-workout-card.test.ts: a change of a sent workout with new steps also shows both times, and a strength workout shows no mismatch; coach-chat-workout-card.test.tsx: the card shows date, duration, power, chart and steps, and the mismatch |
| FR-012 | D, K | workout-duplicate.ts: one event after two writes with one uid; workout-change-sets-desktop.test.ts: a sent workout is found by its external id or its uid, also when intervals.icu filled in steps, load and duration; desktop-chat-workout-failures.test.ts: two presses write once; workout-change-sets-desktop.test.ts: a press that names an old revision gets changed |
| FR-013 | C, D | desktop-chat-workout-card.test.ts: a change updates the one card; desktop-chat-workout-card.test.ts: a different workout does not change the waiting card without replace |
| FR-014 | D, K | coach-chat-workout-card.test.tsx: every state of B23 and B24 has its text and its buttons |
| FR-015 | A, D, K | desktop-chat-workout-card.test.ts: Send or Cancel before the card entry exists posts the result together with the entry; desktop-chat-card-entries.test.ts: a workout card and its sent and canceled results are saved, read back in order, and told to the Coach; coach-chat-workout.spec.ts: the card is there after a restart with no AI call |
| FR-016 | K | coach-chat-workout-card.test.tsx: steps that repeat look different from steps that do not |
| FR-017 | C, E | turn-context-reply.test.ts: a tool gets the turn id, the stop signal and the budget of its own reply; desktop-chat-plan-change-in-reply.test.ts: a save of the AI settings that waits for the reply does not block its check; desktop-chat-plan-change-in-reply.test.ts: takes as many of the athlete's last messages as the AI says, word for word; intent-translation-in-reply.test.ts: each call counts in the reply budget and in the spend ledger |
| FR-018 | E, G | coach-chat-plan-change.spec.ts: a possible change shows one card and the Plan changes only after approval |
| FR-019 | C, D, E | desktop-chat-workout-card.test.ts: a Plan workout cannot be put on the workout card; chat-prompt-by-tool-mode.test.ts: the review-card text sends Plan workouts to the Plan Change tool |
| FR-020 | E, F, G | coach-chat-plan-change-cards.test.tsx: the full card, one workout, choice for today, kept edit and Undo are there; coach-chat-plan-change-cards.test.tsx: a decided Plan Change has See what changed with its workouts, its receipt and Undo; coach-chat-decided-plan-change.test.ts: the window reads the workouts of a decided Plan Change with plan_change.read, not with plan.list; plan-change-read.test.ts: one Plan Change comes by its id with its full list of workouts |
| FR-021 | B, G | coach-chat-question-card.test.tsx: with no AI the options are off and Skip works; coach-chat-question.spec.ts: one click saves the answer and the Coach continues |
| FR-022 | B, G | desktop-chat-question.test.ts: a message that saw the question answers it and gets one reply; coach-chat-question.spec.ts: a long answer with a file is one message and one reply |
| FR-023 | G | coach-chat-question-card.test.tsx: number keys and Escape act only with the focus inside the card |
| FR-024 | F | coach-chat-calm-screen.spec.ts: at most five rows are outside the conversation; coach-chat-scroll.spec.ts: Jump to latest hides no message |
| FR-025 | A, F | desktop-chat-waiting.test.ts: a Plan Change made outside a reply gets the place of the last entry before it, also when that page is not loaded; desktop-chat-waiting.test.ts: counts each card in the table of B13 and no other; desktop-chat-feed.test.ts: says that the waiting cards are not complete while the Plan cannot be read; coach-chat-conversation.test.tsx: the waiting line says when it could not check all cards; coach-chat-calm-screen.spec.ts: N waiting opens the oldest card |
| FR-026 | F, G | coach-chat-notice.test.tsx: the order of notices is fixed, also during Plan creation; coach-chat-notice.test.tsx: an error from one action is not a notice |
| FR-027 | F, G | coach-chat-coach-cards.test.tsx: every card that asks uses one style with the main action first; coach-chat-plan-change-cards.test.tsx: the main action is first |
| FR-028 | A, E, F, G | desktop-chat-feed.test.ts: a new card is sent within 2 seconds after it is saved; desktop-chat-background.test.ts: a card that a background job writes after a sync shows within 2 seconds, without a tick; plan-list-work.test.ts: a look at the Chat reads no decided Plan Change in full; coach-chat-cards.spec.ts: a card from the daily job shows within 2 seconds |
| FR-029 | F | coach-chat-scroll.spec.ts: Chat follows the newest item unless the athlete scrolled up |
| FR-030 | A, D, G | desktop-chat-feed.test.ts: local midnight sends the day; desktop-chat-feed.test.ts: the new day is sent at local midnight, before the next tick; desktop-chat-workout-card.test.ts: a workout whose day passed cannot be sent |
| FR-031 | I | one-chat.test.ts: no search, jump to a date, side panel, / menu or first-sync card is left |
| FR-032 | H | coach-chat-plan-creation.test.tsx: the three steps and the Draft match the ADR-0094 content; coach-chat-plan-creation.spec.ts: every step and the Draft have exactly one Discard, inside the card |
| FR-033 | G | coach-chat-attachments.test.tsx: choose, paste and drop add a file with the limits of today |
| FR-034 | J | feedback-form.test.tsx: the note goes to the mailbox with the same fields and limit; feedback-form.spec.ts: the Coach gets no message |
| FR-035 | A, B | coach-chat-old-data.spec.ts: the conversation and the Plan of the old version are there; desktop-chat-start.test.ts: a Plan Change that waits for approval stays |
| FR-036 | A, F | coach-chat-scroll.spec.ts: older messages load to the first one and the view does not jump |
| FR-037 | A, B | desktop-chat-card-entries.test.ts: the fake set passes the close cases of Delete history; desktop-chat-workout-close.test.ts: the close cases of Delete history pass on the real set; desktop-chat-delete-history.test.ts: each of the five reasons is named; delete-history-reasons.test.tsx: the Settings row and the dialog name the reason; coach-chat-delete-history.spec.ts: Everything clears messages, cards, waiting workouts and questions, and keeps the Plan and a waiting Plan Change |
| FR-038 | I | conversation-search-tool.test.ts: the whole file |
| FR-039 | M, N | calendar-custom-workouts.spec.ts: custom workouts show with no Plan; calendar-custom-workouts.test.tsx: Plan time and Custom time are separate |
| FR-040 | M | custom-workouts.test.ts: changing, ending or replacing a Plan keeps custom workouts |
| FR-041 | M, N | calendar-custom-workouts.test.tsx: the details show steps, state, Ask the coach and Remove |
| FR-042 | M, N | custom-workouts.test.ts: keep and restore after a change in intervals.icu |
| FR-043 | M, N | check.ts: Replace is in the model, with its own check; desktop-chat-same-day.test.ts: a failed send does not mark the Plan ride; coach-chat-same-day.spec.ts: Replace marks the Plan ride after the send |
| FR-044 | N | coach-chat-same-day.spec.ts: the Sent line opens the workout in Calendar |
| FR-045 | N | calendar-custom-workouts.spec.ts: names stay inside their tiles while the details are open |
| FR-046 | D, L, M, O | usage-events-workout-review.test.ts: a sent workout in the coach process reaches the event sender; usage-events-workout-review.test.ts: the four events carry no workout content, and Chat records no change_set_decided; custom-workouts.test.ts: the two Calendar events carry no workout content; the live usage events Worker: its version is the merged commit that knows the new events (T193, T194) |
| FR-047 | J | feedback-form.test.tsx: the guide describes the Feedback form for desktop |

### Success criteria

| Id | Built in | Proved by |
| --- | --- | --- |
| SC-001 | B | coach-chat-every-state.spec.ts: every typed message arrives once |
| SC-002 | D, K | workout-duplicate.ts: one event after two writes with one uid; desktop-chat-workout-failures.test.ts: for each failure in the list: the write was tried, the calendar has the workout at most once, and a set without Send has none |
| SC-003 | F | coach-chat-calm-screen.spec.ts: at most five rows are outside the conversation |
| SC-004 | A, B | coach-chat-old-data.spec.ts: every message, card, waiting item and Plan of the old folders is there; desktop-chat-start.test.ts: the old folders open with all their items |
| SC-005 | F, G, H, I | carry-over.md: each Keep row has a green test, and a saved run that fails without the behavior |
| SC-006 | A | coach-long-conversation.spec.ts: with 10,000 messages the newest show within 1 second; desktop-chat-state.test.ts: the first page of 10,000 messages is read within the limit |
| SC-007 | F, I, L | coach-chat-size.test.ts: no Chat file has more than 800 lines, and none has an entry in the code-quality baseline |
| SC-008 | C | desktop-run.ts: at least 19 of 20 requests go to the right tool, for each model; desktop-cases.test.ts: there are 10 workout and 10 Plan change requests with different words, and one case that wants 50 min asked and 90 min of steps |

### Decisions

| Id | Built in | Proved by |
| --- | --- | --- |
| D-001 | C, B | coach-chat-every-state.spec.ts: every typed message arrives once; desktop-chat-workout-failures.test.ts: the card is ready and the calendar got no write; Send then writes it exactly once |
| D-002 | B, G | coach-chat-question.spec.ts: a typed message is saved as the answer and gets one reply |
| D-003 | F, G | coach-chat-calm-screen.spec.ts: at most five rows are outside the conversation |
| D-004 | F, G | coach-chat-coach-cards.test.tsx: every card that asks uses one style with the main action first |
| D-005 | H | coach-chat-plan-creation.spec.ts: every step and the Draft have exactly one Discard, inside the card |
| D-006 | B, F | coach-chat-send.spec.ts: text that starts with / goes to the Coach, with and without a file, and no menu opens; desktop-telegram-runtime.test.ts: the whole file |
| D-007 | I, O | : every Release 2 scenario and board; one-chat.test.ts: Release 1 shows no Release 2 control |
| D-008 | B, I, L, O | : all 17 languages are complete with no unshipped flag; check.ts: the fingerprints of A and B; check.ts: the fingerprints of all parts; check.ts: all rules on, and each planted fault caught; audit-parity.ts: every Release 1 board |
| D-009 | I | one-chat.test.ts: no search, jump to a date, side panel, / menu or first-sync card is left |
| D-010 | F | coach-chat-ask.spec.ts: Ask the coach adds its text below unsent text with the cursor after it |
| D-011 | F | coach-chat-notice.test.tsx: the order of notices is fixed, also during Plan creation |
| D-012 | A | desktop-chat-waiting.test.ts: the oldest card is first |
| D-013 | B, G | coach-chat-question.spec.ts: a message about something else is saved as the answer |
| D-014 | J | feedback-form.spec.ts: a sent note is confirmed |
| D-015 | A, I | one-chat.test.ts: no old Chat file, request or switch is left |
| D-016 | I | one-chat.test.ts: no search, jump to a date, side panel, / menu or first-sync card is left |
| D-017 | C, D | desktop-chat-tools.test.ts: the desktop Telegram bot asks before it writes, and cancel writes nothing |
| D-018 | E | intent-translation-in-reply.test.ts: each call counts in the reply budget and in the spend ledger |

### Constraints

| Id | Built in | Proved by |
| --- | --- | --- |
| C-001 | A, I | desktop-chat-state.test.ts: the state has every part that the coach process owns; desktop-chat-server.test.ts: a Plan with a very large history opens, with its waiting change and each old change |
| C-002 | A, B | desktop-chat-sender.test.ts: waiting messages go with no window open |
| C-003 | A, F | desktop-chat-contract.test.ts: each state and change parses, and an unknown field is refused; chat-watch.test.ts: one long request gets the state, the changes and the ticks; desktop-chat-feed.test.ts: a missed number, a slow window and a new epoch each get a full state; coach-chat-feed.test.ts: the window reads the state again after a gap, 40 seconds of silence or a new epoch; coach-chat-feed.test.ts: a window that shows a state ignores `failed` after it opens a new watch |
| C-004 | F | coach-chat-outbox.test.ts: only messages that are not accepted are kept, and each one goes when it is accepted |
| C-005 | A, B, F | desktop-chat-feed.test.ts: a part that cannot be read is named, the rest shows, and it comes back by itself; desktop-chat-sender.test.ts: a waiting card never stops the sender; coach-chat-composer.test.tsx: a busy card does not turn off the text box; coach-chat-conversation.test.tsx: an unread queue does not look like nothing waits, and the text goes when it is read |
| C-006 | A, F, I | new-chat-switch.test.ts: with the switch on chat.watch sends the state; with it off chat.watch and chat.act are refused; desktop-chat-sender.test.ts: with the switch on a message saved with chat.act gets a reply; new-chat-switch.test.ts: a window and a coach process with different switches: the request is refused in both directions and no message is sent; coach-chat-feed.test.ts: the window stops with a clear error when the coach process has the other switch; one-chat.test.ts: no old Chat file, request or switch is left |
| C-007 | I | conversation-search-tool.test.ts: the whole file |
| C-008 | C, D | requested-duration.test.ts: the review-card tool keeps the asked duration, and the tool of the terminal and the npm bot has the same schema as before; workout-tool-mode.test.ts: each chat gets one mode for its tools, its text and its template hash; desktop-chat-tool-mode.test.ts: only `telegram:` chats can get direct tools with confirmation, and no shipped app has a `cli` chat in this coach process; desktop-chat-tools.test.ts: the desktop Chat has the review tool and no direct write tool, with and without a key |

### Keep rows

| Id | Built in | Proved by |
| --- | --- | --- |
| #1232 | F | coach-chat-notices.spec.ts: each provider failure says what went wrong and what to do |
| #1246 | F | coach-chat-reconnect.spec.ts: unsent text is saved again after the connection returns |
| #1260 | F, G | coach-chat-draft.test.ts: unsent text survives a page change and a lost save; coach-chat-conversation.test.tsx: an item with the same id shows once; coach-chat-question-card.test.tsx: number keys and Escape act only with the focus inside the card |
| #1261 | B, F | desktop-chat-sender.test.ts: a failed reply that was discarded lets the queue go on; coach-chat-reconnect.spec.ts: Chat opens after a failed first load |
| #1281 | B, F | coach-chat-stop-retry.spec.ts: Discard lets later messages go |
| #1298 | F | coach-chat-notices.spec.ts: the spend limit shows once |
| #1340 | F | page-header-narrow.spec.ts: the whole file |
| #1342 | F | coach-chat-ask.spec.ts: the added question is in view, and it goes to the Coach |
| #1381 | F | coach-chat-send.spec.ts: a message shows once while the Coach works on it |
| #1394 | F | coach-chat-notices.spec.ts: an error goes away when the reply arrives |
| #1395 | B, F | coach-chat-stop-retry.spec.ts: a second press on Stop tries again |
| #1445 | H | coach-chat-plan-creation.test.tsx: the six timing cases |
| #1448 | H | coach-chat-plan-creation.test.tsx: a limit under an hour shows in minutes |
| #1449 | I | coach-timeline-daemon.test.ts: the whole file |
| #1457 | B | coach-chat-delete-history.spec.ts: the first message after Everything shows and gets an answer |
| #1458 | B | desktop-chat-question.test.ts: a saved option continues after Delete history |
| #1459 | F | coach-chat-scroll.spec.ts: older messages load during a change of the feed |
| #1460 | I | coach-timeline-erase-recovery.test.ts: the whole file |
| #1461 | I | coach-timeline-erase-recovery.test.ts: the whole file; memory-flush-outcome.test.ts: the whole file |
| #1462 | G, I | coach-chat-coach-cards.test.tsx: the sync card offers Sign in again or Sync now; coach-timeline-legacy-opener.test.ts: the whole file |
| #1465 | F | coach-chat-send.spec.ts: text that starts with / goes to the Coach, with and without a file, and no menu opens; session.test.ts: the whole file |
| #1469 | F | coach-chat-scroll.spec.ts: Chat follows the newest item after a visit to another page |
| #1473 | B, F | coach-chat-stop-retry.spec.ts: Retry replaces the stopped reply after a restart |
| #1475 | B | coach-chat-delete-history.spec.ts: Plan Change cards and Undo in the range are gone after a restart |
| #1476 | G | coach-chat-plan-change-cards.test.tsx: weeks that do not change fold into one line, and each button says its step |
| #1477 | F | coach-chat-notices.spec.ts: the stopped notice is above the text box; coach-chat-scroll.spec.ts: Jump to latest hides no message |
| #1478 | E, F, G | coach-chat-plan-change.spec.ts: a change for one ride is asked for in Chat; coach-chat-ask.spec.ts: Ask from Calendar names the date |
| #1479 | F, G | coach-chat-composer.test.tsx: the text box grows and Send is off when empty; coach-chat-files.spec.ts: a sixth file says the limit is 5 and the 5 can be sent |
| #1489 | B | coach-chat-waiting-messages.spec.ts: a waiting message can be removed before an AI is connected |
| #1490 | F, G | coach-chat-waiting-messages.spec.ts: with no AI, Retry is off and Remove and Discard work; coach-chat-question-card.test.tsx: with no AI the options are off and Skip works |

### Coverage check

Run it from the repository root. It reads the ids from the spec and from carry-over.md, so it also fails when one of them gets a new id. The scenarios are counted under each story, and the edge cases in their order.

```sh
python3 - <<'PY'
import re
S='specs/004-desktop-chat-simplification'
spec=open(f'{S}/spec.md').read(); carry=open(f'{S}/carry-over.md').read()
ids=[]; story=None; edge=0; inedge=False
for line in spec.splitlines():
    if m:=re.match(r'### User Story (\d+)',line): story=m[1]
    if line.startswith('## ') or line.startswith('### Edge'): inedge='Edge Cases' in line
    if inedge and line.startswith('- **'): edge+=1; ids.append(f'EC-{edge:02d}')
    if (m:=re.match(r'(\d+)\. \*\*Given',line)) and story: ids.append(f'US{story}.{m[1]}')
    if m:=re.match(r'(?:- \*\*|\| )((?:FR|SC|D|C)-\d{3})\b',line): ids.append(m[1])
ids+=[m[1] for l in carry.splitlines() if (m:=re.match(r'\| \[(#\d+)\]',l)) and l.split('|')[3].strip().startswith('Keep')]
tasks=[l for l in open(f'{S}/tasks.md') if re.match(r'- \[.\] T\d+',l)]
build={}; test={}
for l in tasks:
    kind=build if ' BUILD ' in l else test
    for i in re.findall(r'\b(?:US\d+\.\d+|(?:EC|FR|SC|D|C)-\d+)|#\d{4}',l.split('→')[1].split('(proof')[0]): kind.setdefault(i,[]).append(l)
plan=set(re.findall(r'^\| ((?:US|EC-|FR-|SC-|D-|C-|#)[\d.]+) \| [A-Z]',open(f'{S}/plan.md').read(),re.M))
bad=[(i,n) for i in ids for n,s in (('no BUILD',build),('no TEST or CHECK',test),('no row in plan.md',plan)) if i not in s]
extra=sorted((set(build)|set(test)|plan)-set(ids))
from collections import Counter
print(dict(Counter(re.match(r'US|EC|FR|SC|D|C|#',i)[0] for i in ids)),'total',len(ids),'duplicates',len(ids)-len(set(ids)))
print('tasks',len(tasks),'missing',bad,'unknown ids',extra)
raise SystemExit(bool(bad or extra))
PY
```

Its output:

```text
{'D': 18, 'US': 62, 'EC': 16, 'FR': 47, 'SC': 8, 'C': 8, '#': 30} total 189 duplicates 0
tasks 190 missing [] unknown ids []
```
