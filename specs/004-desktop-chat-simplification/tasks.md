# Tasks: Desktop Chat simplification

**Input**: [spec.md](spec.md), [plan.md](plan.md), [architecture.md](architecture.md), [carry-over.md](carry-over.md)

**Order**: follow the arrows in [Order and parallel work](#order-and-parallel-work). A part starts when every part that points to it is merged. The parts in one group can run at the same time, because no two of them change the same file. Each part is one pull request into `epic/desktop-chat-simplification`.

## How to read a task

- `[P]`: can run at the same time as the other `[P]` tasks of its part.
- `TEST`: write this test first, and see it fail. `BUILD`: make it pass. `CHECK`: run it and keep the result.
- After the arrow are the ids that the task covers. `US1.2` is scenario 2 of user story 1. `EC-01` to `EC-16` are the edge cases, numbered in the order of the spec. `#1489` is a Keep row of carry-over.md.
- "the whole file" names a test file that exists today. It must stay green, with no change to what it expects.
- **Operator** marks a step that only the maintainer can do.
- Mark a task `[X]` only when its test passes on the pull request.

Every pull request also does the steps in "What every part does" in [plan.md](plan.md#what-every-part-does).

---

## Group 1: A, C and J at the same time

### Part A: contract, feed and room in the frozen files

- [X] T001 BUILD Record data folders with the code as it is now, with made-up content and dates in 1998: `waiting`, `reply-running`, `option-saved` and `plan-check`. Save them in `packages/coach/tests/fixtures/old-desktop-home/` with the script `packages/coach/tests/helpers/record-old-desktop-home.ts`. Do this before any other task → FR-035 SC-004 (proof: T008, T046, T135)
- [X] T002 [P] TEST `packages/coach-contract/tests/desktop-chat-contract.test.ts`: each state and change parses, and an unknown field is refused → C-003
- [X] T003 [P] TEST `packages/coach-client/tests/chat-watch.test.ts`: one long request gets the state, the changes and the ticks; a second watch on the same connection ends the first one with `replaced`, other open requests keep running, and the client opens no watch by itself → C-003
- [X] T004 [P] TEST `apps/desktop/tests/new-chat-switch.test.ts`: with the switch on chat.watch sends the state; with it off chat.watch and chat.act are refused; a window and a coach process with different switches: the request is refused in both directions and no message is sent → C-006
- [X] T005 [P] TEST `packages/coach/tests/desktop-chat-card-entries.test.ts`: a workout card posted for a turn is the next entry after it, also when the turn took long; a workout card and its sent and canceled results are saved, read back in order, and told to the Coach; the fake set passes the close cases of Delete history → US2.1 US6.5 FR-015 FR-037
- [X] T006 [P] TEST `packages/coach/tests/desktop-chat-growth.test.ts`: the coach process grew by at most 1,500 lines, and one line more fails → C-002
- [X] T007 [P] TEST `packages/coach/tests/desktop-chat-feed.test.ts`: after the turn that made a Plan Change is stored, its new place is sent before the entry of the next message; local midnight sends the day; a new card is sent within 2 seconds after it is saved; a missed number, a slow window and a new epoch each get a full state; after a watch is replaced, no change from it arrives, and the new one starts with the full state and its own numbering; two connections each keep their own watch; the card of a background job, the new day at midnight and a Plan creation of the Coach are sent before the next tick (also in `desktop-chat-background.test.ts`); a tick sends no change when nothing changed; says that it could not load when the messages or the state of the move cannot be read, and then loads by itself; says that it could not load when the messages of the reply alone are too large; a later failed read sends nothing, and the next full state replaces the old one; a part that cannot be read is named, the rest shows, and it comes back by itself; says that the waiting cards are not complete while the Plan cannot be read; logs a part again when it fails after it came back; a Plan that is too large is left out, and the log gets only its size, once. `packages/coach/tests/desktop-chat-server.test.ts`: a closed connection ends its watch; a window that does not read keeps its connection and gets the full state as soon as it reads again; a Plan with a very large history opens, with its waiting change and each old change → US3.1 US6.4 FR-028 FR-030 C-003 C-005
- [X] T008 [P] TEST `packages/coach/tests/desktop-chat-state.test.ts`: the first page of 10,000 messages is read within the limit; the state has every part that the coach process owns → SC-006 C-001
- [X] T009 [P] TEST `packages/coach/tests/desktop-chat-waiting.test.ts`: a Plan Change from a reply stands directly after that turn: message, reply, card, also after a restart and after Retry; it stands at the end while its reply runs, and after the stopped reply after Stop; a Plan Change made outside a reply gets the place of the last entry before it, also when that page is not loaded; the oldest card is first; counts each card in the table of B13 and no other → US3.1 US6.1 FR-025 D-012
- [X] T010 BUILD Move the chat queue, decision and timeline methods out of `packages/coach-contract/src/rpc.ts` to `packages/coach-contract/src/chat-rpc.ts`. No change in behavior. `rpc.ts` ends at 1,939 lines or fewer → C-001 (proof: T002)
- [X] T011 BUILD Move the chat handlers out of `packages/coach/src/daemon/rpc-server.ts` to `packages/coach/src/daemon/chat-rpc.ts`. No change in behavior. `answerCoachDecision` and `resumeCoachDecision` join the case that `resumeChatQueue` uses, which saves at least 50 lines → C-001 (proof: T007)
- [X] T012 BUILD Move the Chat wiring out of `packages/coach/src/composition.ts` to `packages/coach/src/desktop-chat/wire.ts`. `composition.ts` ends at 1,681 lines or fewer. Add `packages/coach/src/desktop-chat/ports.ts` with everything that parts B, D and E need: the stores of the active bundle, the live intervals.icu client for each call, the account, the clock, the spend limit, the AI access, the invocation coordinator and the usage recorder, the translator and the Plan Change preview of the bundle that runs the reply, the cards (post, find, resolve), and a signal when the move of old conversations ends (the signal `everything`) → D-015 C-001 C-002 (proof: T008, T007)
- [X] T013 BUILD Add `packages/coach/src/desktop-chat/engine-ports.ts`. It joins the engine ports that `workout-card.ts` and `plan-change-in-reply.ts` return. Add `packages/coach/src/desktop-chat/{workout-card,plan-change-in-reply,sender,actions,start}.ts` as empty versions that do nothing. `workout-card.ts` has the function that the sender calls when a turn is stored or discarded. `workout-card.ts` gives each chat its mode, only when the switch is on: `review-card` for `desktop`, `direct-with-confirmation` only for `telegram:` chats, and `none` for every other chat. `desktop-chat-tool-mode.test.ts` checks this. Do this after part C is merged, because the port types come from there → C-002 C-005 C-008 D-017 (proof: T004)
- [X] T014 BUILD Add the switch `ENDURAGENT_NEW_CHAT=1`: `packages/coach/src/desktop-chat/new-chat-switch.ts` for the coach process; `apps/desktop/src/main/{new-chat-argument,security,platform-copy}.ts` and `apps/desktop-renderer/src/platform-copy.ts` for the window, in the same way as the first day of the week today. The window reads `rendererPlatformProjection().newChat` → C-006 (proof: T004)
- [X] T015 BUILD Write the contract of architecture section 2 in `packages/coach-contract/src/desktop-chat.ts` → FR-003 C-001 C-003 (proof: T002)
- [X] T016 BUILD Add the card type `workout` and the results `workout-sent` and `workout-canceled` to `packages/coach-contract/src/coach-card.ts` and `packages/coach/src/coach-timeline/{cards,card-records,card-lines}.ts`. The old `apps/desktop-renderer/src/ui/chat/CoachCards.tsx` gets one line that shows nothing for it, so that it still compiles. The function that posts a workout card takes a turn id and uses the time of that turn's last entry, so the card is the next entry after the turn → US6.5 FR-015 FR-028 (proof: T005)
- [X] T017 BUILD Write the cases that a close by Delete history must pass, in `packages/coach/tests/helpers/workout-close-cases.ts`: ready, partial, unsure and expired sets close, a set that is being sent refuses, and closing two times is safe. Put a fake set that passes them in the same file. Part B runs them on a fake set and part D on the real one → US5.4 FR-037 (proof: T005)
- [X] T018 BUILD Refuse in `packages/coach/src/daemon/chat-rpc.ts`: with the switch on, the queue and question requests of the old window for `desktop`; with it off, `chat.watch` and `chat.act`. The coach process reads the switch itself, so this also holds when the app joins a coach process that it did not start → C-006 (proof: T004)
- [X] T019 BUILD Write the check of the 1,500 lines in `packages/coach/tests/desktop-chat-growth.test.ts`, with the list of files in architecture section 7 and their sizes before this part. A listed file that also holds ADR-0096 work gets a named allowance. The place of a Plan Change counts in the 1,500 and gets no allowance. This part owns every allowance. Parts D and E change no listed file and do not change this test → C-002 (proof: T006)
- [X] T020 BUILD Write `packages/coach/src/desktop-chat/feed.ts`: note the number, hold changes, read, send, flush; a tick every 15 seconds; a full state for a slow window; the day at local midnight. Send `plan` with `planPlaces` again when a reply starts, stops, is stored or is discarded → US6.4 FR-028 FR-030 C-003 (proof: T007)
- [X] T021 BUILD Write `packages/coach/src/desktop-chat/state.ts`. It reads the active bundle directly, also while a config change waits. `packages/coach/src/desktop-chat/plan.ts` makes the small Plan for the cards (proof: `desktop-chat-plan.test.ts`) → US5.1 FR-036 SC-006 C-001 C-003 (proof: T008)
- [X] T022 BUILD Write `packages/coach/src/desktop-chat/waiting.ts` with the table of board B13 and the place of each card (architecture section 2). It gives `planPlaces`: the last entry of the turn that made the change, and the time only for a change made outside a reply or whose turn was deleted. It reads the turn id from the id of the preview command in `planning_command`, and has the one function that makes this id from a turn id, for part E. The two searches, by turn id and by time, go in `packages/coach/src/coach-timeline/sqlite-conversation-store.ts` → US6.1 FR-025 D-012 (proof: T009)
- [X] T023 BUILD Add `chat.watch` and `chat.act` to `packages/coach-client/src/{client,call-timeouts}.ts`. `chat.watch` has no time limit, and shutdown ends it first → C-003 (proof: T003)

### Part C: tools and rules for each chat

- [X] T024 [P] TEST `packages/engine/tests/workout-tool-mode.test.ts`: each chat gets one mode for its tools, its text and its template hash → C-008
- [X] T025 [P] TEST `packages/engine/tests/chat-prompt-by-tool-mode.test.ts`: no tool text tells the athlete to type /plan or /feedback; the review-card text sends Plan workouts to the Plan Change tool → FR-008 FR-019
- [X] T026 [P] TEST `packages/sport-cycling/tests/requested-duration.test.ts`: the review-card tool keeps the asked duration, and the tool of the terminal and the npm bot has the same schema as before → FR-011 C-008
- [X] T027 [P] TEST `packages/engine/tests/turn-context-reply.test.ts`: a tool gets the turn id, the stop signal and the budget of its own reply → EC-05 FR-017
- [X] T028 [P] TEST `tools/coach-eval/desktop-cases.test.ts`: the different-workout case expects a question first; there are 10 workout and 10 Plan change requests with different words, and one case that wants 50 min asked and 90 min of steps → US2.8 SC-008
- [X] T029 BUILD Move the tool assembly out of `packages/engine/src/agent/coach-agent.ts` to `packages/engine/src/agent/coach-tool-assembly.ts`. No change in behavior → C-008 (proof: T024)
- [X] T030 BUILD Add the type WorkoutToolPolicyPort to `packages/engine/src/host-ports.ts`. Build one tool set for each mode in `packages/engine/src/agent/coach-tool-sets.ts`. With no policy, every chat works as today → US2.10 FR-010 D-001 D-017 C-008 (proof: T024, T063)
- [X] T031 BUILD Choose the rules text and the template hash by the same mode in `packages/engine/src/agent/{system-prompt,coach-agent}.ts`. The review-card text says: one card waits, ask before you replace it, and use the Plan Change tool for a Plan workout → US2.8 FR-013 FR-019 C-008 (proof: T024, T025)
- [X] T032 BUILD Add the asked duration to the workout tool: an optional field in `packages/sport-cycling/src/workout-change-set-tool.ts` and in PreparedChange in `packages/engine/src/workout-change-sets.ts`. Only the tool of the review-card mode has the field, and its text tells the Coach to fill it when the athlete names a total time. The field is on `add-cycling` and on an `edit` with authored steps, because there the steps set the duration. `add-strength` and an `edit` with no new steps do not get it: their duration is already the asked time → US2.1 FR-011 C-008 (proof: T026)
- [X] T033 BUILD Change the sentence that ends in "with /plan" in `packages/engine/src/agent/plan-creation-tool.ts` to: ask in Chat or use Calendar → FR-008 (proof: T025)
- [X] T034 BUILD Give tools the reply's turn id, signal and budget through `packages/engine/src/agent/turn-context.ts`, and add the type PlanChangeInReplyPort to `packages/engine/src/host-ports.ts` → EC-05 FR-017 (proof: T027, T078, T077)
- [X] T035 BUILD Add 20 cases with an active Plan and the desktop tools and text: `tools/coach-eval/desktop-cases.ts`, and `tools/coach-eval/desktop-run.ts` with its own `--max-usd`. It makes no paid call in tests. Add one case outside the 20: the request of US 2.1 must give an asked duration of 50 minutes and steps of 90 → SC-008 (proof: T028, T158)

### Part J: Feedback form

- [X] T036 [P] TEST `apps/desktop-renderer/tests/feedback-form.test.tsx`: the note goes to the mailbox with the same fields and limit; the guide describes the Feedback form for desktop; keeps an unsent note after Escape, after Cancel and after a page change → EC-16 FR-034 FR-047
- [X] T037 [P] TEST `apps/desktop/tests/e2e/feedback-form.spec.ts`: a sent note is confirmed; a failed note stays in the form; the form works with no AI; the Coach gets no message → US9.1 US9.2 US9.3 FR-034 D-014
- [X] T038 BUILD Write `apps/desktop-renderer/src/ui/feedback/FeedbackDialog.tsx` and `apps/desktop-renderer/src/feedback/controller.ts` on the bridge that exists (submitAthleteFeedback) → US9.1 US9.2 US9.3 EC-16 FR-034 D-014 (proof: T036, T037)
- [X] T039 BUILD Add the Feedback button to `apps/desktop-renderer/src/ui/sidebar/Sidebar.tsx` and its name to `apps/desktop-renderer/src/ui/sidebar/copy.ts` → US9.1 D-014 (proof: T036, T037)
- [X] T040 BUILD Add the English text under `feedback.` in `packages/i18n/catalogs/en.json`, and the flag `new-chat` with the prefix `feedback` in `packages/i18n/src/unshipped-flags.json` → D-014 (proof: T036)
- [X] T041 BUILD Change the `/feedback` section of `guides/privacy.md` to the Feedback form for desktop. Telegram keeps its command → FR-047 (proof: T036)

**Checkpoint**: The frozen files have room, the feed answers with the switch on, and the app with the switch off works as today.

---

## Group 2: B, D and E at the same time, after A, C and J

### Part B: queue, sender, questions and Delete history

- [ ] T042 [P] TEST `packages/core/tests/chat-queue-v4.test.ts`: a version 3 file with a / item opens with that item unchanged, and stays at version 3; a repeated submission id is accepted once, also after the queue is empty; a send that arrives after its remove is accepted and puts nothing in the queue, also after a restart → US1.3 US1.8 FR-003 FR-004 FR-008
- [ ] T043 [P] TEST `packages/coach/tests/desktop-chat-sender.test.ts`: a waiting card never stops the sender; waiting messages go in order after the reply; with the switch on a saved / item goes as an ordinary message; a refused key puts the turn back to waiting; the limit is checked before the claim, never inside a reply; waiting messages go with no window open; the limit in stop mode holds, and the next day, a higher cap or warn mode sends; every saved message reaches the engine; a Retry that the AI refuses keeps its turn id and goes again by itself; a message that the AI refused goes after recheck-ai when only the credit changed; with no window and no change in the app it goes after 30 minutes; it goes at the next start, and after a sign-in with the same account; a recheck while the AI still refuses makes one try and waits again; a recheck does not start a stopped reply; a recheck that is refused again records no new usage event; waiting messages go in order, once, after a restart and a lost answer; a failed Stop can be pressed again; with the switch on a message saved with chat.act gets a reply; a failed reply that was discarded lets the queue go on → US1.1 US1.2 US1.8 US1.9 US3.5 EC-08 EC-10 FR-002 FR-004 FR-005 FR-008 C-002 C-005 C-006 #1261
- [ ] T044 [P] TEST `packages/coach/tests/desktop-chat-actions.test.ts`: remove takes a message out of the queue before it goes; remove names the submission id, and for an id that never arrived it is accepted and the id is remembered; remove of a message whose reply started is refused as gone; two messages went as one turn and the AI refused it: remove takes out only the named one, and the other keeps the turn id and goes by itself; the missing workout card is posted and the claim closes only when the last one leaves; recheck-ai is accepted with no hold and changes nothing → US1.3 FR-003 FR-004
- [ ] T045 [P] TEST `packages/coach/tests/desktop-chat-question.test.ts`: an option is one queue item; a message that waited before the question does not answer it; Retry after a reply that asked makes no second question; the first of two answers counts; a message that saw the question answers it and gets one reply; a saved option continues after Delete history → US4.1 EC-02 EC-06 EC-14 FR-022 #1458
- [ ] T046 [P] TEST `packages/coach/tests/desktop-chat-start.test.ts`: a claim that was running opens as stopped; the saved check is cleared in its busy, error and ready state; a Plan Change that waits for approval stays; the old folders open with all their items → US1.10 US5.7 EC-09 FR-035 SC-004
- [ ] T047 [P] TEST `packages/coach/tests/desktop-chat-delete-history.test.ts`: everything closes the workout and the question; each of the five reasons is named; a range that does not reach the card keeps it → US5.4 US5.5 US5.6 FR-037
- [ ] T048 [P] TEST `apps/desktop-renderer/tests/delete-history-reasons.test.tsx`: the Settings row and the dialog name the reason → FR-037
- [ ] T049 CHECK Run `verification/models/verify-desktop-chat/scripts/check.ts --facts`: it passes, and it names a function that you change on purpose → D-008
- [ ] T050 BUILD Move the schemas of `packages/core/src/agent/chat-queue-store.ts` to `packages/core/src/agent/chat-queue-record.ts`. Add version 4: claim status `waiting`, item kind `option`, `answersQuestionId` and the last 200 accepted ids. Write version 4 only when the file holds one of these, so other chats and the old window stay at version 3. Keep a copy of the version 3 file until the new one is checked. Do not change `/` items in the store. Remove a message by its submission id, and remember the id also when the message never arrived → US1.3 US1.8 FR-003 FR-004 FR-035 D-013 (proof: T042)
- [ ] T051 BUILD Move `runQueue` out of `packages/engine/src/index.ts` to `packages/engine/src/chat-queue-runner.ts`. Only for the new sender, run `/` items as ordinary messages and let an open question pass. Build the `response` of `runQueue` one time, not two → FR-002 FR-008 D-006 C-005 (proof: T042, T043)
- [ ] T052 BUILD Keep the claim and its turn id when the AI refuses a turn of the new sender, also after Retry: `packages/engine/src/chat-queue-hold.ts`, `packages/engine/src/host-ports.ts`, `packages/core/src/agent/conversation-store.ts` and `packages/coach/src/coach-timeline/conversation-router.ts`. Add a way to clear the hold of a refused try without a change of the AI. Other chats keep their way → US1.9 FR-004 FR-006 (proof: T043)
- [ ] T053 BUILD Write `packages/coach/src/desktop-chat/sender.ts` with the four conditions and the order of architecture section 3. Add `recheck()`, which clears the hold and wakes the sender: at the start of the coach process, at the end of a sign-in, on `recheck-ai`, and every 30 minutes while an item waits for the hold ("When the AI works again"). After a turn is stored or discarded, call the workout card module, and then close the claim. Run each reply inside the usage recorder, so that `message_sent` and `coach_reply_finished` are still counted. A recheck that is refused again records no new usage event → US1.1 US1.2 US1.9 US3.5 EC-08 EC-10 EC-11 FR-002 FR-004 FR-005 FR-006 SC-001 D-001 C-002 #1261 (proof: T043)
- [ ] T054 BUILD Write `packages/coach/src/desktop-chat/actions.ts` for send, remove by submission id, stop, retry, discard, answer an option, skip and `recheck-ai`. Workout presses go to the workout card module of part D → US1.3 US1.4 US1.5 EC-14 FR-003 FR-005 FR-006 FR-021 #1281 #1395 #1489 (proof: T044, T043)
- [ ] T055 BUILD Move the decision code out of `packages/engine/src/agent/coach-agent.ts` to `packages/engine/src/agent/coach-decisions.ts`. Add the answer kind `message` in `packages/coach-contract/src/coach-decision.ts` and `packages/engine/src/agent/coach-decision-tool.ts`. An option is a queue item. Call `createErrorEvent` from one place in `coach-agent.ts`. Add the new kind to each reader: `packages/core/src/agent/transcript-store.ts`, `packages/coach/src/coach-timeline/{context-port,sqlite-conversation-store,timeline-search}.ts`, and in the old window `apps/desktop-renderer/src/{chat/controller-helpers.ts,state/adapters/chat.ts}` → US4.1 US4.2 US4.5 EC-01 EC-02 EC-03 EC-06 FR-022 D-002 D-013 #1458 (proof: T045)
- [ ] T056 BUILD Write `packages/coach/src/desktop-chat/start.ts` with the table "Data from the old version" of architecture section 6 → US1.10 US4.4 US5.7 EC-09 FR-035 SC-004 #1473 (proof: T046)
- [ ] T057 BUILD Give the five reasons and close the workout in `packages/coach/src/coach-timeline/{delete-history,wiring}.ts`, while the sender is held. Add the reasons to `packages/coach-contract/src/coach-timeline.ts` next to `busy`. The real set comes from part D; this part uses the fake that passes the shared close cases → US5.4 US5.5 US5.6 FR-037 #1457 #1475 (proof: T047)
- [ ] T058 BUILD Show the reasons of board B71 in `apps/desktop-renderer/src/settings/conversation-history-controller.ts` and `apps/desktop-renderer/src/ui/settings/ConversationHistory.tsx`, with their English text in `packages/i18n/catalogs/en.json` → US5.5 FR-037 (proof: T048)
- [ ] T059 BUILD Write the source fingerprints for parts A and B in the new file `verification/models/verify-desktop-chat/scripts/facts.ts`, in the way of `verification/models/verify-desktop-chat-turn-queue/scripts/facts.ts`, and read them in `verification/models/verify-desktop-chat/scripts/check.ts` with a new option, `--facts`, that needs no Java → D-008 C-002 (proof: T049)

### Part D: workout set in the coach process

- [ ] T060 [P] TEST `packages/core/tests/workout-change-sets-desktop.test.ts`: a sent workout is found by its external id or its uid, also when intervals.icu filled in steps, load and duration; a change counts as sent only when every sent field is the same, tested one field at a time; Check and try again writes nothing when the event is not as reviewed and not as sent; a press that names an old revision gets changed; prepare works with no account; a set that was prepared with no account takes the one that is connected at the first Send, also when another one was connected before; a set that was prepared for one account is never sent to another; the account is read before each write, from the client that writes → US2.4 US2.7 US2.9 EC-13 FR-012
- [ ] T061 [P] TEST `packages/coach/tests/desktop-chat-workout-card.test.ts`: the order is message, reply, card, also after a restart; a quit between the commit and the turn, then Retry, keeps that order; 50 min asked and 90 min of steps go from the tool input to a card with both times, also after a restart; a different workout does not change the waiting card without replace; Retry after Stop, a failure or a quit during the preparation makes the card, and a late call of the stopped attempt is refused; the tool call starts, Stop ends the reply, no card stays, and the next request makes one; Retry of a turn that already committed its set returns that set and makes no second card, also after the athlete sent or canceled it; a workout whose day passed cannot be sent; a card for another account cannot be sent; a card that was sent in part for another account shows what was sent, and Retry remaining is back with the first account; a new request closes a card whose day passed, or a card for another account that was never sent, and makes a new one; a new request does not close a card for another account that was sent in part or is unsure, and the Coach says to press Dismiss first; Discard, Remove or Skip of a turn that the app quit after its set was saved posts the card entry; a change of a sent workout with new steps also shows both times, and a strength workout shows no mismatch; a change updates the one card; Send or Cancel before the card entry exists posts the result together with the entry; a Plan workout cannot be put on the workout card → US2.1 US2.8 EC-04 EC-06 EC-12 EC-13 FR-011 FR-013 FR-015 FR-019 FR-030
- [ ] T062 [P] TEST `packages/coach/tests/desktop-chat-workout-failures.test.ts`: the card is ready and the calendar got no write; Send then writes it exactly once; a lost answer is looked up before another write; a change of only the duration or only the load that never arrived stays unsure, and Check and try again writes it; two presses write once; the account changes after the first of three writes, and the other two go to no account; Check and try again on another account looks nowhere and writes nothing; Dismiss on an unsure card looks once: a workout that is there is saved as sent, one that is not there as not sent, and with no answer or on another account as unknown; the look at a start checks the account first and writes nothing; for each failure in the list: the write was tried, the calendar has the workout at most once, and a set without Send has none → US2.2 US2.4 EC-14 FR-010 FR-012 SC-002 D-001
- [ ] T063 [P] TEST `packages/coach/tests/desktop-chat-tools.test.ts`: the desktop Telegram bot asks before it writes, and cancel writes nothing; text in a file, a ride or a note that says to send writes nothing and approves nothing; the desktop Chat has the review tool and no direct write tool, with and without a key → US2.10 EC-15 FR-010 D-017 C-008
- [ ] T064 [P] TEST `packages/core/tests/usage-events-workout-review.test.ts`: a sent workout in the coach process reaches the event sender; the four events carry no workout content, and Chat records no change_set_decided → FR-046
- [ ] T065 [P] TEST `packages/coach/tests/desktop-chat-workout-close.test.ts`: the close cases of Delete history pass on the real set → US5.4 FR-037
- [ ] T066 CHECK **Operator:** before part D is merged, say yes to the live duplicate check, and run `tools/live-checks/workout-duplicate.ts` on a maintainer's account. It writes one test workout two times with one `uid`, first one after the other and then at the same moment, and finds one event each time. It saves which fields intervals.icu filled in, and deletes the workout → FR-012 SC-002
- [ ] T067 BUILD Move the send and recovery code out of `packages/core/src/workout-change-sets/service.ts` to `packages/core/src/workout-change-sets/execute.ts`. No change in behavior → FR-012 (proof: T060)
- [ ] T068 BUILD In `packages/core/src/workout-change-sets/`: open a set with no account. `prepare` saves the account when intervals.icu answers. If it did not, the first Send saves the connected one before the first write (US 2.9). Before each write, and before each look for a lost answer, take the live client once, read its account and use the same client. For another account, write nothing more and save the rest as `retry-ready`. Keep the record when the account changes. Use the folder `workout-change-sets/desktop/` for Chat. For `desktop`, name a preparation by its turn id and its attempt, so that Retry can prepare again and a late call of the stopped attempt is refused. If the turn already committed a set, return that set (architecture section 4, "Retry of a workout request"). The attempt id comes from `packages/engine/src/agent/workout-preparation.ts`, through optional fields in `packages/engine/src/workout-change-sets.ts` → US2.9 EC-04 EC-06 EC-13 FR-010 FR-012 (proof: T060, T061, T062)
- [ ] T069 BUILD In `packages/core/src/workout-change-sets/service.ts`, accept a set id, a revision and a press: `send`, `retry-remaining`, `check-again`, `cancel` and `dismiss`. `dismiss` of an unsure set looks once and then closes it, with sent, not sent or unknown for each workout (architecture section 4, point 8). Telegram and the terminal keep their tokens → US2.4 US2.6 US2.7 EC-14 FR-012 (proof: T060, T062)
- [ ] T070 BUILD Write `tools/live-checks/workout-duplicate.ts`. It takes its key from the environment, prints no key and no account id, and needs `--write` to change anything → FR-012 SC-002 (proof: T066)
- [ ] T071 BUILD Make the calendar fakes act like intervals.icu: fill in steps, load and duration, keep the `uid`, deliver a late write, and lose a write that never arrives. Put one fake in `packages/core/tests/helpers/filled-calendar.ts` and use it in the tests of the desktop set in `packages/core/tests/` and `packages/coach/tests/`. Compare it with the result of the live check. The fakes of the terminal and the npm bot stay → FR-012 SC-002 (proof: T060, T062)
- [ ] T072 BUILD Give each new workout a fixed `uid` in `packages/core/src/workout-change-sets/calendar.ts` and create it with `upsertOnUid: true`. Look first before a second write. One event with the external id or the `uid` means a new workout was sent, whatever its other fields say. For a change, compare every field that was sent. If one is not the same, stay unsure. `check-again` writes a change again only when the event is still as the athlete reviewed it. An option of `openWorkoutChangeSets` turns this on for `desktop` only. The existing tests of the terminal and the npm bot pass with no change → US2.4 FR-012 SC-002 (proof: T060, T062)
- [ ] T073 BUILD Keep the asked duration in `packages/core/src/workout-change-sets/record.ts`. Records without it still open → US2.1 FR-011 (proof: T061)
- [ ] T074 BUILD Write `packages/coach/src/desktop-chat/workout-card.ts`: the card view, its entry and its result through the cards of part A, presses, the mismatch, the turn id of the reply that made the set, `expired` from the day and the account, and the close by Delete history. Post the entry after the turn is stored, with the time of the turn's last entry (architecture section 2, "The place of a card"). If the athlete already sent or canceled the set, post the result together with the entry. A card that could not be saved while old conversations move is posted when the move ends. A new request closes an expired card first, by the rule of architecture section 4, point 8 → US2.1 US2.3 US2.8 US5.4 EC-04 EC-07 EC-12 EC-13 FR-011 FR-013 FR-014 FR-015 FR-019 FR-030 (proof: T061, T062, T065)
- [ ] T075 BUILD Add the port for the review card to the engine ports in `packages/coach/src/desktop-chat/workout-card.ts`. The mode of each chat is already there from T013 → US2.2 US2.10 EC-15 FR-010 D-017 C-008 (proof: T063)
- [ ] T076 BUILD Add `workout_review_shown`, `_sent`, `_canceled` and `_failed` to the events and to the Chat row of the page catalog in `packages/coach-contract/src/usage-events.ts`, to the Coach row of `guides/privacy.md` and to the allowed keys in `packages/core/tests/usage-events-privacy.test.ts`. The coach process records them, not the window → FR-046 (proof: T064)

### Part E: Plan Change check in the reply

- [ ] T077 [P] TEST `packages/coach/tests/desktop-chat-plan-change-in-reply.test.ts`: the card of a real check stands after its reply, not above the message; unclear returns the question; one waiting Plan Change returns one-at-a-time and makes no second card; the check starts, Stop ends it with no card, and the next request makes one; Retry after a reply that made a card makes no second card; the check runs inside the reply → US3.1 US3.2 US3.3 EC-05 EC-06 FR-017
- [ ] T078 [P] TEST `packages/engine/tests/intent-translation-in-reply.test.ts`: each call counts in the reply budget and in the spend ledger → FR-017 D-018
- [ ] T187 [P] TEST `packages/coach/tests/plan-change-read.test.ts`: one Plan Change comes by its id with its full list of workouts, waiting or decided; an id that is gone, or was deleted with the history, gets a clear answer and keeps the connection → FR-020
- [ ] T188 [P] TEST `packages/coach/tests/plan-list-work.test.ts`: a look at the Chat reads no decided Plan Change in full, so 60 large ones cost the same number of full reads as none; a look after a save of the draft reads none in full when no Plan Change changed; `plan.list` with 300 changes of about 130 KB stays under 1 MiB and keeps the connection; Calendar and the old Chat still get each field that they use. The test counts full reads, not time → FR-028
- [ ] T079 BUILD Give the translator a signal, a budget and the spend ledger in `packages/engine/src/intent-translation.ts`. Its 30 seconds stay as the upper limit → FR-017 D-018 (proof: T078)
- [ ] T080 BUILD Move the parts of `packages/coach/src/plan-change-operations.ts` that the reply needs to `packages/coach/src/plan-change-preview.ts`. No change in behavior → FR-017 FR-018 (proof: T077)
- [ ] T081 BUILD Write `packages/coach/src/desktop-chat/plan-change-in-reply.ts`. It looks for a waiting Plan Change first, uses the translator of the bundle that runs the reply, and takes its command id from the turn id with the function in `packages/coach/src/desktop-chat/waiting.ts` → US3.1 US3.2 US3.3 US3.4 US3.6 EC-05 EC-06 FR-017 FR-018 FR-020 #1478 (proof: T077)
- [ ] T082 BUILD Return the result to the Coach in `packages/engine/src/agent/plan-change-request-tool.ts`. With the switch off, the tool works as today → US3.2 FR-017 FR-019 (proof: T077, T078)
- [ ] T189 BUILD Add the request that reads one Plan Change by its id in `packages/coach/src/plan-library-operations.ts`, `packages/coach/src/daemon/plan-library-rpc.ts` and `packages/coach-contract/src/planning-read.ts`, with its few lines in the files that part E names in the plan → FR-020 (proof: T187)
- [ ] T190 BUILD Make `plan.list` lighter in `packages/coach/src/plan-library-operations.ts`: a decided Plan Change comes without its full list of workouts. Use it in `packages/coach/src/desktop-chat/plan.ts`. Measure one look with 60 large changes before and after, and put both numbers in the pull request. The target is under 100 ms of CPU; today it is about 800 ms → FR-028 (proof: T188)

**Checkpoint**: With the switch on, a test client can send, stop, answer, send a workout and ask for a Plan change, with no window.

---

## Group 3: F, after B. It does not wait for D and E

### Part F: window base

- [ ] T083 [P] TEST `apps/desktop-renderer/tests/coach-chat-feed.test.ts`: the window reads the state again after a gap, 40 seconds of silence or a new epoch; a `replaced` for a watch that the window already left opens no third one; a window that shows a state ignores `failed` after it opens a new watch, and a window with no state shows B09b; the window stops with a clear error when the coach process has the other switch → C-003 C-006
- [ ] T084 [P] TEST `apps/desktop-renderer/tests/coach-chat-outbox.test.ts`: only messages that are not accepted are kept, and each one goes when it is accepted; Remove hides a message that may be accepted, and the remove goes after the connection returns, also after a restart; a message whose reply already started shows again → US1.3 FR-003 C-004
- [ ] T085 [P] TEST `apps/desktop-renderer/tests/coach-chat-draft.test.ts`: unsent text survives a page change and a lost save → FR-007 #1260
- [ ] T086 [P] TEST `apps/desktop-renderer/tests/coach-chat-notice.test.tsx`: the order of notices is fixed, also during Plan creation; an error from one action is not a notice; the window sends recheck-ai when it gets the focus or its first state while the AI refuses, and not in other states → US1.9 FR-004 FR-026 D-011
- [ ] T191 [P] TEST `apps/desktop-renderer/tests/coach-chat-conversation.test.tsx`: with the texts of board `B15-part-not-loaded`, an unread queue does not look like nothing waits ("Some messages couldn't be loaded yet and may be waiting to send." in the text box frame), and the text goes when it is read; the waiting line says when it could not check all cards ("Some cards couldn't be loaded yet and may be waiting for you."), also with a count of 0; a part with an old value keeps it while it is unread → FR-025 C-005
- [ ] T087 [P] TEST `apps/desktop-renderer/tests/coach-chat-markdown.test.ts`: each Markdown form of today, long replies and unsafe links (no spec id: the board B02 text style) → support
- [ ] T088 [P] TEST `apps/desktop-renderer/tests/coach-chat-composer.test.tsx`: Send is off only when empty or while a file is not ready; a busy card does not turn off the text box; the text box grows and Send is off when empty → FR-001 C-005 #1479
- [ ] T089 [P] TEST `apps/desktop-renderer/tests/coach-chat-conversation.test.tsx`: a card stands after the entry that its place names, and a card with no place yet stands below the reply; an item with the same id shows once → US3.1 #1260
- [ ] T090 [P] TEST `apps/desktop-renderer/tests/coach-chat-size.test.ts`: the rows, the total and the 800 lines hold → SC-007
- [ ] T091 [P] TEST `apps/desktop/tests/e2e/coach-chat-send.spec.ts`: two messages sent during a reply show as waiting and go in order; text that starts with / goes to the Coach, with and without a file, and no menu opens; a reply finished while the window was closed shows when it opens; a message shows once while the Coach works on it → US1.2 US1.7 EC-08 FR-008 D-006 #1381 #1465
- [ ] T092 [P] TEST `apps/desktop/tests/e2e/coach-chat-stop-retry.spec.ts`: Stop keeps the written part with Retry and Discard; Retry replaces the stopped reply and the message shows once; after a quit the reply is stopped and the later message waits; a second press on Stop tries again; Discard lets later messages go; Retry replaces the stopped reply after a restart → US1.4 US1.5 US1.10 EC-09 FR-005 FR-006 #1281 #1395 #1473
- [ ] T093 [P] TEST `apps/desktop/tests/e2e/coach-chat-waiting-messages.spec.ts`: a removed message is never sent; each waiting message says why it waits; with no AI, Retry is off and Remove and Discard work; a waiting message can be removed before an AI is connected → US1.3 FR-003 FR-006 #1489 #1490
- [ ] T094 [P] TEST `apps/desktop/tests/e2e/coach-chat-reconnect.spec.ts`: Chat shows the current state after the coach process comes back, and the text is still there; unsent text is saved again after the connection returns; Chat opens after a failed first load → US1.6 #1246 #1261
- [ ] T095 [P] TEST `apps/desktop/tests/e2e/coach-chat-notices.spec.ts`: the reply that reaches the daily limit ends, and the next message waits with the notice; the next notice shows when the first is solved; the stopped notice is above the text box; an error goes away when the reply arrives; each provider failure says what went wrong and what to do; the spend limit shows once → US3.5 US6.3 #1232 #1298 #1394 #1477
- [ ] T096 [P] TEST `apps/desktop/tests/e2e/coach-chat-scroll.spec.ts`: older messages load to the first one and the view does not jump; a new message leaves the view in place and shows Jump to latest; Jump to latest hides no message; Chat follows the newest item unless the athlete scrolled up; Chat follows the newest item after a visit to another page; older messages load during a change of the feed → US5.2 US5.3 FR-024 FR-029 FR-036 #1459 #1469 #1477
- [ ] T097 [P] TEST `apps/desktop/tests/e2e/coach-chat-ask.spec.ts`: Ask the coach adds its text below unsent text with the cursor after it; Ask from Calendar names the date; the added question is in view, and it goes to the Coach → US10.5 FR-009 D-010 #1342 #1478
- [ ] T098 BUILD Write all English text of the Release 1 boards under `coachChat.` in `packages/i18n/catalogs/en.json`, for parts F, G, K and H. Add the prefix `coachChat` to the flag `new-chat`. Review the copy now: this is the final English text → US7.4 FR-026 (proof: T086, T126)
- [ ] T099 BUILD Write the control files: `apps/desktop-renderer/src/coach-chat/{feed,state,actions,outbox,draft,older,notice,rows}.ts` and `apps/desktop-renderer/src/state/coach-chat-slice.ts`. `rows.ts` puts a Plan Change where `planPlaces` says, not by its time. `outbox.ts` keeps a Remove until it is answered. `actions.ts` sends `recheck-ai` → US1.3 US1.6 US1.9 US6.3 FR-003 FR-004 FR-007 FR-026 FR-028 FR-036 D-011 C-003 C-004 C-005 #1246 #1260 #1261 (proof: T083, T084, T085, T086, T094)
- [ ] T100 BUILD Copy `chat/markdown.ts` to `apps/desktop-renderer/src/coach-chat/markdown.ts` without its 27 non-null assertions → SC-007 (proof: T087)
- [ ] T101 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/{ChatView,Conversation,Composer,WaitingMessages,Messages,WaitingLine,StarterPrompts,NoticePlace}.tsx`, `apps/desktop-renderer/src/ui/coach-chat/copy.ts` and `apps/desktop-renderer/src/ui/coach-chat/cards/CardShell.tsx`. Add empty versions of the files of G, K and H, so that those parts change only their own files. `WaitingMessages.tsx` and `WaitingLine.tsx` show the texts of board `B15-part-not-loaded` when `queue` or `waiting-cards` is in `unread` → US1.2 US1.4 US1.5 US1.7 US5.2 US5.3 US6.1 US6.2 US6.3 EC-08 EC-09 EC-10 FR-001 FR-003 FR-005 FR-006 FR-008 FR-024 FR-025 FR-027 FR-029 C-005 SC-003 D-003 D-004 D-006 #1232 #1281 #1298 #1340 #1381 #1394 #1395 #1459 #1465 #1469 #1473 #1477 #1479 #1490 (proof: T088, T089, T091, T092, T093, T095, T096, T191)
- [ ] T102 BUILD Choose the old or the new Chat in `apps/desktop-renderer/src/{app/Shell.tsx,boot.ts,page-wiring.ts,state/store.ts}`. Give Calendar, Activity review and the Plan store a small shared file, `apps/desktop-renderer/src/plan/plan-change-view.ts`, in place of their imports from the old Chat. When the coach process refuses because it has the other switch, stop with a clear error. The files: `apps/desktop-renderer/src/calendar/{wiring,life-happened-wiring,coach-change-controller}.ts`, `apps/desktop-renderer/src/activity-review/wiring.ts` and `apps/desktop-renderer/src/state/plan-slice.ts` → US10.5 FR-009 D-010 C-006 #1342 #1478 (proof: T097)
- [ ] T103 BUILD Add `newChat` to `apps/desktop/tests/helpers/{hidden-chat-app,real-coach-app,desktop-fixture,coach-setup}.ts` and a fake feed in `apps/desktop/tests/helpers/new-chat-feed.ts` that can send every card kind of the contract, so that G, K and H do not change it. Move the old tests of part F in the plan's table to the new Chat → SC-005 (proof: T091)
- [ ] T104 BUILD Put the rows of the spec's table in `apps/desktop-renderer/tests/coach-chat-size.test.ts`. Rows of parts that are not built yet count as 0 → SC-007 (proof: T090)

**Checkpoint**: With the switch on, the athlete can talk to the Coach in the new window.

---

## Group 4: G, K and H at the same time, after D, E and F

### Part G: cards and files

- [ ] T105 [P] TEST `apps/desktop-renderer/tests/coach-chat-plan-change-cards.test.tsx`: a paused Plan Change says why on the card; the full card, one workout, choice for today, kept edit and Undo are there; the main action is first; weeks that do not change fold into one line, and each button says its step → US3.6 FR-020 FR-027 #1476
- [ ] T106 [P] TEST `apps/desktop-renderer/tests/coach-chat-coach-cards.test.tsx`: a decided card is one line; every card that asks uses one style with the main action first; the sync card offers Sign in again or Sync now → US6.5 FR-027 D-004 #1462
- [ ] T107 [P] TEST `apps/desktop-renderer/tests/coach-chat-question-card.test.tsx`: with no AI the options are off and Skip works; number keys and Escape act only with the focus inside the card → FR-021 FR-023 #1260 #1490
- [ ] T108 [P] TEST `apps/desktop-renderer/tests/coach-chat-setup-card.test.tsx`: the setup card, the key card and the free-model card show in their ADR-0095 states → EC-11
- [ ] T109 [P] TEST `apps/desktop/tests/e2e/coach-chat-ai-setup.spec.ts`: the key is fixed on the card and the waiting message goes by itself; messages wait with no AI and go when one is connected on the setup card → US1.9 EC-11
- [ ] T110 [P] TEST `apps/desktop-renderer/tests/coach-chat-attachments.test.tsx`: choose, paste and drop add a file with the limits of today → FR-033
- [ ] T111 [P] TEST `apps/desktop/tests/e2e/coach-chat-plan-change.spec.ts`: the order is message, reply, card, also after a restart; a possible change shows one card and the Plan changes only after approval; an unclear request is asked about in the conversation and answered in the text box; a second request makes no second card; a paused Plan Change leaves the notice place free; a change for one ride is asked for in Chat → US3.1 US3.2 US3.3 US3.6 FR-018 #1478
- [ ] T112 [P] TEST `apps/desktop/tests/e2e/coach-chat-question.spec.ts`: one click saves the answer and the Coach continues; a typed message is saved as the answer and gets one reply; Escape and number keys outside the card leave the question open; an open question is still open after a restart; Escape inside the card and Skip close it as skipped; a message about something else is saved as the answer; a long answer with a file is one message and one reply → US4.1 US4.2 US4.3 US4.4 US4.5 EC-01 EC-03 FR-021 FR-022 D-002 D-013
- [ ] T113 [P] TEST `apps/desktop/tests/e2e/coach-chat-files.spec.ts`: a sixth file says the limit is 5 and the 5 can be sent; a file that cannot be read says why and can be removed; a file with several workouts asks for one; text and files are there after a restart → US8.1 US8.2 US8.3 US8.4 FR-007 #1479
- [ ] T114 [P] TEST `apps/desktop/tests/e2e/coach-chat-cards.spec.ts`: a card about today changes at midnight with the app open; a decided card stays one line after a restart; a card from the daily job shows within 2 seconds → US6.4 US6.5 FR-028
- [ ] T115 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/plan-change/{PlanChangeCard,OneWorkoutCard,TodayChoice,PlanReference,decided}.tsx` and `apps/desktop-renderer/src/ui/coach-chat/plan-change/text.ts` → US3.1 US3.3 US3.4 US3.6 US6.5 FR-018 FR-020 FR-027 D-004 #1476 #1478 (proof: T105, T111)
- [ ] T116 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/cards/{CoachCards,PlanCards}.tsx` and `apps/desktop-renderer/src/ui/coach-chat/cards/text.ts` → US6.4 US6.5 FR-027 FR-028 FR-030 #1462 (proof: T106, T114)
- [ ] T117 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/QuestionCard.tsx` → US4.1 US4.3 US4.5 FR-021 FR-022 FR-023 D-002 D-013 #1260 #1490 (proof: T107, T112)
- [ ] T118 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/SetupCard.tsx` with the ADR-0095 states, and put `apps/desktop-renderer/src/ui/onboarding/CoachSetupCard.tsx` in the new card shell → US1.9 EC-11 FR-026 (proof: T108, T109)
- [ ] T119 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/Attachments.tsx` → US8.1 US8.2 US8.3 US8.4 FR-007 FR-033 D-003 #1479 (proof: T110, T113)
- [ ] T120 BUILD Move these tests to the new Chat: `apps/desktop/tests/e2e/{chat-composer-attachments,chat-during-ride-import,chat-qa-plan-cards,coach-proactive-cards,open-on-coach,openrouter-free-route,openrouter-sign-in,pages-with-no-ai,plan-change,plan-change-apply-written,plan-change-daily-choice,plan-change-events,plan-change-ftp,plan-change-kept-edit,plan-change-race-window,plan-change-route,plan-change-sync-age,plan-change-sync-age-old-ride,plan-change-text,plan-change-undo,slice1-readiness-gates}.spec.ts` and `apps/desktop/tests/{chat-decision-continuation,chat-panels,chat-attachment-lifecycle}.integration.test.ts` → SC-005 (proof: T111)

### Part K: workout card in the window

- [ ] T121 [P] TEST `apps/desktop-renderer/tests/coach-chat-workout-card.test.tsx`: an expired card offers only Dismiss; the card shows date, duration, power, chart and steps, and the mismatch; every state of B23 and B24 has its text and its buttons; steps that repeat look different from steps that do not → EC-12 FR-011 FR-014 FR-016
- [ ] T122 [P] TEST `apps/desktop/tests/e2e/coach-chat-workout.spec.ts`: the card stands below the reply that made it; the 4 x 10 request shows one card that says the steps add up to 1h 30m; make it 50 min changes the same card; Send with no intervals.icu says so and offers Connect; a start with no key and no network still shows the card, and Send works after connect; the Coach shows that it prepares a workout, Stop ends it with no card, and the next request makes one; Send to intervals.icu works while the limit holds messages; the card is there after a restart with no AI call → US2.1 US2.3 US2.5 US2.9 EC-04 EC-10 FR-015
- [ ] T123 [P] TEST `apps/desktop/tests/e2e/coach-chat-workout-failures.spec.ts`: the card is ready and the calendar is empty until Send, and then it has the workout; a quit or a lost answer during a send writes no workout twice; one refused workout of three leaves two sent and offers a retry; a card that changes at the click is not sent; Stop leaves a running send alone → US2.2 US2.4 US2.6 US2.7 EC-07
- [ ] T124 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/workout/{WorkoutCard,PowerChart,steps}.tsx` and `apps/desktop-renderer/src/ui/coach-chat/workout/text.ts` → US2.1 US2.3 US2.5 US2.6 US2.7 US2.9 EC-07 EC-12 FR-011 FR-012 FR-014 FR-015 FR-016 (proof: T121, T122, T123)
- [ ] T125 BUILD Add a fake intervals.icu calendar for the real app in `apps/desktop/tests/helpers/workout-calendar-fake.ts`. It fills in steps, load and duration like `packages/core/tests/helpers/filled-calendar.ts`. It can lose an answer, refuse one workout and keep a write for later → US2.4 SC-002 (proof: T123)

### Part H: Plan creation in the window

- [ ] T126 [P] TEST `apps/desktop-renderer/tests/coach-chat-plan-creation.test.tsx`: the text box hint is translated while the Draft is open; the three steps and the Draft match the ADR-0094 content; a limit under an hour shows in minutes; the six timing cases → US7.4 FR-032 #1445 #1448
- [ ] T127 [P] TEST `apps/desktop/tests/e2e/coach-chat-plan-creation.spec.ts`: every step and the Draft have exactly one Discard, inside the card; the key notice shows while Plan creation is open; the Coach changes the open Draft in place → US7.1 US7.2 US7.3 FR-032 D-005
- [ ] T128 BUILD Write `apps/desktop-renderer/src/ui/coach-chat/plan-creation/`: the files of architecture section 7, as copies of `apps/desktop-renderer/src/ui/chat/plan-creation/` that lose the header, the second Discard and the state copies. The week step and the Draft chips share one set of controls → US7.1 US7.3 US7.4 FR-032 D-005 #1448 (proof: T126, T127)
- [ ] T129 BUILD Write `apps/desktop-renderer/src/coach-chat/plan-creation.ts` on the Plan creation requests of today. **Activate** names the Draft on the screen → US7.2 US7.3 FR-001 FR-032 #1445 (proof: T126, T127)
- [ ] T130 BUILD Move these tests to the new Chat: `apps/desktop/tests/e2e/{plan-creation-approve,plan-creation-coach-change,plan-creation-draft-changed,plan-creation-draft-changes,plan-creation-draft-chips,plan-creation-draft-ftp,plan-creation-draft-view,plan-creation-goal,plan-creation-limits,plan-creation-narrow-window,plan-creation-timing,plan-creation-usage-events,plan-creation-v1-conversion,plan-creation-week,plan-ftp-at-approve,replace-plan-clears-change-draft}.spec.ts` → SC-005 (proof: T127)

**Checkpoint**: The new Chat does everything that Release 1 needs.

---

## Group 5: I, after G, K, H and J

### Part I: remove the old Chat

- [ ] T131 [P] TEST `apps/desktop-renderer/tests/one-chat.test.ts`: no search, jump to a date, side panel, / menu or first-sync card is left; Release 1 shows no Release 2 control; no old Chat file, request or switch is left → FR-031 D-007 D-009 D-015 D-016 C-006
- [ ] T132 [P] TEST `apps/desktop/tests/e2e/coach-chat-every-state.spec.ts`: a message goes to the Coach while a Plan Change, a question or a workout waits; deciding the workout leaves the Plan Change, and the reverse; every typed message arrives once → US1.1 US3.4 FR-001 FR-002 SC-001 D-001
- [ ] T133 [P] TEST `apps/desktop/tests/e2e/coach-chat-calm-screen.spec.ts`: N waiting opens the oldest card; three notices show one; at most five rows are outside the conversation → US6.1 US6.2 FR-024 FR-025 SC-003 D-003
- [ ] T134 [P] TEST `apps/desktop/tests/e2e/coach-chat-delete-history.spec.ts`: Everything clears messages, cards, waiting workouts and questions, and keeps the Plan and a waiting Plan Change; a workout that is being sent refuses the delete and says so; older than 90 days keeps today's workout card, and it can still be sent; the first message after Everything shows and gets an answer; Plan Change cards and Undo in the range are gone after a restart → US5.4 US5.5 US5.6 FR-037 #1457 #1475
- [ ] T135 [P] TEST `apps/desktop/tests/e2e/coach-chat-old-data.spec.ts`: a / message from the old version waits as a normal message and can be removed; the conversation and the Plan of the old version are there; an old Plan Change check is gone and a new request works; every message, card, waiting item and Plan of the old folders is there → US1.8 US5.1 US5.7 FR-035 SC-004
- [ ] T136 [P] TEST `apps/desktop/tests/e2e/coach-long-conversation.spec.ts`: with 10,000 messages the newest show within 1 second → SC-006
- [ ] T137 [P] TEST Keep `packages/coach/tests/coach-timeline-erase-recovery.test.ts` green, with no change to what it expects → #1460 #1461
- [ ] T138 [P] TEST Keep `packages/engine/tests/memory-flush-outcome.test.ts` green, with no change to what it expects → #1461
- [ ] T139 [P] TEST Keep `packages/coach/tests/coach-timeline-daemon.test.ts` green, with no change to what it expects → #1449
- [ ] T140 [P] TEST Keep `packages/coach/tests/coach-timeline-legacy-opener.test.ts` green, with no change to what it expects → #1462
- [ ] T141 [P] TEST Keep `packages/engine/tests/claude-cli/session.test.ts` green, with no change to what it expects → #1465
- [ ] T142 [P] TEST Keep `packages/engine/tests/conversation-search-tool.test.ts` green, with no change to what it expects → FR-038 C-007
- [ ] T143 [P] TEST Keep `apps/desktop/tests/e2e/page-header-narrow.spec.ts` green, with no change to what it expects → #1340
- [ ] T144 [P] TEST Keep `packages/coach/tests/desktop-telegram-runtime.test.ts` green, with no change to what it expects → D-006
- [ ] T145 CHECK Run `verification/models/verify-desktop-chat/scripts/check.ts --facts` and the checks of the other models that part I changed. Full TLC runs need Java 11 or newer → D-008
- [ ] T146 BUILD Make the new Chat the only one. Remove the switch `ENDURAGENT_NEW_CHAT` from `packages/coach/src/desktop-chat/{new-chat-switch,wire,workout-card,plan-change-in-reply}.ts`, `apps/desktop/src/main/{new-chat-argument,security,platform-copy}.ts`, `apps/desktop-renderer/src/{platform-copy.ts,app/Shell.tsx,boot.ts,page-wiring.ts,state/store.ts}`, `packages/engine/src/agent/plan-change-request-tool.ts`, `packages/engine/src/chat-queue-runner.ts` and `apps/desktop/tests/helpers/` → D-015 C-006 (proof: T131)
- [ ] T147 BUILD Delete the old window code: `apps/desktop-renderer/src/chat/`, `apps/desktop-renderer/src/ui/chat/`, `apps/desktop-renderer/src/{state/chat-slice.ts,state/chat-stream.ts,state/coach-card-slice.ts,state/adapters/chat.ts,turn-state.ts,plan/chat-card.ts}`, and their tests in `apps/desktop-renderer/tests/`. Move what other pages still need first → FR-031 D-009 D-015 D-016 C-006 C-007 (proof: T131, T090)
- [ ] T148 BUILD Delete the requests that only the old Chat used, from `packages/coach-contract/src/chat-rpc.ts`, `packages/coach/src/daemon/chat-rpc.ts`, `packages/coach-client/src/call-timeouts.ts` and `packages/engine/src/index.ts`. Keep the stored message search and the Coach's search tool → FR-038 D-015 C-001 C-007 (proof: T131, T142)
- [ ] T149 BUILD Remove the old busy reason from `packages/coach-contract/src/coach-timeline.ts`, and the answer-box check from `packages/coach-contract/src/chat-rpc.ts` and `packages/coach/src/plan-change-operations.ts` → US5.7 D-015 (proof: T131, T134)
- [ ] T150 BUILD Move the other end-to-end tests in `apps/desktop/tests/e2e/` to the new Chat. Delete `apps/desktop/tests/e2e/{chat-composer-locked-editor,chat-retry-during-plan-question,chat-slash-sync-needs-intervals,coach-search,coach-jump-to-date}.spec.ts`, and take the search test out of `apps/desktop/playwright.e2e.config.ts` → FR-031 SC-005 (proof: T131, T132)
- [ ] T151 BUILD Keep the coach process code that the Keep rows name, with no change: `packages/coach/src/coach-timeline/`, the import of old conversations and the memory flush → #1449 #1460 #1461 #1462 (proof: T137, T138, T139, T140)
- [ ] T152 BUILD Delete the five old models `verification/models/verify-desktop-chat-{turn-queue,plan-changes,coach-decisions,plan-creation,attachments-hydration}/`. Fix the entries of `verification/models/verify-calendar-wiring/` and `verification/models/verify-intervals-sync-model/` that name old Chat files. Add fingerprints for parts D, E and H to `verification/models/verify-desktop-chat/scripts/facts.ts`. Read the changed functions again and update the fingerprints of the models that stay: `verification/models/{verify-workout-change-sets,verify-workout-preparation-turns,verify-npm-cli-lifecycle,verify-coach-change,verify-desktop-coach-timeline,verify-calendar-life-happened}/` → D-008 D-015 (proof: T145)
- [ ] T153 BUILD Remove old Chat entries from `tools/code-quality-baseline.json`, `tools/ui-tokens-baseline.json` and `apps/desktop-renderer/tests/class-string-guard.test.ts` → SC-007 (proof: T131, T090)
- [ ] T154 BUILD Remove the English texts that no code uses any more, such as the `/` menu and search, from all files in `packages/i18n/catalogs/` → FR-008 FR-031 (proof: T131)
- [ ] T155 BUILD Add the changeset for Release 1 with a `User-facing:` line in `.changeset/` → D-007 D-008 (proof: T131)

**Checkpoint**: There is one Chat.

---

## Group 6: L, after I

### Part L: translations and release checks

- [ ] T156 CHECK Run `pnpm check:catalogs` and `pnpm i18n:check` with no flag in `packages/i18n/src/unshipped-flags.json`: all 17 languages are complete → D-008
- [ ] T157 CHECK Run `apps/desktop-renderer/tests/coach-chat-size.test.ts` and `wc -l` on the Chat folders → SC-007
- [ ] T158 CHECK **Operator:** set the spend limit first. Then run `tools/coach-eval/desktop-run.ts` for each model: at least 19 of 20 requests go to the right tool. Add the table to `tools/coach-eval/RESULTS.md` → SC-008
- [ ] T159 CHECK For each Keep row of `specs/004-desktop-chat-simplification/carry-over.md`: its test is green, and the pull request of its part has a run that fails without the behavior. Put the table in the umbrella pull request → SC-005
- [ ] T160 CHECK Compare every Release 1 board with the app, light, dark and 760 px: `render-boards.ts`, `dom-sampler.ts` and `audit-parity.ts` in `verification/models/verify-design-parity/scripts/`. List each difference and its reason → D-008
- [ ] T161 CHECK Run `verification/models/verify-desktop-chat/scripts/check.ts` with every rule on and each planted fault. It needs Java 11 or newer and about half an hour → D-008
- [ ] T162 BUILD Translate `coachChat.` and `feedback.` into the 16 other languages in `packages/i18n/catalogs/` with the translation skill. Then remove the flag `new-chat` from `packages/i18n/src/unshipped-flags.json`. The English text is final at this point → US7.4 D-008 (proof: T156)
- [ ] T163 BUILD Fix any size row that is over in `apps/desktop-renderer/src/coach-chat/` and `apps/desktop-renderer/src/ui/coach-chat/`, by moving or cutting lines. The total stays at 9,000 → SC-007 (proof: T157)
- [ ] T164 CHECK Run all acceptance scenarios of Release 1 in the real app, light and dark, and save one screenshot or video for each → D-008 SC-001
- [ ] T165 CHECK Record the before and after videos of the main flows, and attach them to the umbrella PR → D-008
- [ ] T166 CHECK **Operator:** run the live intervals.icu test in the plan: send, check, delete → D-008 SC-002
- [ ] T167 CHECK **Operator:** publish the new website privacy page with the release. It is in another repository → FR-046 FR-047
- [ ] T168 CHECK Merge `origin/main` into the epic branch, run `pnpm check`, the strict checks and the full test suite, and wait for CI on #1511 → D-008 SC-005
- [ ] T169 CHECK **Operator:** approve Release 1, and the merge of #1511 → D-008

**Checkpoint**: Release 1 is ready for the maintainer.

---

## Release 2

### Part M: custom workouts in the coach process (Release 2)

- [ ] T170 [P] TEST `packages/coach/tests/custom-workouts.test.ts`: changing, ending or replacing a Plan keeps custom workouts; keep and restore after a change in intervals.icu; the two Calendar events carry no workout content → FR-040 FR-042 FR-046
- [ ] T171 [P] TEST `packages/coach/tests/desktop-chat-same-day.test.ts`: a failed send does not mark the Plan ride → US11.3 FR-043
- [ ] T172 CHECK Run `verification/models/verify-desktop-chat/scripts/check.ts` with Replace in the model and its own check → FR-043
- [ ] T173 BUILD Extend the model in `verification/models/verify-desktop-chat/model/` with Replace and a new check: a Plan ride is marked Replaced only after the send succeeded → US11.3 FR-043 (proof: T172)
- [ ] T174 BUILD Write `packages/coach-contract/src/custom-workout.ts` and `packages/coach/src/custom-workouts/{read,remove,changed}.ts`. They read sent sets and the synced calendar, and they do not need a Plan → US10.1 US10.2 US10.3 US10.4 FR-039 FR-040 FR-041 FR-042 (proof: T170)
- [ ] T175 BUILD Add the same-day choice to `packages/coach/src/desktop-chat/workout-card.ts` and mark the Plan ride after the send → US11.1 US11.2 US11.3 FR-043 (proof: T171)
- [ ] T176 BUILD Add `calendar_custom_opened` and `calendar_custom_removed` to `packages/coach-contract/src/usage-events.ts` and `guides/privacy.md` → FR-046 (proof: T170)

### Part N: Calendar and the same-day choice (Release 2)

- [ ] T177 [P] TEST `apps/desktop-renderer/tests/calendar-custom-workouts.test.tsx`: Plan time and Custom time are separate; the details show steps, state, Ask the coach and Remove → FR-039 FR-041
- [ ] T178 [P] TEST `apps/desktop/tests/e2e/calendar-custom-workouts.spec.ts`: custom workouts show with no Plan; a custom workout stays when the Plan is changed, ended or replaced; a workout changed in intervals.icu can be kept or restored; Remove asks first, then removes it in both places; names stay inside their tiles while the details are open → US10.1 US10.2 US10.3 US10.4 FR-039 FR-045
- [ ] T179 [P] TEST `apps/desktop/tests/e2e/coach-chat-same-day.spec.ts`: Add alongside is selected first; Replace marks the Plan ride after the send; the Sent line opens the workout in Calendar → US11.1 US11.2 FR-043 FR-044
- [ ] T180 BUILD Show custom workouts in `apps/desktop-renderer/src/ui/calendar/CalendarGrid.tsx` and `apps/desktop-renderer/src/calendar/grid.ts`, with the **Custom** badge and two separate times → US10.1 US10.2 FR-039 FR-045 (proof: T177, T178)
- [ ] T181 BUILD Write `apps/desktop-renderer/src/ui/calendar/CustomWorkoutSheet.tsx` and `apps/desktop-renderer/src/calendar/custom-workout-controller.ts`: steps, state, **Ask the coach**, **Remove…**, keep or restore → US10.3 US10.4 FR-041 FR-042 (proof: T177, T178)
- [ ] T182 BUILD Add **Add alongside**, **Replace** and the link in the Sent line to `apps/desktop-renderer/src/ui/coach-chat/workout/WorkoutCard.tsx`. The row has 60 lines for this → US11.1 US11.2 FR-043 FR-044 (proof: T179)

### Part O: Release 2 checks

- [ ] T183 CHECK Run every acceptance scenario of user stories 10 and 11 in the real app, light and dark, and compare every Release 2 board. Videos go in the Release 2 umbrella pull request → D-007
- [ ] T184 BUILD Translate the Release 2 text, run the release checks for Release 2, and add its changeset in `.changeset/` → D-007 D-008 (proof: T183)
- [ ] T185 CHECK **Operator:** run the live test for Release 2: replace a Plan ride, remove a custom workout → D-008
- [ ] T186 CHECK **Operator:** approve Release 2 → D-008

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
