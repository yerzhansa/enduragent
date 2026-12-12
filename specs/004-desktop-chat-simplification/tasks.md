# Tasks: Desktop Chat simplification

**Input**: [spec.md](spec.md), [plan.md](plan.md), [architecture.md](architecture.md), [carry-over.md](carry-over.md)

**Order**: follow the arrows in [Order and parallel work](#order-and-parallel-work). A part starts when every part that points to it is merged. The parts in one group can run at the same time, because no two of them change the same file. Each part is one pull request into `epic/desktop-chat-simplification`.

## How to read a task

- `[P]`: can run at the same time as the other `[P]` tasks of its part.
- `TEST`: write this test first, and see it fail. `BUILD`: make it pass. `CHECK`: run it and keep the result.
- After the arrow are the ids that the task covers. `US1.2` is scenario 2 of user story 1. `EC-01` to `EC-15` are the edge cases, numbered in the order of the spec. `#1489` is a Keep row of carry-over.md.
- "the whole file" names a test file that exists today. It must stay green, with no change to what it expects.
- **Operator** marks a step that only the maintainer can do.
- Mark a task `[X]` only when its test passes on the pull request.

Every pull request also does the steps in "What every part does" in [plan.md](plan.md#what-every-part-does).

---

## Group 1: A, C and J at the same time

### Part A: contract, feed and room in the frozen files

- [ ] T001 BUILD Record three data folders with the code as it is now, with made-up content and dates in 1998: `waiting`, `reply-running` and `option-saved`. Save them in `packages/coach/tests/fixtures/old-desktop-home/` with the script `packages/coach/tests/helpers/record-old-desktop-home.ts`. Do this before any other task → FR-035 SC-004 (proof: T006, T038, T120)
- [ ] T002 [P] TEST `packages/coach-contract/tests/desktop-chat-contract.test.ts`: each state and change parses, and an unknown field is refused → C-003
- [ ] T003 [P] TEST `packages/coach-client/tests/chat-watch.test.ts`: one long request gets the state, the changes and the ticks → C-003
- [ ] T004 [P] TEST `apps/desktop/tests/new-chat-switch.test.ts`: the new Chat is off by default and its sender does not run → C-006
- [ ] T005 [P] TEST `packages/coach/tests/desktop-chat-feed.test.ts`: local midnight sends the day; a new card is sent within 2 seconds after it is saved; a missed number, a slow window and a new epoch each get a full state → US6.4 FR-028 FR-030 C-003
- [ ] T006 [P] TEST `packages/coach/tests/desktop-chat-state.test.ts`: the first page of 10,000 messages is read within the limit; the state has every part that the coach process owns → SC-006 C-001
- [ ] T007 [P] TEST `packages/coach/tests/desktop-chat-waiting.test.ts`: the oldest card is first; counts each card in the table of B13 and no other → US6.1 FR-025 D-012
- [ ] T008 BUILD Move the chat queue, decision and timeline methods out of `packages/coach-contract/src/rpc.ts` to `packages/coach-contract/src/chat-rpc.ts`. No change in behavior. `rpc.ts` ends at 1,939 lines or fewer → C-001 (proof: T002)
- [ ] T009 BUILD Move the chat handlers out of `packages/coach/src/daemon/rpc-server.ts` to `packages/coach/src/daemon/chat-rpc.ts`. No change in behavior → C-001 (proof: T005)
- [ ] T010 BUILD Move the Chat wiring out of `packages/coach/src/composition.ts` to `packages/coach/src/desktop-chat/wire.ts`. `composition.ts` ends at 1,681 lines or fewer. Add `packages/coach/src/desktop-chat/ports.ts` with everything that parts B, D and E need: the stores of the active bundle, the live intervals.icu client for each call, the account, the clock, the spend limit, the AI access, the invocation coordinator and the usage recorder → D-015 C-001 C-002 (proof: T006, T005)
- [ ] T011 BUILD Add `packages/coach/src/desktop-chat/engine-ports.ts`. It joins the engine ports that `workout-card.ts` and `plan-change-in-reply.ts` return. Add `packages/coach/src/desktop-chat/{workout-card,plan-change-in-reply,sender,actions,start}.ts` as empty versions that do nothing. Do this after part C is merged, because the port types come from there → C-002 C-005 (proof: T004)
- [ ] T012 BUILD Add the switch `ENDURAGENT_NEW_CHAT=1`: `packages/coach/src/desktop-chat/new-chat-switch.ts` for the coach process; `apps/desktop/src/main/security.ts`, `apps/desktop/src/preload/index.ts` and `apps/desktop-renderer/src/global.d.ts` for the window, in the same way as the first day of the week today → C-006 (proof: T004)
- [ ] T013 BUILD Write the contract of architecture section 2 in `packages/coach-contract/src/desktop-chat.ts`, with the five Delete history reasons in `packages/coach-contract/src/coach-timeline.ts` next to `busy` → FR-003 FR-037 C-001 C-003 (proof: T002)
- [ ] T014 BUILD Write `packages/coach/src/desktop-chat/feed.ts`: note the number, hold changes, read, send, flush; a tick every 15 seconds; a full state for a slow window; the day at local midnight → US6.4 FR-028 FR-030 C-003 (proof: T005)
- [ ] T015 BUILD Write `packages/coach/src/desktop-chat/state.ts`. It reads the active bundle directly, also while a config change waits → US5.1 FR-036 SC-006 C-001 C-003 (proof: T006)
- [ ] T016 BUILD Write `packages/coach/src/desktop-chat/waiting.ts` with the table of board B13 → US6.1 FR-025 D-012 (proof: T007)
- [ ] T017 BUILD Add `chat.watch` and `chat.act` to `packages/coach-client/src/{client,call-timeouts}.ts`. `chat.watch` has no time limit, and shutdown ends it first → C-003 (proof: T003)

### Part C: tools and rules for each chat

- [ ] T018 [P] TEST `packages/engine/tests/workout-tool-mode.test.ts`: each chat gets one mode for its tools, its text and its template hash → C-008
- [ ] T019 [P] TEST `packages/engine/tests/chat-prompt-by-tool-mode.test.ts`: no tool text tells the athlete to type /plan or /feedback; the review-card text sends Plan workouts to the Plan Change tool → FR-008 FR-019
- [ ] T020 [P] TEST `packages/engine/tests/turn-context-reply.test.ts`: a tool gets the turn id, the stop signal and the budget of its own reply → EC-05 FR-017
- [ ] T021 [P] TEST `tools/coach-eval/desktop-cases.test.ts`: the different-workout case expects a question first; there are 10 workout and 10 Plan change requests with different words → US2.8 SC-008
- [ ] T022 BUILD Move the tool assembly out of `packages/engine/src/agent/coach-agent.ts` to `packages/engine/src/agent/coach-tool-assembly.ts`. No change in behavior → C-008 (proof: T018)
- [ ] T023 BUILD Add the type WorkoutToolPolicyPort to `packages/engine/src/host-ports.ts`. Build one tool set for each mode in `packages/engine/src/agent/coach-tool-sets.ts`. With no policy, every chat works as today → US2.10 FR-010 D-001 D-017 C-008 (proof: T018, T054)
- [ ] T024 BUILD Choose the rules text and the template hash by the same mode in `packages/engine/src/agent/{system-prompt,coach-agent}.ts`. The review-card text says: one card waits, ask before you replace it, and use the Plan Change tool for a Plan workout → US2.8 FR-013 FR-019 C-008 (proof: T018, T019)
- [ ] T025 BUILD Change the sentence that ends in "with /plan" in `packages/engine/src/agent/plan-creation-tool.ts` to: ask in Chat or use Calendar → FR-008 (proof: T019)
- [ ] T026 BUILD Give tools the reply's turn id, signal and budget through `packages/engine/src/agent/turn-context.ts`, and add the type PlanChangeInReplyPort to `packages/engine/src/host-ports.ts` → EC-05 FR-017 (proof: T020, T064, T063)
- [ ] T027 BUILD Add 20 cases with an active Plan and the desktop tools and text: `tools/coach-eval/desktop-cases.ts`, and `tools/coach-eval/desktop-run.ts` with its own `--max-usd`. It makes no paid call in tests → SC-008 (proof: T021, T143)

### Part J: Feedback form

- [ ] T028 [P] TEST `apps/desktop-renderer/tests/feedback-form.test.tsx`: the note goes to the mailbox with the same fields and limit; the guide describes the Feedback form for desktop → FR-034 FR-047
- [ ] T029 [P] TEST `apps/desktop/tests/e2e/feedback-form.spec.ts`: a sent note is confirmed; a failed note stays in the form; the form works with no AI; the Coach gets no message → US9.1 US9.2 US9.3 FR-034 D-014
- [ ] T030 BUILD Write `apps/desktop-renderer/src/ui/feedback/FeedbackDialog.tsx` and `apps/desktop-renderer/src/feedback/controller.ts` on the bridge that exists (submitAthleteFeedback) → US9.1 US9.2 US9.3 FR-034 D-014 (proof: T028, T029)
- [ ] T031 BUILD Add the Feedback button to `apps/desktop-renderer/src/ui/sidebar/Sidebar.tsx` and its name to `apps/desktop-renderer/src/ui/sidebar/copy.ts` → US9.1 D-014 (proof: T028, T029)
- [ ] T032 BUILD Add the English text under `feedback.` in `packages/i18n/catalogs/en.json`, and the flag `new-chat` with the prefix `feedback` in `packages/i18n/src/unshipped-flags.json` → D-014 (proof: T028)
- [ ] T033 BUILD Change the `/feedback` section of `guides/privacy.md` to the Feedback form for desktop. Telegram keeps its command → FR-047 (proof: T028)

**Checkpoint**: The frozen files have room, the feed answers with the switch on, and the app with the switch off works as today.

---

## Group 2: B, D and E at the same time, after A, C and J

### Part B: queue, sender, questions and Delete history

- [ ] T034 [P] TEST `packages/core/tests/chat-queue-v4.test.ts`: a saved slash-command item is read as an ordinary message; a repeated submission id is accepted once, also after the queue is empty → US1.8 FR-004 FR-008
- [ ] T035 [P] TEST `packages/coach/tests/desktop-chat-sender.test.ts`: a waiting card never stops the sender; waiting messages go in order after the reply; a refused key puts the turn back to waiting; the limit is checked before the claim, never inside a reply; waiting messages go with no window open; the limit in stop mode holds, and the next day, a higher cap or warn mode sends; every saved message reaches the engine; waiting messages go in order, once, after a restart and a lost answer; a failed Stop can be pressed again; a failed reply that was discarded lets the queue go on → US1.1 US1.2 US1.9 US3.5 EC-08 EC-10 FR-002 FR-004 FR-005 C-002 C-005 #1261
- [ ] T036 [P] TEST `packages/coach/tests/desktop-chat-actions.test.ts`: remove takes a message out of the queue before it goes → US1.3 FR-003
- [ ] T037 [P] TEST `packages/coach/tests/desktop-chat-question.test.ts`: an option is one queue item; a message that waited before the question does not answer it; Retry after a reply that asked makes no second question; the first of two answers counts; a message that saw the question answers it and gets one reply; a saved option continues after Delete history → US4.1 EC-02 EC-06 EC-14 FR-022 #1458
- [ ] T038 [P] TEST `packages/coach/tests/desktop-chat-start.test.ts`: a claim that was running opens as stopped; the saved check is cleared in its busy, error and ready state; a Plan Change that waits for approval stays; the three old folders open with all their items → US1.10 US5.7 EC-09 FR-035 SC-004
- [ ] T039 [P] TEST `packages/coach/tests/desktop-chat-delete-history.test.ts`: everything closes the workout and the question; each of the five reasons is named; a range that does not reach the card keeps it → US5.4 US5.5 US5.6 FR-037
- [ ] T040 [P] TEST `apps/desktop-renderer/tests/delete-history-reasons.test.tsx`: the Settings row and the dialog name the reason → FR-037
- [ ] T041 CHECK Run `verification/models/verify-desktop-chat/scripts/check.ts --facts`: it passes, and it names a function that you change on purpose → D-008
- [ ] T042 BUILD Move the schemas of `packages/core/src/agent/chat-queue-store.ts` to `packages/core/src/agent/chat-queue-record.ts`. Add version 4: claim status `waiting`, item kind `option`, `answersQuestionId` and the last 200 accepted ids. Keep a copy of the version 3 file until the new one is checked → US1.8 FR-004 FR-035 D-013 (proof: T034)
- [ ] T043 BUILD Move `runQueue` out of `packages/engine/src/index.ts` to `packages/engine/src/chat-queue-runner.ts`. For `desktop` in the new Chat, run `/` items as ordinary messages and let an open question pass → FR-002 FR-008 D-006 C-005 (proof: T034, T035)
- [ ] T044 BUILD Write `packages/coach/src/desktop-chat/sender.ts` with the four conditions and the order of architecture section 3. Run each reply inside the usage recorder, so that `message_sent` and `coach_reply_finished` are still counted → US1.1 US1.2 US1.9 US3.5 EC-08 EC-10 EC-11 FR-002 FR-004 FR-005 FR-006 SC-001 D-001 C-002 #1261 (proof: T035)
- [ ] T045 BUILD Write `packages/coach/src/desktop-chat/actions.ts` for send, remove, stop, retry, discard, answer an option and skip. Workout presses go to the workout card module of part D → US1.3 US1.4 US1.5 EC-14 FR-003 FR-005 FR-006 FR-021 #1281 #1395 #1489 (proof: T036, T035)
- [ ] T046 BUILD Move the decision code out of `packages/engine/src/agent/coach-agent.ts` to `packages/engine/src/agent/coach-decisions.ts`. Add the answer kind `message` in `packages/coach-contract/src/coach-decision.ts` and `packages/engine/src/agent/coach-decision-tool.ts`. An option is a queue item → US4.1 US4.2 US4.5 EC-01 EC-02 EC-03 EC-06 FR-022 D-002 D-013 #1458 (proof: T037)
- [ ] T047 BUILD Write `packages/coach/src/desktop-chat/start.ts` with the table "Data from the old version" of architecture section 6 → US1.10 US4.4 US5.7 EC-09 FR-035 SC-004 #1473 (proof: T038)
- [ ] T048 BUILD Give the five reasons and close the workout in `packages/coach/src/coach-timeline/delete-history.ts`, while the sender is held → US5.4 US5.5 US5.6 FR-037 #1457 #1475 (proof: T039)
- [ ] T049 BUILD Show the reasons of board B71 in `apps/desktop-renderer/src/settings/conversation-history-controller.ts` and `apps/desktop-renderer/src/ui/settings/ConversationHistory.tsx`, with their English text in `packages/i18n/catalogs/en.json` → US5.5 FR-037 (proof: T040)
- [ ] T050 BUILD Write the source fingerprints for parts A and B in the new file `verification/models/verify-desktop-chat/scripts/facts.ts`, in the way of `verification/models/verify-desktop-chat-turn-queue/scripts/facts.ts`, and read them in `verification/models/verify-desktop-chat/scripts/check.ts` with a new option, `--facts`, that needs no Java → D-008 C-002 (proof: T041)

### Part D: workout set in the coach process

- [ ] T051 [P] TEST `packages/core/tests/workout-change-sets-desktop.test.ts`: a press that names an old revision gets changed; prepare works with no account → US2.7 US2.9 FR-012
- [ ] T052 [P] TEST `packages/coach/tests/desktop-chat-workout-card.test.ts`: a different workout does not change the waiting card without replace; Stop during a preparation leaves no card; a workout whose day passed cannot be sent; a card for another account cannot be sent; a change updates the one card; a Plan workout cannot be put on the workout card → US2.8 EC-04 EC-12 EC-13 FR-013 FR-019 FR-030
- [ ] T053 [P] TEST `packages/coach/tests/desktop-chat-workout-failures.test.ts`: no write without a press on Send; a lost answer is looked up before another write; two presses write once; every failure in the list ends with no write without Send and none twice → US2.2 US2.4 EC-14 FR-010 FR-012 SC-002 D-001
- [ ] T054 [P] TEST `packages/coach/tests/desktop-chat-tools.test.ts`: the desktop Telegram bot asks before it writes, and cancel writes nothing; text in a file, a ride or a note that says to send writes nothing and approves nothing; the desktop Chat never has a direct write tool, with and without a key → US2.10 EC-15 FR-010 D-017 C-008
- [ ] T055 [P] TEST `packages/core/tests/usage-events-workout-review.test.ts`: a sent workout in the coach process reaches the event sender; the four events carry no workout content, and Chat records no change_set_decided → FR-046
- [ ] T056 BUILD Move the send and recovery code out of `packages/core/src/workout-change-sets/service.ts` to `packages/core/src/workout-change-sets/execute.ts`. No change in behavior → FR-012 (proof: T051)
- [ ] T057 BUILD In `packages/core/src/workout-change-sets/`: open a set with no account. Save the account before the first write. Keep the record when the account changes. Use the folder `workout-change-sets/desktop/` for Chat → US2.9 EC-13 FR-010 (proof: T051, T052)
- [ ] T058 BUILD In `packages/core/src/workout-change-sets/service.ts`, accept a set id, a revision and a press: `send`, `retry-remaining`, `check-again`, `cancel` and `dismiss`. Telegram and the terminal keep their tokens → US2.4 US2.6 US2.7 EC-14 FR-012 (proof: T051, T053)
- [ ] T059 BUILD Give each new workout a fixed `uid` in `packages/core/src/workout-change-sets/calendar.ts` and create it with `upsertOnUid: true`. Look first before a second write → US2.4 FR-012 SC-002 (proof: T051, T053)
- [ ] T060 BUILD Write `packages/coach/src/desktop-chat/workout-card.ts`: the card view, its time line entry, presses, the mismatch, `expired` from the day and the account, and the close by Delete history → US2.1 US2.3 US2.8 US5.4 EC-04 EC-07 EC-12 EC-13 FR-011 FR-013 FR-014 FR-015 FR-019 FR-030 (proof: T052, T053)
- [ ] T061 BUILD Return the review-card mode for `desktop` and the confirmation mode for `telegram:` from `packages/coach/src/desktop-chat/workout-card.ts`, only when the switch is on → US2.2 US2.10 EC-15 FR-010 D-017 C-008 (proof: T054)
- [ ] T062 BUILD Add `workout_review_shown`, `_sent`, `_canceled` and `_failed` to the events and to the Chat row of the page catalog in `packages/coach-contract/src/usage-events.ts`, to the Coach row of `guides/privacy.md` and to the allowed keys in `packages/core/tests/usage-events-privacy.test.ts`. The coach process records them, not the window → FR-046 (proof: T055)

### Part E: Plan Change check in the reply

- [ ] T063 [P] TEST `packages/coach/tests/desktop-chat-plan-change-in-reply.test.ts`: unclear returns the question; one waiting Plan Change returns one-at-a-time and makes no second card; Stop ends the check and no card comes later; Retry after a reply that made a card makes no second card; the check runs inside the reply → US3.2 US3.3 EC-05 EC-06 FR-017
- [ ] T064 [P] TEST `packages/engine/tests/intent-translation-in-reply.test.ts`: each call counts in the reply budget and in the spend ledger → FR-017 D-018
- [ ] T065 BUILD Give the translator a signal, a budget and the spend ledger in `packages/engine/src/intent-translation.ts`. Its 30 seconds stay as the upper limit → FR-017 D-018 (proof: T064)
- [ ] T066 BUILD Move the parts of `packages/coach/src/plan-change-operations.ts` that the reply needs to `packages/coach/src/plan-change-preview.ts`. No change in behavior → FR-017 FR-018 (proof: T063)
- [ ] T067 BUILD Write `packages/coach/src/desktop-chat/plan-change-in-reply.ts`. It looks for a waiting Plan Change first, uses the translator of the bundle that runs the reply, and takes its command id from the turn id → US3.1 US3.2 US3.3 US3.4 US3.6 EC-05 EC-06 FR-017 FR-018 FR-020 #1478 (proof: T063)
- [ ] T068 BUILD Return the result to the Coach in `packages/engine/src/agent/plan-change-request-tool.ts`. With the switch off, the tool works as today → US3.2 FR-017 FR-019 (proof: T063, T064)

**Checkpoint**: With the switch on, a test client can send, stop, answer, send a workout and ask for a Plan change, with no window.

---

## Group 3: F, after B. It does not wait for D and E

### Part F: window base

- [ ] T069 [P] TEST `apps/desktop-renderer/tests/coach-chat-feed.test.ts`: the window reads the state again after a gap, 40 seconds of silence or a new epoch → C-003
- [ ] T070 [P] TEST `apps/desktop-renderer/tests/coach-chat-outbox.test.ts`: only messages that are not accepted are kept, and each one goes when it is accepted → C-004
- [ ] T071 [P] TEST `apps/desktop-renderer/tests/coach-chat-draft.test.ts`: unsent text survives a page change and a lost save → FR-007 #1260
- [ ] T072 [P] TEST `apps/desktop-renderer/tests/coach-chat-notice.test.tsx`: the order of notices is fixed, also during Plan creation; an error from one action is not a notice → FR-026 D-011
- [ ] T073 [P] TEST `apps/desktop-renderer/tests/coach-chat-markdown.test.ts`: each Markdown form of today, long replies and unsafe links (no spec id: the board B02 text style) → support
- [ ] T074 [P] TEST `apps/desktop-renderer/tests/coach-chat-composer.test.tsx`: Send is off only when empty or while a file is not ready; a busy card does not turn off the text box; the text box grows and Send is off when empty → FR-001 C-005 #1479
- [ ] T075 [P] TEST `apps/desktop-renderer/tests/coach-chat-conversation.test.tsx`: an item with the same id shows once → #1260
- [ ] T076 [P] TEST `apps/desktop-renderer/tests/coach-chat-size.test.ts`: the rows, the total and the 800 lines hold → SC-007
- [ ] T077 [P] TEST `apps/desktop/tests/e2e/coach-chat-send.spec.ts`: two messages sent during a reply show as waiting and go in order; text that starts with / goes to the Coach, with and without a file, and no menu opens; a reply finished while the window was closed shows when it opens; a message shows once while the Coach works on it → US1.2 US1.7 EC-08 FR-008 D-006 #1381 #1465
- [ ] T078 [P] TEST `apps/desktop/tests/e2e/coach-chat-stop-retry.spec.ts`: Stop keeps the written part with Retry and Discard; Retry replaces the stopped reply and the message shows once; after a quit the reply is stopped and the later message waits; a second press on Stop tries again; Discard lets later messages go; Retry replaces the stopped reply after a restart → US1.4 US1.5 US1.10 EC-09 FR-005 FR-006 #1281 #1395 #1473
- [ ] T079 [P] TEST `apps/desktop/tests/e2e/coach-chat-waiting-messages.spec.ts`: a removed message is never sent; a message goes by itself after the key is fixed; messages wait with no AI and go when one is connected; each waiting message says why it waits; with no AI, Retry is off and Remove and Discard work; a waiting message can be removed before an AI is connected → US1.3 US1.9 EC-11 FR-003 FR-006 #1489 #1490
- [ ] T080 [P] TEST `apps/desktop/tests/e2e/coach-chat-reconnect.spec.ts`: Chat shows the current state after the coach process comes back, and the text is still there; unsent text is saved again after the connection returns; Chat opens after a failed first load → US1.6 #1246 #1261
- [ ] T081 [P] TEST `apps/desktop/tests/e2e/coach-chat-notices.spec.ts`: the reply that reaches the daily limit ends, and the next message waits with the notice; the next notice shows when the first is solved; the stopped notice is above the text box; an error goes away when the reply arrives; each provider failure says what went wrong and what to do; the spend limit shows once → US3.5 US6.3 #1232 #1298 #1394 #1477
- [ ] T082 [P] TEST `apps/desktop/tests/e2e/coach-chat-scroll.spec.ts`: older messages load to the first one and the view does not jump; a new message leaves the view in place and shows Jump to latest; Jump to latest hides no message; Chat follows the newest item unless the athlete scrolled up; Chat follows the newest item after a visit to another page; older messages load during a change of the feed → US5.2 US5.3 FR-024 FR-029 FR-036 #1459 #1469 #1477
- [ ] T083 [P] TEST `apps/desktop/tests/e2e/coach-chat-ask.spec.ts`: Ask the coach adds its text below unsent text with the cursor after it; Ask from Calendar names the date; the added question is in view, and it goes to the Coach → US10.5 FR-009 D-010 #1342 #1478
- [ ] T084 BUILD Write all English text of the Release 1 boards under `coachChat.` in `packages/i18n/catalogs/en.json`, for parts F, G, K and H. Add the prefix `coachChat` to the flag `new-chat`. Review the copy now: this is the final English text → US7.4 FR-026 (proof: T072, T111)
- [ ] T085 BUILD Write the control files: `apps/desktop-renderer/src/coach-chat/{feed,state,actions,outbox,draft,older,notice,rows}.ts` and `apps/desktop-renderer/src/state/coach-chat-slice.ts` → US1.6 US6.3 FR-004 FR-007 FR-026 FR-028 FR-036 D-011 C-003 C-004 C-005 #1246 #1260 #1261 (proof: T069, T070, T071, T072, T080)
- [ ] T086 BUILD Copy `chat/markdown.ts` to `apps/desktop-renderer/src/coach-chat/markdown.ts` without its 27 non-null assertions → SC-007 (proof: T073)
- [ ] T087 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/{ChatView,Conversation,Composer,WaitingMessages,Messages,WaitingLine,StarterPrompts,NoticePlace}.tsx`, `apps/desktop-renderer/src/ui/coach-chat/copy.ts` and `apps/desktop-renderer/src/ui/coach-chat/cards/CardShell.tsx`. Add empty versions of the files of G, K and H, so that those parts change only their own files → US1.2 US1.4 US1.5 US1.7 US5.2 US5.3 US6.1 US6.2 US6.3 EC-08 EC-09 EC-10 FR-001 FR-003 FR-005 FR-006 FR-008 FR-024 FR-025 FR-027 FR-029 SC-003 D-003 D-004 D-006 #1232 #1281 #1298 #1340 #1381 #1394 #1395 #1459 #1465 #1469 #1473 #1477 #1479 #1490 (proof: T074, T075, T077, T078, T079, T081, T082)
- [ ] T088 BUILD Choose the old or the new Chat in `apps/desktop-renderer/src/{app/Shell.tsx,boot.ts,page-wiring.ts,state/store.ts}`. Give Calendar, Activity review and the Plan store a small shared file, `apps/desktop-renderer/src/plan/plan-change-view.ts`, in place of their imports from the old Chat: `apps/desktop-renderer/src/calendar/{wiring,life-happened-wiring,coach-change-controller}.ts`, `apps/desktop-renderer/src/activity-review/wiring.ts` and `apps/desktop-renderer/src/state/plan-slice.ts` → US10.5 FR-009 D-010 C-006 #1342 #1478 (proof: T083)
- [ ] T089 BUILD Add `newChat` to `apps/desktop/tests/helpers/{hidden-chat-app,real-coach-app,desktop-fixture,coach-setup}.ts` and a fake feed in `apps/desktop/tests/helpers/new-chat-feed.ts` that can send every card kind of the contract, so that G, K and H do not change it. Move the old tests of part F in the plan's table to the new Chat → SC-005 (proof: T077)
- [ ] T090 BUILD Put the rows of the spec's table in `apps/desktop-renderer/tests/coach-chat-size.test.ts`. Rows of parts that are not built yet count as 0 → SC-007 (proof: T076)

**Checkpoint**: With the switch on, the athlete can talk to the Coach in the new window.

---

## Group 4: G, K and H at the same time, after D, E and F

### Part G: cards and files

- [ ] T091 [P] TEST `apps/desktop-renderer/tests/coach-chat-plan-change-cards.test.tsx`: a paused Plan Change says why on the card; the full card, one workout, choice for today, kept edit and Undo are there; the main action is first; weeks that do not change fold into one line, and each button says its step → US3.6 FR-020 FR-027 #1476
- [ ] T092 [P] TEST `apps/desktop-renderer/tests/coach-chat-coach-cards.test.tsx`: a decided card is one line; every card that asks uses one style with the main action first; the sync card offers Sign in again or Sync now → US6.5 FR-027 D-004 #1462
- [ ] T093 [P] TEST `apps/desktop-renderer/tests/coach-chat-question-card.test.tsx`: with no AI the options are off and Skip works; number keys and Escape act only with the focus inside the card → FR-021 FR-023 #1260 #1490
- [ ] T094 [P] TEST `apps/desktop-renderer/tests/coach-chat-setup-card.test.tsx`: the setup card, the key card and the free-model card show in their ADR-0095 states → EC-11
- [ ] T095 [P] TEST `apps/desktop-renderer/tests/coach-chat-attachments.test.tsx`: choose, paste and drop add a file with the limits of today → FR-033
- [ ] T096 [P] TEST `apps/desktop/tests/e2e/coach-chat-plan-change.spec.ts`: a possible change shows one card and the Plan changes only after approval; an unclear request is asked about in the conversation and answered in the text box; a second request makes no second card; a paused Plan Change leaves the notice place free; a change for one ride is asked for in Chat → US3.1 US3.2 US3.3 US3.6 FR-018 #1478
- [ ] T097 [P] TEST `apps/desktop/tests/e2e/coach-chat-question.spec.ts`: one click saves the answer and the Coach continues; a typed message is saved as the answer and gets one reply; Escape and number keys outside the card leave the question open; an open question is still open after a restart; Escape inside the card and Skip close it as skipped; a message about something else is saved as the answer; a long answer with a file is one message and one reply → US4.1 US4.2 US4.3 US4.4 US4.5 EC-01 EC-03 FR-021 FR-022 D-002 D-013
- [ ] T098 [P] TEST `apps/desktop/tests/e2e/coach-chat-files.spec.ts`: a sixth file says the limit is 5 and the 5 can be sent; a file that cannot be read says why and can be removed; a file with several workouts asks for one; text and files are there after a restart → US8.1 US8.2 US8.3 US8.4 FR-007 #1479
- [ ] T099 [P] TEST `apps/desktop/tests/e2e/coach-chat-cards.spec.ts`: a card about today changes at midnight with the app open; a decided card stays one line after a restart; a card from the daily job shows within 2 seconds → US6.4 US6.5 FR-028
- [ ] T100 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/plan-change/{PlanChangeCard,OneWorkoutCard,TodayChoice,PlanReference,decided}.tsx` and `apps/desktop-renderer/src/ui/coach-chat/plan-change/text.ts` → US3.1 US3.3 US3.4 US3.6 US6.5 FR-018 FR-020 FR-027 D-004 #1476 #1478 (proof: T091, T096)
- [ ] T101 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/cards/{CoachCards,PlanCards}.tsx` and `apps/desktop-renderer/src/ui/coach-chat/cards/text.ts` → US6.4 US6.5 FR-027 FR-028 FR-030 #1462 (proof: T092, T099)
- [ ] T102 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/QuestionCard.tsx` → US4.1 US4.3 US4.5 FR-021 FR-022 FR-023 D-002 D-013 #1260 #1490 (proof: T093, T097)
- [ ] T103 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/SetupCard.tsx` with the ADR-0095 states, and put `apps/desktop-renderer/src/ui/onboarding/CoachSetupCard.tsx` in the new card shell → US1.9 EC-11 FR-026 (proof: T094, T079)
- [ ] T104 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/Attachments.tsx` → US8.1 US8.2 US8.3 US8.4 FR-007 FR-033 D-003 #1479 (proof: T095, T098)
- [ ] T105 BUILD Move these tests to the new Chat: `apps/desktop/tests/e2e/{chat-composer-attachments,chat-during-ride-import,chat-qa-plan-cards,coach-proactive-cards,open-on-coach,openrouter-free-route,openrouter-sign-in,pages-with-no-ai,plan-change,plan-change-apply-written,plan-change-daily-choice,plan-change-events,plan-change-ftp,plan-change-kept-edit,plan-change-race-window,plan-change-route,plan-change-sync-age,plan-change-sync-age-old-ride,plan-change-text,plan-change-undo,slice1-readiness-gates}.spec.ts` and `apps/desktop/tests/{chat-decision-continuation,chat-panels,chat-attachment-lifecycle}.integration.test.ts` → SC-005 (proof: T096)

### Part K: workout card in the window

- [ ] T106 [P] TEST `apps/desktop-renderer/tests/coach-chat-workout-card.test.tsx`: an expired card offers only Dismiss; the card shows date, duration, power, chart and steps, and the mismatch; every state of B23 and B24 has its text and its buttons; steps that repeat look different from steps that do not → EC-12 FR-011 FR-014 FR-016
- [ ] T107 [P] TEST `apps/desktop/tests/e2e/coach-chat-workout.spec.ts`: the 4 x 10 request shows one card that says the steps add up to 1h 30m; make it 50 min changes the same card; Send with no intervals.icu says so and offers Connect; a start with no key and no network still shows the card, and Send works after connect; Stop while the Coach prepares a workout leaves no card; Send to intervals.icu works while the limit holds messages; the card is there after a restart with no AI call → US2.1 US2.3 US2.5 US2.9 EC-04 EC-10 FR-015
- [ ] T108 [P] TEST `apps/desktop/tests/e2e/coach-chat-workout-failures.spec.ts`: nothing is written before Send; a quit or a lost answer during a send writes no workout twice; one refused workout of three leaves two sent and offers a retry; a card that changes at the click is not sent; Stop leaves a running send alone → US2.2 US2.4 US2.6 US2.7 EC-07
- [ ] T109 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/workout/{WorkoutCard,PowerChart,steps}.tsx` and `apps/desktop-renderer/src/ui/coach-chat/workout/text.ts` → US2.1 US2.3 US2.5 US2.6 US2.7 US2.9 EC-07 EC-12 FR-011 FR-012 FR-014 FR-015 FR-016 (proof: T106, T107, T108)
- [ ] T110 BUILD Add a fake intervals.icu calendar for the real app in `apps/desktop/tests/helpers/workout-calendar-fake.ts`. It can lose an answer, refuse one workout and keep a write for later → US2.4 SC-002 (proof: T108)

### Part H: Plan creation in the window

- [ ] T111 [P] TEST `apps/desktop-renderer/tests/coach-chat-plan-creation.test.tsx`: the text box hint is translated while the Draft is open; the three steps and the Draft match the ADR-0094 content; a limit under an hour shows in minutes; the six timing cases → US7.4 FR-032 #1445 #1448
- [ ] T112 [P] TEST `apps/desktop/tests/e2e/coach-chat-plan-creation.spec.ts`: every step and the Draft have exactly one Discard, inside the card; the key notice shows while Plan creation is open; the Coach changes the open Draft in place → US7.1 US7.2 US7.3 FR-032 D-005
- [ ] T113 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/plan-creation/`: the files of architecture section 7, as copies of `apps/desktop-renderer/src/ui/chat/plan-creation/` that lose the header, the second Discard and the state copies. The week step and the Draft chips share one set of controls → US7.1 US7.3 US7.4 FR-032 D-005 #1448 (proof: T111, T112)
- [ ] T114 BUILD Write `apps/desktop-renderer/src/coach-chat/plan-creation.ts` on the Plan creation requests of today. **Activate** names the Draft on the screen → US7.2 US7.3 FR-001 FR-032 #1445 (proof: T111, T112)
- [ ] T115 BUILD Move these tests to the new Chat: `apps/desktop/tests/e2e/{plan-creation-approve,plan-creation-coach-change,plan-creation-draft-changed,plan-creation-draft-changes,plan-creation-draft-chips,plan-creation-draft-ftp,plan-creation-draft-view,plan-creation-goal,plan-creation-limits,plan-creation-narrow-window,plan-creation-timing,plan-creation-usage-events,plan-creation-v1-conversion,plan-creation-week,plan-ftp-at-approve,replace-plan-clears-change-draft}.spec.ts` → SC-005 (proof: T112)

**Checkpoint**: The new Chat does everything that Release 1 needs.

---

## Group 5: I, after G, K, H and J

### Part I: remove the old Chat

- [ ] T116 [P] TEST `apps/desktop-renderer/tests/one-chat.test.ts`: no search, jump to a date, side panel, / menu or first-sync card is left; Release 1 shows no Release 2 control; no old Chat file, request or switch is left → FR-031 D-007 D-009 D-015 D-016 C-006
- [ ] T117 [P] TEST `apps/desktop/tests/e2e/coach-chat-every-state.spec.ts`: a message goes to the Coach while a Plan Change, a question or a workout waits; deciding the workout leaves the Plan Change, and the reverse; every typed message arrives once → US1.1 US3.4 FR-001 FR-002 SC-001 D-001
- [ ] T118 [P] TEST `apps/desktop/tests/e2e/coach-chat-calm-screen.spec.ts`: N waiting opens the oldest card; three notices show one; at most five rows are outside the conversation → US6.1 US6.2 FR-024 FR-025 SC-003 D-003
- [ ] T119 [P] TEST `apps/desktop/tests/e2e/coach-chat-delete-history.spec.ts`: Everything clears messages, cards, waiting workouts and questions, and keeps the Plan and a waiting Plan Change; a workout that is being sent refuses the delete and says so; older than 90 days keeps today's workout card, and it can still be sent; the first message after Everything shows and gets an answer; Plan Change cards and Undo in the range are gone after a restart → US5.4 US5.5 US5.6 FR-037 #1457 #1475
- [ ] T120 [P] TEST `apps/desktop/tests/e2e/coach-chat-old-data.spec.ts`: a / message from the old version waits as a normal message and can be removed; the conversation and the Plan of the old version are there; an old Plan Change check is gone and a new request works; every message, card, waiting item and Plan of the old folders is there → US1.8 US5.1 US5.7 FR-035 SC-004
- [ ] T121 [P] TEST `apps/desktop/tests/e2e/coach-long-conversation.spec.ts`: with 10,000 messages the newest show within 1 second → SC-006
- [ ] T122 [P] TEST Keep `packages/coach/tests/coach-timeline-erase-recovery.test.ts` green, with no change to what it expects → #1460 #1461
- [ ] T123 [P] TEST Keep `packages/engine/tests/memory-flush-outcome.test.ts` green, with no change to what it expects → #1461
- [ ] T124 [P] TEST Keep `packages/coach/tests/coach-timeline-daemon.test.ts` green, with no change to what it expects → #1449
- [ ] T125 [P] TEST Keep `packages/coach/tests/coach-timeline-legacy-opener.test.ts` green, with no change to what it expects → #1462
- [ ] T126 [P] TEST Keep `packages/engine/tests/claude-cli/session.test.ts` green, with no change to what it expects → #1465
- [ ] T127 [P] TEST Keep `packages/engine/tests/conversation-search-tool.test.ts` green, with no change to what it expects → FR-038 C-007
- [ ] T128 [P] TEST Keep `apps/desktop/tests/e2e/page-header-narrow.spec.ts` green, with no change to what it expects → #1340
- [ ] T129 [P] TEST Keep `packages/coach/tests/desktop-telegram-runtime.test.ts` green, with no change to what it expects → D-006
- [ ] T130 CHECK Run `verification/models/verify-desktop-chat/scripts/check.ts --facts` and the checks of the other models that part I changed. Full TLC runs need Java 11 or newer → D-008
- [ ] T131 BUILD Make the new Chat the only one. Remove the switch `ENDURAGENT_NEW_CHAT` from `packages/coach/src/desktop-chat/{new-chat-switch,wire,workout-card,plan-change-in-reply}.ts`, `apps/desktop/src/main/security.ts`, `apps/desktop/src/preload/index.ts`, `apps/desktop-renderer/src/{global.d.ts,app/Shell.tsx,boot.ts,page-wiring.ts,state/store.ts}`, `packages/engine/src/agent/plan-change-request-tool.ts`, `packages/engine/src/chat-queue-runner.ts` and `apps/desktop/tests/helpers/` → D-015 C-006 (proof: T116)
- [ ] T132 BUILD Delete the old window code: `apps/desktop-renderer/src/chat/`, `apps/desktop-renderer/src/ui/chat/`, `apps/desktop-renderer/src/{state/chat-slice.ts,state/chat-stream.ts,state/coach-card-slice.ts,state/adapters/chat.ts,turn-state.ts,plan/chat-card.ts}`, and their tests in `apps/desktop-renderer/tests/`. Move what other pages still need first → FR-031 D-009 D-015 D-016 C-006 C-007 (proof: T116, T076)
- [ ] T133 BUILD Delete the requests that only the old Chat used, from `packages/coach-contract/src/chat-rpc.ts`, `packages/coach/src/daemon/chat-rpc.ts`, `packages/coach-client/src/call-timeouts.ts` and `packages/engine/src/index.ts`. Keep the stored message search and the Coach's search tool → FR-038 D-015 C-001 C-007 (proof: T116, T127)
- [ ] T134 BUILD Remove the old busy reason from `packages/coach-contract/src/coach-timeline.ts`, and the answer-box check from `packages/coach-contract/src/chat-rpc.ts` and `packages/coach/src/plan-change-operations.ts` → US5.7 D-015 (proof: T116, T119)
- [ ] T135 BUILD Move the other end-to-end tests in `apps/desktop/tests/e2e/` to the new Chat. Delete `apps/desktop/tests/e2e/{chat-composer-locked-editor,chat-retry-during-plan-question,chat-slash-sync-needs-intervals,coach-search,coach-jump-to-date}.spec.ts`, and take the search test out of `apps/desktop/playwright.e2e.config.ts` → FR-031 SC-005 (proof: T116, T117)
- [ ] T136 BUILD Keep the coach process code that the Keep rows name, with no change: `packages/coach/src/coach-timeline/`, the import of old conversations and the memory flush → #1449 #1460 #1461 #1462 (proof: T122, T123, T124, T125)
- [ ] T137 BUILD Delete the five old models `verification/models/verify-desktop-chat-{turn-queue,plan-changes,coach-decisions,plan-creation,attachments-hydration}/`. Fix the entries of `verification/models/verify-calendar-wiring/` and `verification/models/verify-intervals-sync-model/` that name old Chat files. Add fingerprints for parts D, E and H to `verification/models/verify-desktop-chat/scripts/facts.ts`. Read the changed functions again and update the fingerprints of the models that stay: `verification/models/{verify-workout-change-sets,verify-workout-preparation-turns,verify-npm-cli-lifecycle,verify-coach-change,verify-desktop-coach-timeline,verify-calendar-life-happened}/` → D-008 D-015 (proof: T130)
- [ ] T138 BUILD Remove old Chat entries from `tools/code-quality-baseline.json`, `tools/ui-tokens-baseline.json` and `apps/desktop-renderer/tests/class-string-guard.test.ts` → SC-007 (proof: T116, T076)
- [ ] T139 BUILD Remove the English texts that no code uses any more, such as the `/` menu and search, from all files in `packages/i18n/catalogs/` → FR-008 FR-031 (proof: T116)
- [ ] T140 BUILD Add the changeset for Release 1 with a `User-facing:` line in `.changeset/` → D-007 D-008 (proof: T116)

**Checkpoint**: There is one Chat.

---

## Group 6: L, after I

### Part L: translations and release checks

- [ ] T141 CHECK Run `pnpm check:catalogs` and `pnpm i18n:check` with no flag in `packages/i18n/src/unshipped-flags.json`: all 17 languages are complete → D-008
- [ ] T142 CHECK Run `apps/desktop-renderer/tests/coach-chat-size.test.ts` and `wc -l` on the Chat folders → SC-007
- [ ] T143 CHECK **Operator:** set the spend limit first. Then run `tools/coach-eval/desktop-run.ts` for each model: at least 19 of 20 requests go to the right tool. Add the table to `tools/coach-eval/RESULTS.md` → SC-008
- [ ] T144 CHECK For each Keep row of `specs/004-desktop-chat-simplification/carry-over.md`: its test is green, and the pull request of its part has a run that fails without the behavior. Put the table in the umbrella pull request → SC-005
- [ ] T145 CHECK Compare every Release 1 board with the app, light, dark and 760 px: `render-boards.ts`, `dom-sampler.ts` and `audit-parity.ts` in `verification/models/verify-design-parity/scripts/`. List each difference and its reason → D-008
- [ ] T146 CHECK Run `verification/models/verify-desktop-chat/scripts/check.ts` with every rule on and each planted fault. It needs Java 11 or newer and about half an hour → D-008
- [ ] T147 BUILD Translate `coachChat.` and `feedback.` into the 16 other languages in `packages/i18n/catalogs/` with the translation skill. Then remove the flag `new-chat` from `packages/i18n/src/unshipped-flags.json`. The English text is final at this point → US7.4 D-008 (proof: T141)
- [ ] T148 BUILD Fix any size row that is over in `apps/desktop-renderer/src/coach-chat/` and `apps/desktop-renderer/src/ui/coach-chat/`, by moving or cutting lines. The total stays at 9,000 → SC-007 (proof: T142)
- [ ] T149 CHECK Run all acceptance scenarios of Release 1 in the real app, light and dark, and save one screenshot or video for each → D-008 SC-001
- [ ] T150 CHECK Record the before and after videos of the main flows, and attach them to the umbrella PR → D-008
- [ ] T151 CHECK **Operator:** run the live intervals.icu test in the plan: send, check, delete, and the same `uid` two times → D-008 SC-002
- [ ] T152 CHECK **Operator:** publish the new website privacy page with the release. It is in another repository → FR-046 FR-047
- [ ] T153 CHECK Merge `origin/main` into the epic branch, run `pnpm check`, the strict checks and the full test suite, and wait for CI on #1511 → D-008 SC-005
- [ ] T154 CHECK **Operator:** approve Release 1, and the merge of #1511 → D-008

**Checkpoint**: Release 1 is ready for the maintainer.

---

## Release 2

### Part M: custom workouts in the coach process (Release 2)

- [ ] T155 [P] TEST `packages/coach/tests/custom-workouts.test.ts`: changing, ending or replacing a Plan keeps custom workouts; keep and restore after a change in intervals.icu; the two Calendar events carry no workout content → FR-040 FR-042 FR-046
- [ ] T156 [P] TEST `packages/coach/tests/desktop-chat-same-day.test.ts`: a failed send does not mark the Plan ride → US11.3 FR-043
- [ ] T157 CHECK Run `verification/models/verify-desktop-chat/scripts/check.ts` with Replace in the model and its own check → FR-043
- [ ] T158 BUILD Extend the model in `verification/models/verify-desktop-chat/model/` with Replace and a new check: a Plan ride is marked Replaced only after the send succeeded → US11.3 FR-043 (proof: T157)
- [ ] T159 BUILD Write `packages/coach-contract/src/custom-workout.ts` and `packages/coach/src/custom-workouts/{read,remove,changed}.ts`. They read sent sets and the synced calendar, and they do not need a Plan → US10.1 US10.2 US10.3 US10.4 FR-039 FR-040 FR-041 FR-042 (proof: T155)
- [ ] T160 BUILD Add the same-day choice to `packages/coach/src/desktop-chat/workout-card.ts` and mark the Plan ride after the send → US11.1 US11.2 US11.3 FR-043 (proof: T156)
- [ ] T161 BUILD Add `calendar_custom_opened` and `calendar_custom_removed` to `packages/coach-contract/src/usage-events.ts` and `guides/privacy.md` → FR-046 (proof: T155)

### Part N: Calendar and the same-day choice (Release 2)

- [ ] T162 [P] TEST `apps/desktop-renderer/tests/calendar-custom-workouts.test.tsx`: Plan time and Custom time are separate; the details show steps, state, Ask the coach and Remove → FR-039 FR-041
- [ ] T163 [P] TEST `apps/desktop/tests/e2e/calendar-custom-workouts.spec.ts`: custom workouts show with no Plan; a custom workout stays when the Plan is changed, ended or replaced; a workout changed in intervals.icu can be kept or restored; Remove asks first, then removes it in both places; names stay inside their tiles while the details are open → US10.1 US10.2 US10.3 US10.4 FR-039 FR-045
- [ ] T164 [P] TEST `apps/desktop/tests/e2e/coach-chat-same-day.spec.ts`: Add alongside is selected first; Replace marks the Plan ride after the send; the Sent line opens the workout in Calendar → US11.1 US11.2 FR-043 FR-044
- [ ] T165 BUILD Show custom workouts in `apps/desktop-renderer/src/ui/calendar/CalendarGrid.tsx` and `apps/desktop-renderer/src/calendar/grid.ts`, with the **Custom** badge and two separate times → US10.1 US10.2 FR-039 FR-045 (proof: T162, T163)
- [ ] T166 BUILD Write `apps/desktop-renderer/src/ui/calendar/CustomWorkoutSheet.tsx` and `apps/desktop-renderer/src/calendar/custom-workout-controller.ts`: steps, state, **Ask the coach**, **Remove…**, keep or restore → US10.3 US10.4 FR-041 FR-042 (proof: T162, T163)
- [ ] T167 BUILD Add **Add alongside**, **Replace** and the link in the Sent line to `apps/desktop-renderer/src/ui/coach-chat/workout/WorkoutCard.tsx`. The row has 60 lines for this → US11.1 US11.2 FR-043 FR-044 (proof: T164)

### Part O: Release 2 checks

- [ ] T168 CHECK Run every acceptance scenario of user stories 10 and 11 in the real app, light and dark, and compare every Release 2 board. Videos go in the Release 2 umbrella pull request → D-007
- [ ] T169 BUILD Translate the Release 2 text, run the release checks for Release 2, and add its changeset in `.changeset/` → D-007 D-008 (proof: T168)
- [ ] T170 CHECK **Operator:** run the live test for Release 2: replace a Plan ride, remove a custom workout → D-008
- [ ] T171 CHECK **Operator:** approve Release 2 → D-008

**Checkpoint**: Release 2 is ready for the maintainer.

---

## Order and parallel work

```mermaid
flowchart LR
  C -. "merged first" .-> A
  A --> B
  C --> B
  J --> B
  A --> D
  C --> D
  J --> D
  A --> E
  C --> E
  B --> F
  F --> G
  E --> G
  F --> K
  D --> K
  F --> H
  G --> I
  K --> I
  H --> I
  I --> L
  L --> M --> N --> O
```

- Inside a part: the tests first, then the BUILD tasks from top to bottom.
- Part A is different: its first task records the old data, before any code changes.
- C is merged before A, because the last wiring task of A needs the port types of C.
- `en.json` has one owner in each group: J, then B, then F, then I, then L.

## Check that nothing is missing

The command is in [plan.md](plan.md#coverage-check). It reads the ids from `spec.md` and `carry-over.md`, and it fails if an id has no BUILD task, no TEST or CHECK task, or no row in the plan's map.
