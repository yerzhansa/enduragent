# @enduragent/coach-client

## 0.1.18

### Patch Changes

- Updated dependencies [9a40e82]
- Updated dependencies [a8279ef]
- Updated dependencies [d312b93]
  - @enduragent/coach-contract@0.7.1

## 0.1.17

### Patch Changes

- 6ffb71c: User-facing: Calendar now shows the workouts the coach sent to intervals.icu, even with no Plan, and you can ask the coach about one or remove it.
  User-facing: When a day already has a Plan ride, the workout card lets you add the new workout alongside it or replace it.

  Release 2 of spec 004 (desktop Chat simplification): custom workouts in Calendar and the same-day choice on the workout card, translated into all 17 languages.

- Updated dependencies [6ffb71c]
  - @enduragent/coach-contract@0.7.0

## 0.1.16

### Patch Changes

- d86d67a: User-facing: Chat is rebuilt. Send messages at any time, even while the coach replies; they wait in view and go in order.
  User-facing: Workouts, Plan changes and questions now appear as cards in the conversation, and nothing changes until you press a button.
  User-facing: Search, jump to a date and the / menu are gone from Chat.

  Release 1 of spec 004 (desktop Chat simplification). Removes the old Chat window, its queue and answer-box requests, the switch between the two Chats, the short-lived full form of `plan.list`, and the old Chat's texts from every catalog.

- Updated dependencies [d86d67a]
  - @enduragent/coach-contract@0.6.0

## 0.1.15

### Patch Changes

- Updated dependencies [855fb58]
- Updated dependencies [3f2963d]
- Updated dependencies [38f3380]
  - @enduragent/coach-contract@0.5.0

## 0.1.14

### Patch Changes

- Updated dependencies [df8e98b]
- Updated dependencies [aad7b39]
- Updated dependencies [984e2ee]
- Updated dependencies [937796e]
  - @enduragent/coach-contract@0.4.4

## 0.1.13

### Patch Changes

- 697d52b: User-facing: The coach now speaks first on the Coach page. After a ride syncs, a ride debrief shows its load, power and heart rate with a short note and a button to open the Activity review. On a day with a planned workout, a morning check shows your HRV, sleep, form and resting heart rate: Ride as planned answers it, and Make it easier puts a request in the message box for you to send. A change to one workout now shows as a short card with Approve and Not now, and each answered card shrinks to a one-line note.

  ADR-0093 slice 5a. The daemon posts `card` entries to the SQLite timeline (migration 049 records synced ride verdicts, at most three a day) and the new `answerCoachCard` call resolves them without a model turn. The renderer reads new entries after each sync, after each answer, on opening the Coach page and every 15 seconds while it is open.

- 11e4f88: User-facing: You can search your whole conversation with the coach. Press ⌘F (Ctrl+F on Windows) or the search button on the Coach page, type a few words, and move between matches with Enter or the arrows; each match is highlighted where it was said, however far back. The calendar button next to it jumps to any day you talked with your coach. The coach can now look up what you said earlier too.

  ADR-0093 slice 3. Migration 048 adds a contentless FTS5 index of the desktop timeline, filled in the same transaction as each entry and backfilled once; erased entries are never returned. New daemon calls `searchTimeline` and `listTimelineDays` reach the renderer through main and preload. The renderer can load a window around a match or a day and load newer pages below it. The engine gains a read-only `conversation_search` tool for the desktop chat; it answers "unavailable" in other chats.

- d0bda49: User-facing: The Coach page now holds your whole conversation in one timeline. Scroll up to reach your first message, with a divider for each day and each Training Week. Past chats is gone: your earlier conversations now sit in the same timeline. Settings › Conversation & time shows how many messages are kept on this computer and lets you delete history older than 90 days, older than a year, or all of it.

  ADR-0093 slice 2. The renderer reads `getTimelinePage` from the daemon's SQLite timeline and loads earlier pages as the athlete scrolls up. The new `getConversationHistory` call counts the saved messages for Settings. The archive calls, the Past chats page and its `archive` usage event are removed.

- Updated dependencies [5f34b2b]
- Updated dependencies [697d52b]
- Updated dependencies [11e4f88]
- Updated dependencies [d0bda49]
- Updated dependencies [b7f362c]
- Updated dependencies [196cd9e]
  - @enduragent/coach-contract@0.4.3

## 0.1.12

### Patch Changes

- Updated dependencies [7e25b6a]
  - @enduragent/coach-contract@0.4.2

## 0.1.11

### Patch Changes

- Updated dependencies [9d9f7b3]
- Updated dependencies [3fde261]
- Updated dependencies [be94a06]
- Updated dependencies [0b75ad8]
  - @enduragent/coach-contract@0.4.1

## 0.1.10

### Patch Changes

- 1ac51e9: The coach logs `store_lane_wait` with the RPC method and the wait in milliseconds when a call waits more than 5 s for the store lane, including a sync taking the lane back after an intervals.icu request. When a window connection closes while calls are still running, the coach logs `rpc_connection_closed_with_calls_running` with the close code, the number of running calls and, when one call's abort ended the connection, that call's method. The coach client now sends the aborted call's method as the close reason. Refs docs/issues/393.
- d38521f: The coach drops the code that only the old Plan and Training pages and the old Chat planning flows used. That covers the legacy planning operations and lifecycle, the cycling draft builder, the planning request intake, the race outcome code and most of the race course code, the Training page's activity analysis, and the kernel repositories nothing reads any more. The RPC methods `getPlanState`, `executePlanTransition`, `createPlanningRequest`, `createWorkoutPlanningRequest`, `getPlanningRequest`, `retryPlanningRequest`, `resumePlanningRequests`, `getActivityAnalysis` and `plan.history` are gone, with the `coach.planProgress` notification and the PL-T and PL-S ids. `listPlanningRequests` stays as Chat's Plan creation read. Every table and migration stays.
- Updated dependencies [60958eb]
- Updated dependencies [e9a83f0]
- Updated dependencies [d38521f]
- Updated dependencies [1a721ff]
- Updated dependencies [96031cc]
- Updated dependencies [5b012df]
- Updated dependencies [ab71bf1]
- Updated dependencies [f39b75b]
- Updated dependencies [73dff86]
- Updated dependencies [65f9ad9]
- Updated dependencies [ca31247]
- Updated dependencies [8f35038]
  - @enduragent/coach-contract@0.4.0

## 0.1.9

### Patch Changes

- 3436f66: User-facing: Your Plan now keeps this Training Week and next on intervals.icu, sending each new week 7 days before it starts. Changes you make to a Plan workout in intervals.icu are kept instead of being put back by the app.

  The desktop calendar mirror sends whole Training Weeks and keeps intervals.icu's own read-back of each workout as its baseline. It writes only after re-reading the event and finding it unchanged, and never sends a write that changes nothing. End and Replace remove the old Plan's own workouts from tomorrow on, and leave today's workout and the ones the athlete changed. A new `plan.calendar` call approves weeks and saves the "Approve each week" setting.

- Updated dependencies [71a5e7d]
- Updated dependencies [df8343a]
- Updated dependencies [0bcd503]
- Updated dependencies [95d3c9a]
- Updated dependencies [d984b4f]
- Updated dependencies [2efcf2b]
- Updated dependencies [7cba733]
- Updated dependencies [3436f66]
- Updated dependencies [75e77dd]
- Updated dependencies [5d9edbc]
- Updated dependencies [dbe61e3]
- Updated dependencies [8fb56b4]
- Updated dependencies [6b2d249]
- Updated dependencies [001b496]
- Updated dependencies [b1c59e1]
- Updated dependencies [2a0d62e]
- Updated dependencies [60bd772]
- Updated dependencies [1949824]
- Updated dependencies [5de1cb7]
- Updated dependencies [a94f8f2]
- Updated dependencies [38b4cbd]
- Updated dependencies [9f32ae9]
- Updated dependencies [9ef4f21]
  - @enduragent/coach-contract@0.3.0

## 0.1.8

### Patch Changes

- c404a91: User-facing: You can now chat with your coach while your first training-data sync is still running. Before, typing a message or opening Settings during a long first sync could leave the app on "Connection interrupted" until you quit and reopened it.

  A sync no longer holds the store lane while an intervals.icu request is in flight. The backfill, the capture and the curve refresh fetch through the store runtime, which frees the lane until the whole response has arrived and takes it back before the next store step; the wait for the legacy refresh frees it too. Preference reads, setup status, chat drafts and chat turns now run between the sync's store steps. File imports and intervals.icu sign-in changes still wait for the whole sync. A coach call that times out now fails alone instead of closing the shared connection and failing every other call on it; a caller's abort and a protocol fault still close it.

- Updated dependencies [0eb83f7]
  - @enduragent/coach-contract@0.2.0

## 0.1.7

### Patch Changes

- 2fd6f2e: User-facing: Setup and Settings no longer ask for your injury status, so you can start coaching as soon as your AI and training data are connected.

  The `injury-status` Setup row, its intake draft and persistence in the onboarding controller, the `saveIntake` RPC, the `intake` field of `getSetupStatus`, the kernel intake repository, and the `setup.intake.*` and intake error catalog keys are removed. Setup now has two required items. `PROTOCOL_VERSION` moves from 36 to 37. The `intake_flags` table and any row an earlier version saved stay in the store untouched; nothing reads or writes them anymore, and no migration runs.

- Updated dependencies [2fd6f2e]
  - @enduragent/coach-contract@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [29e7393]
  - @enduragent/coach-contract@0.1.6

## 0.1.5

### Patch Changes

- 07f1aa9: User-facing: A training data sync now stays connected if another part of the app reconnects at the same time.
- Updated dependencies [922c4ad]
  - @enduragent/coach-contract@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [a372f86]
  - @enduragent/coach-contract@0.1.4

## 0.1.3

### Patch Changes

- b30d963: User-facing: Long conversations recover from slow replies more reliably, and the app no longer pauses to tidy its log on every line it writes.
- Updated dependencies [5ecffcc]
  - @enduragent/coach-contract@0.1.3

## 0.1.2

### Patch Changes

- 39902fa: User-facing: A reviewed Draft can now become your active Plan. Activating closes any Plan that was running and keeps your answers with the new Plan.
- b2ddccb: User-facing: Plan creation in Chat can now build a Draft from your answers, with every week and Workout laid out under your confirmed limits. The Draft keeps the answers it was built from when you edit them.
- 2d0128c: Add the privileged Chat attachment-admission contract and durable queued-Message attachment identities.
- d6d960f: Chat can securely rebuild a selected Workout handoff and restore its current Plan status after relaunch.

  The daemon resolves local Workout details instead of trusting renderer-provided snapshots, and durable handoffs can be listed by their source conversation.

- 2d09c46: User-facing: Past chats can now be permanently deleted with clear confirmation while imported activities and Plan work stay intact. Chat also keeps its safety note visible when cards stack up, orders those cards consistently, and closes the compact Training context drawer reliably from the keyboard.
- 9ed12a5: User-facing: The Plan page can now read your unfinished Plan creation, your active Plan, and your closed Plans together.
- 9a9665f: Add a confirmation before discarding unfinished Plan Creation work in Chat.

  User-facing: Discard an unfinished Plan you started in chat without affecting your current Plan or your chat history.

- Updated dependencies [39902fa]
- Updated dependencies [09c5ca3]
- Updated dependencies [b2ddccb]
- Updated dependencies [2d0128c]
- Updated dependencies [b38ae00]
- Updated dependencies [d6d960f]
- Updated dependencies [2d09c46]
- Updated dependencies [9ed12a5]
- Updated dependencies [ae1cbb1]
- Updated dependencies [918600a]
- Updated dependencies [9a9665f]
- Updated dependencies [c507634]
- Updated dependencies [e649a25]
- Updated dependencies [f6cacbb]
- Updated dependencies [b02a1e8]
- Updated dependencies [b87174d]
- Updated dependencies [3ad0c39]
- Updated dependencies [a52086c]
- Updated dependencies [6546ba5]
- Updated dependencies [2567965]
- Updated dependencies [a415177]
  - @enduragent/coach-contract@0.1.2

## 0.1.1

### Patch Changes

- 61a8940: Added desktop PKCE sign-in, daemon-owned OAuth profile storage, and keyless runtime configuration for the ChatGPT subscription provider.
- 78971cb: Adds boundary-scoped archived conversation reads (list plus a cursor-namespaced page reader) through the durable transcript store, daemon RPC registry, main-process IPC, and the validated preload bridge. Current-conversation hydration is untouched; the archived surface has no composer, retry, or resume path. Protocol version moves to 11 because the wire method set grew.
- 1977c1b: Added provider-reported OpenRouter costs and aggregate authenticated spend methods for the desktop client.
- 2e437f8: Add the privileged Desktop Telegram control plane with serialized suspend, resume, and generation-drain authority; truthful mutation outcomes; and one home-bound encrypted token-and-bot profile without exposing token material to the renderer.
- 810b29e: Add bounded, cursor-stable transcript pagination for the canonical Desktop conversation across the durable store, daemon RPC, main-process IPC, and validated preload bridge.
- aebc383: User-facing: Desktop ride reviews can now save FIT or GPX files, and the visible training plan can be saved as a ZIP of ZWO, MRC, ERG, or FIT workouts.

  Keep export credentials, provider identifiers, file paths, and downloaded bytes in trusted processes; enforce bounded downloads and atomically publish private mode-0600 files selected through the native save dialog.

- Updated dependencies [4f99951]
- Updated dependencies [d22fb9a]
- Updated dependencies [fc9ed36]
- Updated dependencies [61a8940]
- Updated dependencies [78971cb]
- Updated dependencies [1977c1b]
- Updated dependencies [2e437f8]
- Updated dependencies [810b29e]
- Updated dependencies [e09a645]
- Updated dependencies [67174e9]
- Updated dependencies [aebc383]
  - @enduragent/coach-contract@0.1.1
