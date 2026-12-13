---
target_workspace: enduragent-desktop
ui_change: true
stateful_arch: true
---

# Feature Specification: Desktop Chat simplification

**Feature Branch**: `epic/desktop-chat-simplification`

**Created**: 2026-12-12

**Status**: Spec accepted (#1508). The [architecture](architecture.md), the TLC model and the [build plan](plan.md) are written. The plan waits for its review. No product code is written yet.

**Input**: ADR-0097 and, for workouts, ADR-0096. These records, their handoffs and the design boards are maintainer notes outside this repository. The [Decisions](#decisions) table lists what they decided. Behavior numbers (B1 to B24) are also from ADR-0097.

**Companion files**: [carry-over.md](carry-over.md) lists every past Chat fix and says whether the new Chat keeps it. [tasks.md](tasks.md) lists the work for each part.

**Baseline**: commit `4170a4773` on `main`.

## Goal

Replace the desktop Chat with a much smaller one. The athlete can always talk to the Coach. Nothing reaches their intervals.icu calendar without a click. The screen shows the conversation, with very little around it.

There are two releases (D-007):

1. **New Chat**: user stories 1 to 9.
2. **Calendar**: user stories 10 and 11.

## Decisions

D-001 to D-016 are from ADR-0097. *(Assumed)* marks a default that the maintainer can still change.

| Decision | What it says |
| --- | --- |
| D-001 | Build all of ADR-0096: every typed message goes to the Coach, and no custom workout reaches intervals.icu without **Send**. Coach and Calendar are both included. |
| D-002 | Coach Questions stay. An option answers in one click, a typed message is the athlete's own answer, and the text box never locks. |
| D-003 | Around the conversation there is at most one waiting line and one notice. Files and waiting messages sit inside the text box frame. |
| D-004 | Every Coach card that asks for action uses one style, with the main action first. Calendar cards and Plan creation keep theirs. |
| D-005 | Plan creation keeps its ADR-0094 design, with four changes. It has one Discard button, inside the card. It uses the normal header and the one notice place. The text box hint is translated. |
| D-006 | Desktop Chat has no slash commands. Text that starts with `/` is a normal message. Telegram keeps its commands. |
| D-007 | There are two releases: the new Chat, then Calendar. |
| D-008 | A release is done when its [release checks](#release-checks) pass. |
| D-009 | The unused first-sync card goes. *(Assumed)* |
| D-010 | **Ask the coach** adds its text below unsent text and never replaces it. *(Assumed)* |
| D-011 | Notices show in a fixed order, most urgent first. *(Assumed)* |
| D-012 | The waiting line opens the oldest waiting card. *(Assumed)* |
| D-013 | If the athlete changes the subject while a question is open, the message is saved as their answer. The Coach replies to it, and the question closes. *(Assumed)* |
| D-014 | A Feedback button in the left sidebar opens a short form. It ships in the same release that removes `/feedback`. |
| D-015 | Chat is rebuilt from a small base and the old code is deleted. The coach process owns the chat. |
| D-016 | The new Chat leaves out search, jump to a date and the side panel. |
| D-017 | The Telegram bot that the desktop app runs keeps its own workout tools and its question before each write. The workout card is only for Chat. *(Assumed, from the spec review)* |
| D-018 | The cost of the Plan Change check counts toward the daily spend limit. The app has no spend limit for one reply, and this spec does not add one. This makes "the turn's spend cap" in ADR-0096 decision 3 exact. *(Assumed, from the spec review)* |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Always talk to the Coach (Priority: P1)

The athlete types and sends at any time. Every message goes to the Coach. A message sent while the Coach is busy or not available waits in view, then goes by itself.

**Why this priority**: Today the text box can lock, and some messages never reach the Coach. Nothing else in Chat matters until this works.

**Independent Test**: Put Chat in each waiting state (Plan Change, Coach Question, workout card, Plan creation, Coach replying, no AI). Send a message in each one and confirm that the Coach receives it once.

**Acceptance Scenarios**:

1. **Given** a waiting Plan Change, Coach Question or workout card, **When** the athlete sends a message, **Then** it goes to the Coach (B4).
2. **Given** the Coach is replying, **When** the athlete sends two more messages, **Then** both show as waiting. They go in order after the reply ends.
3. **Given** a message is waiting, **When** the athlete removes it, **Then** it is never sent.
4. **Given** the Coach is replying, **When** the athlete presses Stop, **Then** the reply stops, and the part already written stays with **Retry** and **Discard**.
5. **Given** a stopped reply, **When** the athlete presses Retry, **Then** the new reply replaces the stopped one, and the athlete's message shows once.
6. **Given** the app loses its connection to the coach process, **When** the connection returns, **Then** Chat shows the current state without a restart. The unsent text is still there.
7. **Given** text that starts with `/`, with or without files, **When** the athlete sends it, **Then** it goes to the Coach as a normal message. No menu opens (B18).
8. **Given** the old version left a `/` message waiting, **When** the new version opens, **Then** it is a normal waiting message. The athlete can still remove it.
9. **Given** a message waits because the AI key fails, **When** the athlete fixes the key, **Then** the message goes by itself, without Retry.
10. **Given** the app closed during a reply while a later message waited, **When** the app starts again, **Then** the reply shows as stopped. The later message waits until the athlete picks Retry or Discard.

---

### User Story 2 - Review a custom workout before it is sent (Priority: P1)

The athlete asks for a workout in their own words. A card shows the steps and a power chart. They can ask for changes, send it to intervals.icu, or cancel.

**Why this priority**: When every message reaches the Coach, this card is what stops the Coach from writing to the real calendar without asking. It ships with story 1.

**Independent Test**: With a fake intervals.icu, ask for a workout, change it, send it, and confirm one write. Repeat with Cancel and confirm no write.

**Acceptance Scenarios**:

1. **Given** an active Plan, **When** the athlete types "create 50 minutes workout, 10 min warmup from 90→100 watts, 4x 10 min at 120 watts 10 min at 100 watts", **Then** the message reaches the Coach and one workout card appears. The card says that the steps add up to 1h 30m (B1).
2. **Given** a workout card, **When** the athlete has not clicked Send, **Then** nothing is written to intervals.icu (B2).
3. **Given** a workout card, **When** the athlete types "make it 50 min", **Then** the same card updates and no second card appears (B7).
4. **Given** a running send, **When** the app closes or the answer is lost, **Then** a restart or a retry writes no workout twice (B3).
5. **Given** intervals.icu is not connected, **When** the athlete clicks Send, **Then** the card says so and offers to connect.
6. **Given** intervals.icu refuses one of three workouts, **When** the send ends, **Then** the card shows which two it sent. It offers to retry the third.
7. **Given** a workout card, **When** the card updates at the moment the athlete clicks Send, **Then** the app does not send the unseen version. The athlete clicks Send again on the new version.
8. **Given** a workout card is waiting, **When** the athlete asks for a different workout, **Then** the Coach says that one is waiting. The Coach offers to replace it. The waiting card does not change until the athlete agrees. *(Assumed)*
9. **Given** the app started with no intervals.icu key or no network, **When** the athlete asks for a workout, **Then** the card shows. The app writes nothing before Send. Send works after the athlete connects.
10. **Given** the desktop app runs the Telegram bot, **When** the athlete asks it for a workout, **Then** the bot asks before it writes, as today. The athlete can confirm or cancel there (D-017).

---

### User Story 3 - Change the Plan by asking (Priority: P1)

The athlete asks to change the active Plan. The Coach checks it during the same reply. A change that works shows as a card that needs approval. If the check needs more detail, or the change is not possible, the Coach says so in words.

**Why this priority**: The adaptive Plan stays. Today this path is the one that traps the athlete.

**Independent Test**: With an active Plan, ask for a possible change, an unclear change and an impossible change. Confirm a card for the first and a plain reply for the other two.

**Acceptance Scenarios**:

1. **Given** an active Plan, **When** the athlete asks for a change that the Plan can make, **Then** one card asks for approval. The Plan does not change until the athlete approves (B9).
2. **Given** an unclear request, **When** the check needs an answer, **Then** the Coach asks in the conversation. The athlete answers in the normal text box.
3. **Given** a Plan Change is already waiting, **When** the athlete asks for another, **Then** the Coach says that one is waiting. No second card appears.
4. **Given** a Plan Change and a workout card are both waiting, **When** the athlete decides one, **Then** the other stays.
5. **Given** the daily spend limit is set to stop the Coach, **When** a check reaches it, **Then** the Coach finishes the reply and its card. The next message waits with the spend notice.
6. **Given** Plan Changes are paused because training data is old, **When** the athlete approves a waiting card, **Then** the card says why it cannot apply. The notice place stays free for other notices.

---

### User Story 4 - Answer a Coach Question (Priority: P2)

The Coach sometimes asks the athlete to choose. They click an option or type their own answer in the normal text box.

**Why this priority**: The feature works today, but its traps make it one of the worst parts of Chat.

**Limit**: Today only the ChatGPT connection (`openai-codex`) can ask these questions. With other AI providers the Coach asks in words. This spec does not change that.

**Independent Test**: Save an open question through the coach process, so that the test needs no live AI. Answer it once by click and once by typing. Press Escape in the text box and confirm that the question stays.

**Acceptance Scenarios**:

1. **Given** an open question, **When** the athlete clicks an option, **Then** the answer is saved with that one click and the Coach continues.
2. **Given** an open question, **When** the athlete sends a message, **Then** it is saved as their own answer and the Coach replies to it (B5).
3. **Given** an open question, **When** the athlete presses Escape or a number key outside the card, **Then** the question stays open (B6).
4. **Given** an open question, **When** the app restarts, **Then** the question is still open with the same options.
5. **Given** an open question with the focus inside its card, **When** the athlete presses Escape or clicks Skip, **Then** the question closes as skipped. The Coach continues.

---

### User Story 5 - Open Chat and find everything there (Priority: P1)

The athlete opens the new version and sees the same conversation and Plan. They scroll back to the first message. Delete history still works.

**Why this priority**: The new Chat must not lose saved data.

**Independent Test**: Open a data folder saved by the old version in the new one. Compare the messages, cards, waiting items, Plan and unsent text.

**Acceptance Scenarios**:

1. **Given** a conversation and a Plan saved by the old Chat, **When** the athlete opens the new version, **Then** both are there (B21).
2. **Given** a long conversation, **When** the athlete scrolls up, **Then** older messages load until the first one, and the view does not jump.
3. **Given** the athlete is reading older messages, **When** a new message arrives, **Then** the view stays in place and "Jump to latest" shows.
4. **Given** cards are waiting, **When** the athlete deletes everything, **Then** the messages and cards go. Waiting workouts and questions close. The Plan and Calendar stay the same. A Plan Change that waits for approval stays and can still be decided, as today.
5. **Given** a workout is being sent, **When** the athlete deletes history, **Then** the app asks them to wait and deletes nothing.
6. **Given** a workout card from today is waiting, **When** the athlete deletes messages older than 90 days, **Then** the card stays. The athlete can still send it.
7. **Given** the old version left a Plan Change check open in its answer box, **When** the new version opens, **Then** that check closes. Nothing shows for it. A new Plan change request works.

---

### User Story 6 - A calm screen (Priority: P2)

The conversation fills the screen. One line at the top says how many cards are waiting. One notice can show above the text box. All cards that need action look the same.

**Why this priority**: It is the change the athlete sees most, but it needs stories 1 to 4 first.

**Independent Test**: Create three waiting cards and three notices at the same time. Count what shows outside the conversation.

**Acceptance Scenarios**:

1. **Given** several cards are waiting, **When** the athlete looks at Chat, **Then** one line says "N waiting · Review", and it opens the oldest (B14).
2. **Given** several notices apply, **When** the athlete looks above the text box, **Then** only the most urgent one shows (B15).
3. **Given** the most urgent notice is solved, **When** another still applies, **Then** that one shows next.
4. **Given** a card about today's workout, **When** midnight passes with the app open, **Then** the card updates (B24).
5. **Given** a decided card, **When** the athlete scrolls past it, **Then** it is one short line that says what happened.

---

### User Story 7 - Make a Plan in Chat (Priority: P2)

Plan creation keeps its three steps and live Draft. It has one Discard button, the normal header and the normal notices. The athlete can still talk to the Coach while it is open.

**Why this priority**: The design is approved and good. Only its edges change.

**Independent Test**: Run Plan creation from Calendar and from Chat. At each step, count the Discard buttons and send a message to the Coach.

**Acceptance Scenarios**:

1. **Given** any step of Plan creation or the Draft is open, **When** the athlete looks for Discard, **Then** there is exactly one. It is inside the card (B17).
2. **Given** Plan creation is open, **When** the AI key fails, **Then** the notice shows (B16).
3. **Given** the Draft is open, **When** the athlete asks the Coach to change it, **Then** the Draft updates in place.
4. **Given** the app language is not English, **When** the Draft is open, **Then** the text box hint is in that language.

---

### User Story 8 - Attach files (Priority: P2)

The athlete adds up to 5 files to a message by choosing, pasting or dropping them.

**Why this priority**: Athletes share ride files, workout files and screenshots with the Coach. It stays, in a simpler form.

**Independent Test**: Add a file in each of the three ways. Add a sixth file, and a file that cannot be read. Send the message.

**Acceptance Scenarios**:

1. **Given** 5 files are attached, **When** the athlete adds a sixth, **Then** the app says that the limit is 5. The athlete can still send the other 5.
2. **Given** a file that cannot be read, **When** it is added, **Then** it shows why, and the athlete can remove it and send the rest.
3. **Given** a workout file with several workouts, **When** it is added, **Then** the athlete picks one before sending.
4. **Given** files are attached and not sent, **When** the app restarts, **Then** the text and the files are still there.

---

### User Story 9 - Send feedback (Priority: P2)

A Feedback button in the left sidebar opens a short form. The note goes to the Enduragent authors, not to the Coach.

**Why this priority**: The `/feedback` command goes away in the same release. Without this form, the app has no way to report a problem.

**Independent Test**: Send a note with a fake mailbox that accepts it, then with one that fails.

**Acceptance Scenarios**:

1. **Given** the form is open, **When** the athlete sends a note, **Then** the app confirms that it was received (B19).
2. **Given** sending fails, **When** the form shows the error, **Then** the note is still there to send again (B20).
3. **Given** no AI is connected, **When** the athlete sends a note, **Then** it works the same.

---

### User Story 10 - See custom workouts in Calendar (Priority: P1, Release 2)

Custom workouts show in Calendar with a **Custom** badge, with or without a Plan. The athlete can open one, ask the Coach about it, or remove it.

**Why this priority**: Until this ships, a sent workout shows only on intervals.icu.

**Independent Test**: Send a custom workout. Open Calendar with a Plan, then end the Plan, and confirm that the workout shows both times.

**Acceptance Scenarios**:

1. **Given** no active Plan, **When** the athlete opens Calendar, **Then** custom workouts show (B11).
2. **Given** a sent custom workout, **When** the Plan is changed, ended or replaced, **Then** the workout stays on intervals.icu and in Calendar (B10).
3. **Given** a custom workout that was changed in intervals.icu, **When** the athlete opens it, **Then** they can keep the new version or restore theirs (B13).
4. **Given** a custom workout, **When** the athlete chooses Remove and confirms, **Then** it is removed from intervals.icu and Calendar, and the Plan does not change.
5. **Given** unsent text in Chat, **When** the athlete clicks **Ask the coach** on a workout, **Then** the new text goes below the unsent text (B8).

Scenario 5 also applies to the **Ask the coach** buttons that exist today, so it is built in Release 1.

---

### User Story 11 - Handle a day that already has a Plan ride (Priority: P2, Release 2)

If the day already has a Plan ride, the card asks before sending: **Add alongside** or **Replace**.

**Why this priority**: It avoids two hard rides on one day by accident. Keeping both is a safe default until it ships.

**Independent Test**: Ask for a workout on a Plan ride's day. Send once with each choice.

**Acceptance Scenarios**:

1. **Given** a Plan ride on the same day, **When** the card shows, **Then** **Add alongside** is selected.
2. **Given** the athlete picks **Replace** and sends, **When** the send succeeds, **Then** the Plan ride is marked Replaced and is not deleted (B12).
3. **Given** the athlete picks **Replace**, **When** the send fails, **Then** the Plan ride is not marked Replaced.

### Edge Cases

Each rule below is *(Assumed)* unless it names a decision.

- **Subject change while a question is open:** the message is saved as the athlete's own answer, and the Coach replies to what it says (D-013).
- **A message that was already waiting when the question appeared:** it goes to the Coach as a normal message. It is not used as the answer, because the athlete had not seen the question. The question stays open.
- **A long message or files while a question is open:** the whole message goes to the Coach as a normal message, with its files. The question is marked as answered by it. Today a typed answer is limited to 2,000 characters and has no files.
- **Stop while the Coach prepares a workout:** the reply stops. No half-finished card stays.
- **Stop during a Plan Change check:** the check ends, and no card appears. The check never runs longer than the reply may run.
- **Stop, Retry or Discard after the reply already made a Plan Change or a question:** that card stays. Retry does not make a second one.
- **Stop while a workout is being sent to intervals.icu:** Stop ends only the Coach's reply. The send continues and its card shows the result.
- **Window closed:** the coach process finishes the current reply and sends the waiting messages. The result shows when the window opens again.
- **App quit during a reply:** at the next start the reply shows as stopped, with Retry and Discard. It does not start again by itself.
- **Daily spend limit reached, when the limit is set to stop the Coach:** the message waits and the notice explains it. It goes by itself on the next day, or when the athlete raises the limit or turns the stop off. When the limit only warns, nothing waits. Cards that need no AI still work, including **Send to intervals.icu**.
- **No AI, or an AI key that fails:** messages wait, and the notice or card from ADR-0095 shows. They go by themselves when an AI works.
- **The day of a waiting workout passes:** the card says so and cannot be sent.
- **The connected intervals.icu account changes while a card waits:** the card cannot be sent to the new account.
- **Two actions at the same moment**, such as a double click on Send or on an option: only the first one counts.
- **Text in files, rides or calendar notes that tells the Coach to send or approve something:** it has no effect. Only the athlete's click sends or approves.
- **Unsent feedback note:** it stays in the form after the form closes or the page changes, until it is sent or the app quits. It is never saved to disk. *(Assumed)*

## Requirements *(mandatory)*

### Functional Requirements

**Sending and replies**

- **FR-001**: The text box and Send MUST stay available while a Plan Change, a Coach Question, a workout card or Plan creation is open. Send is off only when there is nothing to send, or while an attached file is not ready.
- **FR-002**: Every sent message MUST go to the Coach. No other part of the app may take it.
- **FR-003**: A message that cannot go yet MUST show as waiting, with the reason. The athlete MUST be able to remove it until it goes.
- **FR-004**: Waiting messages MUST go by themselves, in order, at most once each, including after a restart or a lost connection. There are two cases, as today. In the first case, the message waits and goes by itself later. This is the case when there is no AI, or when the daily spend limit blocks the message. It is also the case when the AI refuses it because of the key, the credit or the model. The second case is any other stop or failure, for example a rate limit or a lost network. Later messages MUST then wait until the athlete picks Retry or Discard.
- **FR-005**: Stop MUST end the current reply. If the first try fails, a second press MUST try again.
- **FR-006**: A stopped or failed reply MUST offer Retry and Discard. Retry MUST replace the stopped reply. Discard MUST let later messages go. With no AI connected, Retry is off, and Remove and Discard still work.
- **FR-007**: Unsent text and attached files MUST survive a page change, a lost connection and a restart.
- **FR-008**: The Chat MUST have no slash commands and no `/` menu (D-006). The desktop message queue MUST treat `/` text as an ordinary message, also for items that the old version saved. The Coach MUST NOT tell the athlete to type `/plan` or `/feedback`. It says to ask in Chat or use Calendar.
- **FR-009**: **Ask the coach** and other buttons that add text MUST add it below any unsent text, and place the cursor after it (D-010).

**Custom workouts**

- **FR-010**: In Chat, the Coach MUST NOT write a custom workout to intervals.icu, except through a workout card that the athlete sends (ADR-0096 decision 5). To write means to create, change or delete. Chat MUST NOT have the Coach's direct write tools in any connection state. The workout card MUST also work when the app starts with no intervals.icu key or no network.
- **FR-011**: The workout card MUST show the date, duration, power, a power chart and the steps. It MUST say when the steps do not match what the athlete asked for.
- **FR-012**: One click on Send MUST send the workout or the set, and only the version on the screen. A new version MUST turn off the old Send. The app MUST NOT write the same workout twice.
- **FR-013**: A change request in Chat MUST update the same card. There MUST be at most one workout card waiting. A request for a different workout MUST NOT change the waiting card without the athlete's agreement.
- **FR-014**: The card MUST cover every state on boards 3a to 3k, with the buttons shown there.
- **FR-015**: The card MUST survive a restart without a new AI call.
- **FR-016**: Steps that repeat MUST look different from steps that do not. This fixes boards 2c and 5.

**Plan Changes**

- **FR-017**: The Coach MUST run the Plan Change check during its reply, and answer unclear or impossible requests in words (ADR-0096 decision 3). The cost of the check MUST count toward the daily spend limit (D-018). Its AI calls and time MUST count toward the limits that a reply already has.
- **FR-018**: A Plan Change MUST NOT take effect until the athlete approves it. Life happened keeps its one-tap rule (ADR-0094).
- **FR-019**: The Coach MUST NOT use the workout card to change a Plan workout.
- **FR-020**: The existing Plan Change cards MUST stay: the full card, the single-workout card, the choice for today, the kept intervals.icu edit, and Undo.

**Coach Questions**

- **FR-021**: One click on an option MUST answer the question. With no AI connected, the options are off and Skip still works.
- **FR-022**: A message sent while a question is open MUST be saved as the athlete's own answer. There MUST be no separate answer box (D-002). It goes as one normal message with its files, the question is marked as answered by it, and the Coach MUST reply once.
- **FR-023**: Number keys and Escape MUST act on a question only while the focus is inside its card. The card keeps today's Skip button, and Escape inside the card does the same. *(Assumed)*

**The screen**

- **FR-024**: Outside the conversation, Chat MUST show at most the header, one waiting line, one notice, the text box and the disclaimer (D-003). Files and waiting messages are inside the text box frame. "Jump to latest" floats over the conversation and MUST NOT hide a message.
- **FR-025**: The waiting line MUST count every card that still needs the athlete's decision and whose day has not passed. It MUST open the oldest one (D-012). Cards that only inform, link or offer Dismiss do not count. The AI setup card and the free-model card do not count. An **Undo** counts only while it waits for approval.
- **FR-026**: The notice order MUST be: AI key problem, daily spend limit, Retry or Discard, free model, still connecting (D-011). It MUST be the same during Plan creation. Nothing else uses the notice place. An error from one action, such as Stop or a card button, MUST show on that message, card or button. Paused Plan Changes and a refused approval MUST show in the Plan Change card, or in the Coach's reply if there is no card. *(Assumed)*
- **FR-027**: Every Coach card that asks for action MUST use one style, with the main action first. A decided card MUST become one line (D-004).
- **FR-028**: Cards and messages MUST show in time order. A new card MUST show within 2 seconds after it is created, while Chat is open *(Assumed)*. Today it can take 15 seconds.
- **FR-029**: Chat MUST follow the newest item, unless the athlete scrolled up.
- **FR-030**: Cards that depend on the day MUST update at midnight.
- **FR-031**: Chat MUST NOT have search, jump to a date, or the side panel (D-016). The old first-sync card MUST go (D-009).

**Plan creation, files and feedback**

- **FR-032**: Plan creation MUST keep the ADR-0094 design, with the four changes in D-005.
- **FR-033**: Attachments MUST keep today's file types and limits, and the three ways to add a file.
- **FR-034**: The Feedback form MUST send the note to the existing mailbox (D-014). The stored fields, the length limit and the "too long" message stay as they are today. The Coach MUST NOT see the note.

**History and data**

- **FR-035**: The new Chat MUST open data saved by the old version: messages, cards, waiting items, Plans, settings, unsent text and files. The one exception is a Plan Change check that waits in the old answer box: it MUST close at the first start. A Plan Change that waits for approval MUST stay.
- **FR-036**: The athlete MUST be able to scroll back to the first message.
- **FR-037**: Delete history MUST keep its three choices: older than 90 days, older than a year, and everything. It MUST remove the messages, cards, files and Undo in the chosen range, and nothing newer. An open question goes with its message, as today. Waiting workouts in the range MUST close (ADR-0096 decision 8). A Plan Change that waits for approval MUST stay visible, as today. It MUST refuse while a reply runs, a message waits (as today), or a workout is being sent. It MUST say which of these is the reason. The coach process gives one reason for all of them today, so its answer must change. The Plan, Calendar and unsent text MUST stay.
- **FR-038**: The Coach MUST still be able to look up old messages when it answers.

**Calendar (Release 2)**

- **FR-039**: Calendar MUST show custom workouts with a Custom badge, with or without a Plan, and show Plan time and Custom time separately.
- **FR-040**: Changing, ending or replacing a Plan MUST NOT remove a custom workout.
- **FR-041**: A custom workout MUST open with its steps, its intervals.icu state, **Ask the coach** and **Remove…**. Remove MUST ask for confirmation.
- **FR-042**: If a custom workout was changed in intervals.icu, the athlete MUST be able to keep that version or restore theirs.
- **FR-043**: On a day with a Plan ride, the card MUST offer **Add alongside** (default) and **Replace**. Replace MUST mark the Plan ride only after the send succeeds.
- **FR-044**: The "Sent" line MUST link to the workout in Calendar.
- **FR-045**: Workout names MUST stay inside their Calendar tiles while the details panel is open. This fixes board 4b.

**Privacy and events**

- **FR-046**: Usage events MUST never contain message text, workout content, Plan content, notes or keys. New events MUST be in the event catalog and on the privacy page in the release that adds them. Release 1 adds `workout_review_shown`, `workout_review_sent`, `workout_review_canceled` and `workout_review_failed`. Release 2 adds `calendar_custom_opened` and `calendar_custom_removed`. A workout sent or canceled in Chat MUST record only its `workout_review_*` event, not also `change_set_decided`. The features that go away have no events to remove. The Feedback form sends no usage event *(Assumed)*.
- **FR-047**: The privacy page MUST describe the Feedback form in place of the `/feedback` command, for desktop.

### Key Entities

- **Conversation item**: one entry in the conversation. It is a message or a card, with a time and an order.
- **Waiting message**: a message that the athlete sent and the Coach has not started. It has a reason for waiting.
- **Reply**: the Coach's answer to one or more messages. It is in progress, finished, stopped or failed.
- **Workout Change Set**: one or more custom workouts with their send state. Its states are in ADR-0096.
- **Plan Change**: a proposed change to the active Plan. It is waiting, approved, not applied, replaced or undone.
- **Coach Question**: a question with 2 to 5 options. It is open, answered, skipped or closed.
- **Notice**: a short message above the text box, with a reason, a priority and sometimes a button.
- **Unsent message**: the text and files in the text box.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In every waiting state in User Story 1, 100% of typed messages reach the Coach, once each.
- **SC-002**: In automated failure tests, there are 0 writes without a click on Send and 0 workouts written twice. The tests cover a lost answer, a closed app, a refused write and a changed day. They also cover a start with no key and a start with no network.
- **SC-003**: With three cards waiting and three notices active, Chat shows at most 5 rows outside the conversation. Today it is about 8 to 10, estimated from the code and not measured.
- **SC-004**: A data folder saved by the old version opens with 100% of its messages, cards, waiting items and Plans.
- **SC-005**: Every "Keep" row in [carry-over.md](carry-over.md) has a passing test that fails without the behavior.
- **SC-006**: With 10,000 saved messages, the newest messages show within 1 second after the coach process is ready. *(Assumed)*
- **SC-007**: Chat code meets the size limits below.
- **SC-008**: With a Plan active, the coach eval (`tools/coach-eval`) sends 10 workout requests and 10 Plan change requests to each model that it tests. Each request uses different words. At least 19 of 20 go to the right tool. This needs new eval work: an active Plan, and the desktop tools and prompt. It is a separate run with its own spend limit, which the maintainer sets before the first run. *(Assumed)*

### Release checks

Both releases need all of these, from D-008:

1. Every acceptance scenario for the release passes in the real app, in light and dark.
2. Before and after videos of the main flows, and side-by-side screenshots against the design with every difference listed.
3. One live test with a test workout on a maintainer's intervals.icu account: send it, check it there, delete it.
4. All languages translated after the English text is final.
5. Every success criterion for the release is met, and the automated tests pass. The old Chat files are gone. The combined TLC model passes with no rule switched off.
6. The maintainer approves the release.

## Constraints from ADR-0097

This section is for the builders. It names code on purpose, because D-015 is a decision about the code.

### Who owns what

- **C-001**: The coach process owns the conversation, waiting messages, replies, cards, Plan Changes, Coach Questions and Plan creation state. The window shows them and sends what the athlete does.
- **C-002**: The coach process sends waiting messages. Today the window does it (`drain()` in `chat/controller.ts`), which is why so many locks exist.
- **C-003**: The window reads one current state and then receives changes in order. If it misses one, it reads the current state again. This replaces the separate loads and the 15-second timeline refresh.
- **C-004**: The window keeps only the text being typed and what is open on screen. It has no second copy of anything in C-001. There is one exception: while the connection is lost, the window keeps the messages that the coach process has not accepted yet. It removes each one when the coach process accepts it.
- **C-005**: No part of Chat may lock another part. A button can be busy only for its own action.
- **C-006**: The old Chat code is deleted in Release 1. The two never ship together.
- **C-007**: The stored message search stays in the coach process, because the Coach uses it (`conversation_search`). Only the window's search goes.
- **C-008**: Telegram and the npm command-line apps keep their behavior. The Telegram bot in the desktop app uses the same Coach engine as Chat. The engine must therefore choose the workout tools for each chat (D-017). Chat gets the workout card tools. That bot keeps today's tools and their confirmation. This is new engine work, because today the engine picks these tools once for all chats. A test MUST show that Chat never has the direct write tools, and that the bot has them only behind its confirmation. The only text that changes there is the sentence in FR-008.

```mermaid
flowchart LR
  A[Athlete] --> W[Chat window<br/>shows items, keeps typed text]
  W -- "send, stop, click a card" --> P[Coach process<br/>owns the chat]
  P -- "current state, then changes" --> W
  P --> AI[AI provider]
  P --> DB[(Conversation and<br/>waiting messages)]
  P --> PL[(Plan and<br/>Plan Changes)]
  P --> WS[(Workout Change Sets)]
  WS -- "only after Send" --> I[intervals.icu]
  PL -- "after approval" --> I
  W -- "Feedback form" --> M[Feedback mailbox]
```

### Size limits

Measured on `4170a4773` with `wc -l`, in `apps/desktop-renderer/src`. The total and the control row are the ADR-0097 targets. The other limits are a first split of the total *(Assumed)*. The plan can move lines between rows but cannot raise the total. It moved them once: Plan creation went from 2,600 to 2,900, and the workout card from 600 to 640. The other rows gave the 340 lines. The plan lists the files for each row, and a Chat file that fits no row still counts in the total.

| Part | Today | Limit |
| --- | ---: | ---: |
| Control (controller, helpers, turn state, history loading, store, adapter) | 4,966 | 1,400 |
| Plan creation | 3,711 | 2,900 |
| Conversation, text box, layout | 2,676 | 1,250 |
| Plan Change cards | 1,819 | 780 |
| Notices, AI-needed and free-model cards | 1,050 | 470 |
| Search and jump to a date | 856 | 0 |
| Coach cards | 822 | 560 |
| Attachments | 599 | 330 |
| Message formatting (Markdown) | 585 | 490 |
| Coach Question | 418 | 180 |
| `/` menu and `FirstSyncCard` | 237 | 0 |
| Side panel | 181 | 0 |
| Workout card (new) | 0 | 640 |
| **Total** | **17,920** | **9,000** |

- These limits are for the window. Moving code does not count as removing it.
- No Chat file may be over the repository limit of 800 lines (`tools/check-code-quality.ts`), and none may have an entry in `tools/code-quality-baseline.json`.

### Quality of the coach process

The new code in the coach process has no line limit. It must be high-quality code, and that is not permission to grow. The review of each part checks its code against these rules. A finding names the rule and the place in the code.

- **One copy.** No state and no logic exists twice. Each value has one owner, and others ask it.
- **Nothing unused.** No dead code, no branch that cannot run, and no option or code for a need that no requirement names.
- **One clear job.** One short sentence says what a module does. Its interface has only what another module uses.
- **Clear names.** A name says what the thing is, in the words of this spec.
- **Tested as the athlete sees it.** A test proves each rule through what the athlete sees or gets, not through private functions.

The general check of file sizes (`tools/check-code-quality.ts`) covers these files, as it does all others.

### Design and model checks before building

- One set of Claude Design boards for the whole new Chat, built from real app screenshots, around the approved ADR-0096 cards.
- One combined TLC model of Chat: sending, waiting messages, cards, questions, Plan creation, Delete history and restart. It extends ADR-0096's model and passes with no rule switched off.

## Out of Scope

- Search, jump to a date, the side panel, `@` mentions and the Context Chip.
- Coach Questions for AI providers that do not have them today.
- Merging the daily cards into one.
- A new look for Plan creation or Calendar, beyond what this spec names.
- Engine changes beyond C-001 to C-003, C-008, FR-008, ADR-0096, and the typed answer to a Coach Question (D-013).
- Telegram, the npm command-line apps and the phone apps.

## Assumptions

- One release replaces the old Chat. There is no step-by-step move and no setting to go back.
- The saved data formats stay readable. If one must change, the app keeps a copy of the old file until it checks the new one.
- The size limits are reachable because four parts go away, the control code no longer copies state, and cards share one style. The design and the plan can show that a row is wrong, but only the maintainer can raise the total.
- The ADR-0095 onboarding behavior (setup card, waiting messages, AI key and free-model rules) stays. Only where its notices show changes.
- Release 1 is built on an epic branch from the latest `origin/main`, so a half-built Chat never reaches `main`.
