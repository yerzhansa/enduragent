# Architecture: new desktop Chat

**Spec**: [spec.md](spec.md). The spec wins over this file.
**Code read**: `511b6719d` on `main`. Paths are from the repository root.
**Plan**: [plan.md](plan.md). It has the parts, the order and the tests.
**Model**: [`verification/models/verify-desktop-chat`](../../verification/models/verify-desktop-chat/SKILL.md). The names in `code style` after "Model:" are its checks.

## The design in short

1. One new module in the coach process, `packages/coach/src/desktop-chat/`, owns the Chat. It reads the stores that exist today. It adds no second store.
2. The window opens one long request, `chat.watch`. It gets the whole state once, then numbered changes. A missed number makes it read the whole state again.
3. Everything that the athlete does in Chat is one request, `chat.act`. Its answer says only "accepted" or why not. The result comes through `chat.watch`.
4. One sender in the coach process starts every reply. A click on an option is a queue item too, so there is one path for replies, Stop, Retry, Discard and restart.
5. Nothing locks the text box. A card, a question or Plan creation never stops the sender.
6. The engine picks the tools and the prompt text for each chat.
7. A click on **Send to intervals.icu** names the version on the screen. The coach process saves "sending" before each write and looks before it writes again.

## 1. Who owns what

```mermaid
flowchart LR
  subgraph W[Chat window]
    T[Typed text and<br/>what is open]
    O[Outbox: sent,<br/>not yet confirmed]
    V[Last state from the feed]
  end
  subgraph P[Coach process]
    ACT[actions]
    S[sender]
    F[feed]
    ENG[Engine: one reply slot]
    Q[(Chat queue file)]
    TL[(Conversation and cards<br/>SQLite)]
    PL[(Plan, Plan Change,<br/>Plan creation)]
    WS[(Workout Change Set)]
  end
  T --> O
  O -- "chat.act send" --> ACT
  W -- "chat.act" --> ACT
  F -- "chat.watch: state, then changes" --> V
  ACT --> Q & PL & WS & TL
  Q --> S --> ENG
  ENG --> TL & PL & WS
  Q & TL & PL & WS -- "after each save" --> F
  ENG -- "reply text" --> F
  WS -- "only after Send" --> I[intervals.icu]
  PL -- "only after approval" --> I
  C[Daily cards, Calendar] --> TL & PL
```

| State | Owner, and where it is saved | Old code that it replaces (`apps/desktop-renderer/src`) |
| --- | --- | --- |
| Messages, replies, cards | `SqliteConversationStore` and `cards.ts` in `packages/coach/src/coach-timeline/` | `chat/hydration.ts`, the 15-second refresh in `chat/coach-card-actions.ts`, message copies in `state/chat-slice.ts` |
| Waiting messages, the running or stopped turn, why it waits | `ChatQueueStore`, `packages/core/src/agent/chat-queue-store.ts` | `drain()`, `canDrainState()`, `stalledDrainHeadId`, `noAiRefused` in `chat/controller.ts` |
| When to start a reply | New `desktop-chat/sender.ts` | `disposeSetupReadiness` and `resumeChatWhenCapLifts` in `boot.ts` |
| Reply text while it runs | Memory of the feed. The turn is saved at its end, as today | `run()` in `chat/controller.ts`, `turn-state.ts`, `state/chat-stream.ts` |
| Coach Question | Timeline records; the queue item that answers it | `decisionBlocksWork()`, `continueDecision()`, `resumeSavedChoice` |
| Plan Change, choice for today, Undo | Plan tables through `plan-change-operations.ts` | `publishPlanChange`, `routesTextToPlanChange()`, the answer-box check |
| Plan creation | `plan-creation-operations.ts` | `chat/plan-creation-flow.ts` |
| Workout card | `WorkoutChangeSets`, `packages/core/src/workout-change-sets/service.ts` | New |
| Today's date for cards | The feed, at local midnight | Date timers in `ui/chat` |
| Count of waiting cards | New `desktop-chat/waiting.ts`, computed, not saved | The pinned row in `ui/chat/ChatView.tsx` |
| Unsent text and files | `attachment-composer-operations.ts`, as today | `chat/failed-draft-save.ts` (kept, smaller) |
| Text being typed, open menus, scroll position, focus | Window | `ChatSurfaceState`, about 60 fields today |
| Messages that the coach process has not confirmed | Window, in `localStorage` | Today the send fails and the text stays in the box |

Setup and sign-in state stay where ADR-0095 put them, in the onboarding part of the window store. The new Chat reads them for the setup card and for the AI key notice. It does not copy them.

## 2. The contract

New file: `packages/coach-contract/src/desktop-chat.ts`. The types below are the Zod inferences.

### What the window reads

```ts
export interface ChatWatchParams {
  readonly chatId: "desktop";
}

/** Each watch counts for itself: every change has the number after the one before it. `epoch` is new at each coach process start. */
export type ChatWatchEvent =
  | { readonly kind: "state"; readonly epoch: string; readonly seq: number; readonly state: ChatState }
  | { readonly kind: "change"; readonly epoch: string; readonly seq: number; readonly change: ChatChange }
  /** Every 15 seconds. `seq` is the number of the last change, so it also shows a miss. */
  | { readonly kind: "tick"; readonly epoch: string; readonly seq: number }
  /** Nothing could be read yet. The feed tries again by itself, and a `state` ends this (B09b). */
  | { readonly kind: "failed" };

/** The request ends when the coach process closes, or when the same connection opens a new watch. */
export interface ChatWatchResult {
  readonly ended: "closing" | "replaced";
}

export interface ChatState {
  readonly today: string;                       // local civil date
  readonly items: readonly TimelinePageItem[];  // the newest page, as today: at most 50
  readonly reachedStart: boolean;
  readonly migration: "ready" | "moving" | "failed";
  readonly waiting: readonly WaitingItem[];
  readonly reply: RunningReply | null;
  readonly stopped: StoppedReply | null;
  readonly sending: SendingState;
  readonly question: OpenQuestion | null;
  readonly workout: WorkoutCardView | null;
  readonly plan: ChatPlan | null;               // Plan Changes, choice for today, Plan creation
  readonly planPlaces: readonly PlanPlace[];    // one for each Plan Change and choice for today in `plan`
  readonly composer: ChatAttachmentComposerReadModel | null;
  readonly waitingCards: readonly WaitingCard[]; // oldest first
  readonly unread: readonly ChatStatePart[];    // the parts that could not be read, see "A part that cannot be read"
}

export type ChatStatePart = "day" | "queue" | "workout" | "composer" | "plan" | "waiting-cards";

export type WaitingItem =
  | {
      readonly kind: "message";
      readonly submissionId: string;
      readonly text: string;
      readonly attachments: readonly ChatAttachmentReference[];
      readonly answersQuestionId: string | null;
    }
  | { readonly kind: "option"; readonly questionId: string };

/** A message that left `waiting` because its reply runs or stopped. It shows above that reply (B04, B05). */
export interface ReplyMessage {
  readonly messageId: string;
  readonly text: string;
  readonly attachments: readonly ChatAttachmentReference[];
}

export interface RunningReply {
  readonly turnId: string;
  readonly messages: readonly ReplyMessage[];
  readonly text: string;
  readonly activity: "thinking" | "reading-data" | "checking-plan" | "preparing-workout";
  readonly stopError: boolean;                  // "Couldn't stop the reply. Press Stop again."
}

export interface StoppedReply {
  readonly turnId: string;
  readonly messages: readonly ReplyMessage[];
  readonly reason: "stopped" | "app-closed" | AgentErrorKind;   // picks the notice text (B12)
}

/** Why waiting items do not go now. "ready" also covers "a reply runs". */
export type SendingState =
  | { readonly kind: "ready"; readonly capReachedUsd: number | null }  // not null: the limit only warns
  | { readonly kind: "no-ai" }
  | { readonly kind: "ai-refused"; readonly failure: HeldTurnFailureKind; readonly provider: LlmProvider }
  | { readonly kind: "spend-cap"; readonly capUsd: number; readonly opensAt: string };

export interface OpenQuestion {
  readonly questionId: string;
  readonly entrySeq: number;
  readonly answer: "open" | "option-waiting" | "message-waiting";
  readonly optionId: string | null;             // the option that was clicked, also after a restart (B41)
}

/** What the cards need from `plan.list`. The whole list can be many MB. */
export interface ChatPlan extends Pick<ListPlansResult, "calendarConnected" | "changesPaused" | "creation"> {
  readonly active: Omit<NonNullable<ListPlansResult["active"]>, "supportingEventCandidates"> | null;
  readonly pending: readonly PlanChangeModel[];  // whole, because the card shows every workout (B30, B31)
  readonly decided: readonly DecidedPlanChange[];
}

/** One line in the conversation. Its full list of workouts is read when the athlete opens it. */
export interface DecidedPlanChange
  extends Pick<PlanChangeModel, "changeId" | "title" | "intent" | "resultRevisionNumber" | "undo" | "receipt"> {
  readonly status: "applied" | "cancelled" | "superseded" | "stale";
  readonly changedWorkouts: number;
  /** The row of a change of one workout, and the rows of other races. No steps. */
  readonly shortDiff: readonly { readonly before: ShortWorkout | null; readonly after: ShortWorkout | null; readonly keptEdit: boolean }[];
  readonly eventSource: PlanChangeEventSource | null;
}

export type ShortWorkout = Pick<PlanChangeWorkout, "name" | "kind" | "date" | "minutes" | "supportingEventId">;

/** Where a Plan Change stands, see "The place of a card". null is the end, 0 is before the first entry. */
export interface PlanPlace {
  readonly changeId: string | null;             // null: the choice for today, which has no change yet
  readonly afterSeq: number | null;
}

export interface WaitingCard {
  readonly seq: number | null;                  // where Review goes, see "The place of a card"
  readonly card: "workout" | "plan-change" | "today-choice" | "question" | "plan-creation"
    | "morning-check" | "missed-workout" | "sync-problem";
}

export interface WorkoutCardView {
  readonly setId: string;
  readonly revision: number;
  readonly entrySeq: number | null;             // null: at the end, until its turn is stored
  readonly workouts: readonly WorkoutCardItem[];
  readonly state:
    | { readonly kind: "updating" }                                    // B21, the old Send is off
    | { readonly kind: "ready"; readonly note: "none" | "changed" | "not-connected" | "unreachable" } // 3, 3g, 3g'
    | { readonly kind: "ready"; readonly note: "day-changed";          // 3f names the workouts that are new on the day
          readonly newOnDay: readonly { readonly date: string; readonly name: string; readonly durationSeconds: number | null }[] }
    | { readonly kind: "sending"; readonly done: number }              // 3a
    | { readonly kind: "partial"; readonly done: number }              // 3d
    | { readonly kind: "unsure"; readonly cause: "answer-lost" | "app-closed"; // 3e, 3i
          readonly checking: "dismiss" | "check-again" | null }         // "dismiss": it looks once, and the buttons wait. "check-again": the app waits up to 60 seconds and looks again, and only Dismiss works
    | { readonly kind: "expired"; readonly cause: "past" | "day-passed" | "not-ours" | "deleted" | "account-changed" }; // 3h, 3k, 3l, 3m
}

export interface WorkoutCardItem {
  readonly id: string;
  readonly change: "create" | "change" | "delete";                     // B24
  readonly sport: "cycling" | "strength" | null;                       // the type that Send gives a new workout. null: Send leaves the type alone
  readonly before: WorkoutFacts | null;
  readonly after: WorkoutFacts | null;
  readonly mismatch: { readonly askedSeconds: number; readonly stepsSeconds: number } | null; // FR-011
  readonly delivery: WorkoutDelivery;                                  // 3d, 3l, 3m
}

/** refused: intervals.icu said no. unreachable: no network or no answer before the write. unknown: the answer of the write was lost. */
export type WorkoutDelivery = "not-tried" | "sent" | "refused" | "not-connected" | "unreachable" | "unknown";

/** With `sport`, everything that Send writes, except the tag and the ids that the app adds. */
export interface WorkoutFacts {
  readonly name: string;
  readonly date: string;
  readonly durationSeconds: number;
  readonly trainingLoad: number | null;
  readonly description: string | null;                                 // null: it says nothing that the steps do not say
  /** The lowest and the highest target of the whole workout, with both ends of a ramp. null: none, or two units. */
  readonly power: { readonly unit: PowerUnit; readonly low: number; readonly high: number } | null;
  readonly steps: readonly WorkoutStepView[];                          // a repeat holds its steps (FR-016)
}

export type PowerUnit = "watts" | "percent_ftp" | "zone";

export type WorkoutStepView =
  | {
      readonly kind: "step";
      readonly label: string | null;                                   // the name that the Coach gave, such as "Surge"
      readonly seconds: number;
      readonly intent: "warmup" | "work" | "recovery" | "cooldown" | "steady";
      readonly target:
        | { readonly kind: "steady"; readonly unit: PowerUnit; readonly low: number; readonly high: number }
        | { readonly kind: "ramp"; readonly unit: PowerUnit; readonly from: number; readonly to: number }
        | { readonly kind: "free" }
        | { readonly kind: "max" };
      readonly cadenceRpm: { readonly low: number; readonly high: number } | null;
    }
  | { readonly kind: "repeat"; readonly times: number; readonly steps: readonly WorkoutStepView[] };

/** A change carries the new value, never a difference. Reply text is the one exception. */
export type ChatChange =
  | { readonly kind: "items"; readonly upsert: readonly TimelinePageItem[] }
  | { readonly kind: "erased"; readonly state: ChatState }             // Delete history, and the end of the move of old conversations
  | { readonly kind: "queue"; readonly waiting: readonly WaitingItem[]; readonly stopped: StoppedReply | null;
      readonly sending: SendingState; readonly question: OpenQuestion | null }
  | { readonly kind: "reply"; readonly reply: RunningReply | null }
  | { readonly kind: "reply-text"; readonly turnId: string; readonly from: number; readonly text: string }
  | { readonly kind: "workout"; readonly workout: WorkoutCardView | null }
  /** Also sent when a place changes: a reply starts, stops, is stored or is discarded. */
  | { readonly kind: "plan"; readonly plan: ChatPlan | null; readonly planPlaces: readonly PlanPlace[] }
  | { readonly kind: "composer"; readonly composer: ChatAttachmentComposerReadModel | null }
  | { readonly kind: "waiting-cards"; readonly waitingCards: readonly WaitingCard[] }
  | { readonly kind: "day"; readonly today: string }
  | { readonly kind: "unread"; readonly unread: readonly ChatStatePart[] };
```

The window turns this into words and places. It never decides anything from it:

- The reason on a waiting message comes from `sending`, `reply`, `stopped` and the link to the coach process. `no-ai` and `ai-refused` show in the conversation. A running reply, a stopped reply, the daily limit and a lost connection show in the text box frame (B10).
- The notice is one pure function, `coach-chat/notice.ts`, of `sending`, `stopped`, the onboarding state and the link, in the order of FR-026.
- The waiting line shows `waitingCards.length`, and **Review** opens the first one. If it is not on a loaded page, the window loads the page around its `seq`. The coach process counts, because an old Plan Change can be outside the loaded pages. It counts a workout, a Plan Change, a choice for today, a question, Plan creation, a morning check, a missed workout and a sync problem that has a button, while they are undecided and their day has not passed (FR-025, B13). A card that only informs, links or offers **Dismiss** does not count, so an expired workout does not. Setup and free-model cards do not count. An **Undo** counts only while it waits for approval.

**The place of a card.** Two kinds of cards exist:

- The workout card gets entries in the conversation, like the daily cards. `packages/coach-contract/src/coach-card.ts` has five card types today and none for a workout. Part A adds the card type `workout` with the id `card:workout:<setId>`, and the results `workout-sent` and `workout-canceled`. A result holds the change (new, changed or deleted), name, date and duration of each workout and whether it was sent, because the set itself is gone when the next one starts. `card-records.ts`, `card-lines.ts` and `cards.ts` in `packages/coach/src/coach-timeline/` save them and write the line that the Coach reads.
- A Plan Change and a choice for today have no entry of their own, and they do not get one. Their cards come from `state.plan`. A change in `decided` with no place in `planPlaces` was taken out by Delete history: it gets no card, and is there only to work out the other races. A Plan Change needs no second copy that Delete history would have to keep in step.

A card that a reply made stands directly after that reply: message, reply, card (B20, B30). The time alone cannot do this. The card is made during the reply, and the turn gets its time only when the reply ends, so by time the card would stand above the message. So both cards keep the turn id:

| Card | Where the turn id is | How it gets its place |
| --- | --- | --- |
| Workout | In the record of the set, from the reply that made the set. A later change of the set does not move the card. | The entry is posted after the turn is stored, with the time of the turn's last entry. Pages are ordered by time and then by number, so the entry stands after the turn on every page and after a restart. |
| Plan Change | In the id of its preview command. `planning_command` already links that id to the change, so no migration is needed. | The coach process gives its place in `planPlaces`. The window does not work it out from the time. |
| Choice for today | None. No reply makes it, and it has no change id until the athlete picks a workout. | In `planPlaces` with `changeId: null`, after the last entry before its day started, as today. |

A turn's last entry is the last one in the conversation with its turn id: the turn, the stopped turn, the question that it asked, or the reply to an option. After Retry this is the new reply, so the card moves down with it.

The feed sends `plan` with `planPlaces` again when a reply starts, stops, is stored or is discarded. Otherwise the card would stay at the end and slide below later messages.

`afterSeq` of a Plan Change is the first of these that fits:

1. `null`, the end of the conversation, while its reply runs, also after Retry. Also `null` when the turn is stopped or waits to go again, and has no entry yet, for example after the app quit.
2. The number of the turn's last entry.
3. For a change that was made outside a reply, such as a button in Calendar or an **Undo**, and for a change whose turn was deleted: the last entry at or before the time in the change id. `0` when every entry is later.

What the athlete sees:

- **While the reply runs**, a new Plan Change stands below the text of the reply as soon as the check made it. A new workout card shows when the reply commits its set, also below the reply. Until then only `activity` says that the Coach prepares a workout. A card that is changed stays in its place and shows "Updating…".
- **After Stop**, a Plan Change that was already made stands after the stopped reply. A new workout was not committed, so it has no card. A changed workout card goes back to its old version, in its old place.
- **After the app quit between the commit and the turn**, the workout card stands at the end, below the stopped message, with `entrySeq: null`. Its entry is posted after Retry or Discard, so it cannot come above the reply. After a Discard that left no entry, it gets the time of the Discard.

`seq` in `waitingCards` is where **Review** goes: the entry of the workout card, or `afterSeq` of the Plan Change. For `0` it is the first entry. It is `null` for a card at the end, for Plan creation, which is always at the end, and for an empty conversation.

The sender tells the workout card module when a turn is stored or discarded, before it closes the claim. New cards are not saved while old conversations still move (`writeOnceMoved` in `wiring.ts`). The workout card is posted when the move ends, by the same rule.

Older messages use today's `getTimelinePage` with the `before` and `around` anchors (FR-036). They are not part of the feed.

### What the window sends

```ts
export interface ChatActParams {
  readonly chatId: "desktop";
  readonly actionId: string;     // new for each click, the same for each repeat
  readonly action: ChatAction;
}

export type ChatAction =
  | { readonly kind: "send"; readonly submissionId: string; readonly text: string;
      readonly attachmentIds: readonly string[]; readonly seenQuestionId: string | null }
  | { readonly kind: "remove"; readonly submissionId: string }
                                   // accepted: it is out of the queue or was never there, and a later send with this id queues nothing
                                   // gone: its reply already started
  | { readonly kind: "recheck-ai" }  // always accepted: clears the AI hold and wakes the sender. Sent at focus and at a first state, while `ai-refused`
  | { readonly kind: "stop"; readonly turnId: string }
  | { readonly kind: "retry"; readonly turnId: string }
  | { readonly kind: "discard"; readonly turnId: string }
  | { readonly kind: "answer-option"; readonly questionId: string; readonly optionId: string }
  | { readonly kind: "skip-question"; readonly questionId: string }
  | { readonly kind: "workout"; readonly setId: string; readonly revision: number;
      readonly press: "send" | "retry-remaining" | "check-again" | "cancel" | "dismiss" };

export type ChatActResult =
  | { readonly status: "accepted" }
  | { readonly status: "refused"; readonly reason: ChatRefusal };

export type ChatRefusal =
  | "gone"          // it already went, closed or was decided
  | "changed"       // a newer version is on the way: "This workout just changed, so it was not sent."
  | "no-ai"
  | "stop-failed"
  | "failed";       // nothing was saved, the same press can be tried again
```

Plan buttons keep the requests of today: `plan_change.preview` for typed intents, `plan_change.apply`, and `plan_creation.*`. Calendar uses them too, and they already carry the expected version. Their results also come through the feed. `answerCoachCard` and the attachment requests stay.

These go, because only the old Chat used them: `enqueueChatMessage`, `getChatQueue`, `removeQueuedChatMessage`, `resumeChatQueue`, `runQueuedCommand`, `retryQueuedTurn`, `discardQueuedTurn`, the four Coach decision requests for `desktop`, and the `text` and `check-action` kinds of `plan_change.preview`. The builder checks each one for another caller before removing it.

### How the window notices a missed change

```mermaid
stateDiagram-v2
  [*] --> Loading: Chat opens
  Loading --> Current: state
  Loading --> Failed: failed
  Failed --> Current: state
  Failed --> Loading: Try again
  Current --> Current: change, seq + 1
  Current --> Reading: seq does not follow,<br/>or another epoch, or 40 s silence
  Current --> Reading: connection closed
  Reading --> Current: state
```

- The window reads the state again by opening a new `chat.watch` on the same connection. There is no second way to read. The coach process ends the old watch first, with `{ended: "replaced"}`. After that no change from the old watch can arrive. The new watch starts with the full state and its own numbering. The window does not abort the old request, because the client ends the whole connection when a request is aborted, and a running sync would fail with it.
- A window that gets `replaced` for a watch that it already left does nothing. It does not open a third one. Each connection has its own watch, so two windows do not end each other's.
- The stores are asynchronous, so the state and its number cannot be read in one step. The feed notes the number, starts to hold changes for this window, reads every part of the state, sends the state with the noted number, and then sends the held changes. This is safe because a change carries the whole new value, and `reply-text` carries its start position.
- The feed and the sender read the active bundle directly. They do not read through `createReconfigurableRuntimeBundle` (`packages/coach/src/runtime-bundle.ts`): each read there waits while a save of the AI settings waits, and that save waits for the running reply. Only a save of the same settings waits. A change, for example another AI model, is refused with `busy-replying` while a reply runs. A window that opens in that time would stay on Loading until the reply ends.
- `composition.ts` builds a new conversation store for each bundle. The feed must listen to each new one.
- The server sends at most 1 MiB that the window has not read (`MAX_PAYLOAD_BYTES` in `packages/coach/src/daemon/rpc-server.ts`). If the window is too slow, the feed drops changes for it and sends a full state next. The state stays small: one page of at most 266,240 bytes, the waiting Plan Changes, and one line for each decided one. A Plan with 300 decided changes of about 130 KB each gives a state of 246 KB.
- **A part that cannot be read** never empties the Chat (C-005). The feed names it in `unread`, keeps its last value, or `null` or an empty list if there is none, and logs the error once until the part can be read again. Every other part still shows. With no `composer` the text box still works, and only adding files is off. The waiting cards come from `queue`, `workout` and `plan`. While one of these cannot be read, `waiting-cards` is in `unread` too, because a card can be missing. The window says so, and never shows an unread part as empty (part F). The feed reads the part again at each `rest`, so at the latest at the next tick. A part that would make the state larger than 1,000,000 bytes counts as a part that cannot be read, and the log gets its name and size, never its content.
- **Nothing can be read**: the messages themselves, or the state of the move of old conversations. A state that is over 1,000,000 bytes without the parts that can be left out is the same case. The window must not stay on Loading for ever. A watch that has sent no state yet sends `failed`, with no reason in it. The window then shows board B09b, and **Try again** opens a new `chat.watch`. A watch that already sent a state sends nothing: the window keeps what it shows until the next full state. When such a window opens a new watch and gets `failed`, it keeps its old state too. The feed tries again by itself after 1, 2, 4 and 8 seconds, and then once in 15 seconds. It waits the same times while a window does not read. When the connection has sent its waiting data, the window gets the full state at once.
- **See what changed** on a decided Plan Change needs its full list of workouts, which is not in the state. `plan.list` cannot give it safely: over 1 MiB its answer closes the connection, today already. So part E adds the request `plan_change.read`, which reads one Plan Change by its id, and makes `plan.list` lighter with the switch on.
- `B09` is the Loading state. Text can be typed and sent there: it goes to the outbox.
- A change is sent after the save, never before. The stores report their own saves: `insert` in the timeline store, `commit` in the queue store and `save` in the workout store. So cards from other writers show at once (FR-028).
- The feed also looks again at the queue, the workout, the Plan, the day and the waiting cards after each new entry, after each request of any window, when a reply starts or ends, and at each tick. It sends only what differs. So a Plan command, a new key or a new spend limit needs no signal of its own. A tick sends no change when nothing changed.
- The look at each tick is only a safety net, and a new card must show within 2 seconds (FR-028). So everything that creates or changes a card outside a request must save an entry or give a signal. Local midnight and a Plan creation that the Coach opens or changes give `rest`.

The signals (`ChatSignals` in `packages/coach/src/desktop-chat/ports.ts`), each given after the save:

| Signal | Meaning | Given by |
| --- | --- | --- |
| `items` with a `seq` | This entry is new. `rest` follows by itself. | The timeline store, at each insert |
| `reply` | The running reply changed. `rest` follows by itself when more than its text changed: at its start, at a new activity and at its end. | The sender (part B) |
| `composer` | The draft, its files or what the AI accepts changed | The server after a request for the draft, and the sender when a send empties the draft (part B) |
| `rest` | Look again at the day, the queue, the workout, the Plan and the waiting cards, and send only what differs | The server after each request, midnight, a Plan creation of the Coach, each save of the queue (B), each save of the workout set (D), each Plan Change check in a reply (E) |
| `everything` | The entries are not what they were. The window gets a full state as `erased`. | The end of the move of old conversations, and Delete history. It also comes at each start of the coach process, so a listener reads `ports.migration()` to know if the move is done. |
- `chat.watch` is a request with notifications, like `chat` today, because the client closes the connection on a notification that has no open request (`handleNotification` in `packages/coach-client/src/client.ts`). It does not run through the invocation coordinator. Shutdown ends it first. Otherwise the close in `rpc-server.ts` would wait for it for ever, because it waits for every open request.

Model: `WindowShowsTheTruth`, `EveryChangeIsTold`, `WindowCatchesUp`.

### The outbox

`FR-004` and board B10 want a message to wait while the connection is lost. The coach process cannot hold that message, so the window must. C-004 names this as its one exception:

- It holds `{submissionId, text, attachmentIds, seenQuestionId, removed}` in `localStorage`, in order.
- The window sends the first one, waits for "accepted", and removes it. After a lost answer it sends the same `submissionId` again.
- The queue store keeps the last 200 accepted `submissionId` values, also when the queue is empty. Today the id is forgotten when the message leaves the queue (`enqueue` looks only at `items`), so a late repeat would send the message twice. Delete history keeps the list, because it holds only ids.

**Remove wins.** The window cannot know if a message in the outbox was accepted, because the answer may be lost. So **Remove** on such a message hides it and sets `removed`, and the window keeps the entry. When there is a connection, it sends `remove` with the `submissionId`, also after a restart, until it gets an answer:

| What the coach process has | What it does | Answer |
| --- | --- | --- |
| The message waits | Takes it out of the queue | `accepted` |
| The message is part of a turn that the AI refused, and the turn waits to go again | Takes out only this message. The claim keeps the other messages and its turn id, and they still go by themselves. When the last message leaves, a workout card that has no entry yet gets it, and then the claim closes. | `accepted` |
| It never got the message | Puts the id in the list of accepted ids. A `send` that arrives later is answered `accepted` and puts nothing in the queue. | `accepted` |
| Its reply already started | Nothing | `gone`. The window shows the message again, with its reply. |

The last row is the same as for every **Remove** that comes too late (FR-003): with no connection, the coach process can start the reply before it hears of the Remove.

Model: `RepliedAtMostOnce`, `RemovedStaysRemoved`, `RemoveArrives`, `OneRemoveTakesOne`, `TurnKeepsItsCards`.

## 3. Sending

### The queue file

Version 4 of the file adds three things. Old files open as they do today. Before the first write of version 4, the app saves the version 3 file next to it as a copy. It removes the copy after it has read the new file back and compared the items (spec, Assumptions).

| Addition | Why |
| --- | --- |
| Claim status `waiting` next to `claimed` and `retry-required` | A refused turn keeps its turn id and goes again by itself |
| Item kind `option` with `questionId` and `optionId` | The click on an option uses the same path |
| `answersQuestionId` on a message, and `accepted` ids | Section 5 and the outbox |

The store writes version 4 only when a file holds one of these additions. Telegram, the command line and the old window never make one, so their files stay at version 3.

The store keeps `kind: "slash-command"` as it is, because the other chats and the old window still use it. Only the new sender treats such an item as an ordinary message (FR-008).

`releaseWithHold` in the store drops the claim when the AI refuses a turn, so the turn id is lost. `createChatQueueHolds` (`packages/engine/src/chat-queue-hold.ts`) calls it. For the new sender, `fail` there sets the claim to `waiting` and keeps the turn id. `beforeClaim` starts that claim again when its cause is gone. Other chats keep the old way.

### One message

```mermaid
stateDiagram-v2
  [*] --> Outbox: Send
  Outbox --> Waiting: saved by the coach process
  Outbox --> Removed: Remove
  Waiting --> Running: the sender starts a reply
  Waiting --> Removed: Remove
  Running --> Answered: the turn is stored
  Running --> Again: key, credit or model refused
  Again --> Running: by itself, when the AI changes or at a recheck
  Again --> Removed: Remove
  Running --> Stopped: Stop, any other failure, or the app quit
  Stopped --> Again: Retry
  Stopped --> Discarded: Discard
```

### The sender

`sender.ts` has one function, `wake()`. It can be called at any time and by anyone. It starts a reply when all of this is true:

1. no reply runs in `desktop`;
2. no turn is stopped;
3. there is a waiting item;
4. an AI is set, the hold of a refused try is gone, and the daily limit does not stop the Coach.

It is called after: a saved action, the end of a reply, the start of the coach process, a change of the AI or its access, the end of a sign-in, a change of the spend limit, and local midnight. It does not ask whether a window is open.

**When the AI works again.** A refusal sets a hold, and no message goes while it is there. Today it clears only when the provider, model, address or key changes (`accessFingerprint` in `packages/coach/src/runtime-credential-configured.ts`). Many fixes change none of these:

| Fix | Does the app see it? |
| --- | --- |
| Another provider, model or key | Yes, the fingerprint changes |
| Credit added, or a higher limit, on the provider's page | No |
| The provider turns the same key on again, or gives it access to the model | No |
| A ChatGPT or Claude plan that gets the model again, or a sign-in with the same account | No. The fingerprint has the profile name, not the account. |

A sign-in that ended is not in this list: it stops the reply, and the athlete presses **Retry** (B12). So `sender.ts` also has `recheck()`. It clears the hold and calls `wake()`. A refused try costs nothing. If the AI still refuses, the hold is back, with the same turn id. It is called:

1. by the window, with `recheck-ai`, when it gets the focus or its first state while `sending` is `ai-refused`. This is the fast way for "Add credits", and it replaces `recheckOnReturn` in `ui/chat/Notice.tsx`;
2. at the start of the coach process and at the end of a sign-in;
3. every 30 minutes, while an item waits for this hold. This one needs no window, so the message goes also when nobody comes back (edge case "Window closed").

These conditions cover everything that `canDrain` (`setupReady` in `state/onboarding-slice.ts`) checks today: an AI is the `no-ai` hold, and a broken key is the `ai-refused` hold. The language question needs no check, because the window has no text box before it is answered.

The order is: a turn that goes again, then an option, then the oldest waiting messages. Messages that wait together go as one turn, as today. Each reply runs through `invocations.invoke({ key: "desktop" })`, so an update or shutdown waits for it, as today.

| Event | What happens | Rule |
| --- | --- | --- |
| Restart | A claim whose turn is stored is closed. Any other claim becomes stopped. Waiting items stay. | `close-stored-turns`, `quit-means-stopped` |
| Stop | Aborts the turn, its Plan Change check and its workout preparation. If it fails, `stopError` shows and the next press tries again. Too late: the reply is complete. | `stop-ends-the-check` |
| Retry | The claim goes to `waiting` with the same turn id. If the AI or the limit blocks it, it waits and goes by itself. | FR-004, FR-006 |
| Discard | The items of the claim go. The written part stays in the conversation. | FR-006 |
| No AI | Items wait. Retry is off. Remove, Discard and Skip work. | `cards-never-block` |
| Key, credit or model refused before any answer | The claim goes to `waiting`, keeps its turn id, and the hold names the cause. It also does this after Retry, which is new: today a refused Retry needs another Retry. | `check-the-ai-again` |
| Daily limit, mode "stop" | Checked before the claim. Items wait, and the sender wakes at `opensAt`. | `read-the-limit-again` |
| Rate limit, lost network, sign-in ended | Stopped, with Retry and Discard (B12). Nothing else starts a reply until then. | `stopped-holds-the-queue`, `stopped-waits-for-retry` |

Model: `OneReplyAtATime`, `RepliedAtMostOnce`, `InOrder`, `WaitingGoes`, `NothingIsLost`, `QuitNeverRestarts`, `StoppedHoldsTheQueue`, `OnlyRetryRestarts`, `EveryReplyEnds`.

### Who else writes to this conversation

- **Telegram does not.** The bot uses the same engine (`desktop-telegram-runtime.ts`), but its chats are `telegram:<id>` with their own files (`coach-timeline/conversation-router.ts`). The RPC server refuses requests for `telegram:` chats. It shares the AI, the spend limit, the Plan and the memory. A Telegram message can use up the daily limit or change the Plan; both reach Chat through the feed.
- **The npm command line does not.** `cycling-coach` and its copy `enduragent` start their own engine in `packages/core/src/run-binary.ts`, with the chat `cli`. They do not contain `packages/coach`.
- **The terminal program of this repository does not.** `packages/coach/src/enduragent.ts` has the chats `cli:<name>` in this coach process. It is not published, and the desktop app cannot start it.
- **These do:** the daily cards (`packages/coach/src/proactive-cards/`), the answer to a card, Delete history, and the one-time import of old files. They write timeline entries. They never touch the queue, so they cannot start or stop a reply.

## 4. Workouts

### Tools for each chat

Today the `CoachAgent` constructor (`packages/engine/src/agent/coach-agent.ts`) drops the direct write tools for all chats when `ports.workoutPreparation` is set. The desktop bot shares that engine, so it would lose its tools. The new rule:

```ts
export type WorkoutToolMode = "review-card" | "direct-with-confirmation" | "none";

export interface WorkoutToolPolicyPort {
  modeFor(chatId: string): WorkoutToolMode;
}
```

- `coach-tool-assembly.ts` builds one set for each mode with `assembleCoachToolSets`. `toolsForChat(sets, chatId)` in `coach-tool-sets.ts` picks the set together with its rules text, once for each reply.
- If the host gives no port for the review card, `review-card` works as `none`. A chat may get `direct-with-confirmation` only if the host asks before every write in that chat. `requiresConfirmation` is false for `desktop` and `cli`, so today that means `telegram:` chats. For another chat the engine throws when the reply starts, before any AI call.
- A `review-card` reply streams, as Chat does today, and an ordinary reply is one AI call. The engine checks a reply after it was written, and only in these cases: the workout tool was refused or failed, the Coach read the waiting set and prepared nothing, or the reply names a card, a calendar or intervals.icu. A reply that sent a Plan change is not checked for a workout claim. The word list is fixed and can miss a word form. It only decides if there is a check, not the result. A check gets at most 20 seconds, and the call that makes the card ends 10 seconds before the time limit of the reply, so the reply is saved if a call fails. If the check fails, gives no answer in time or is unclear, the reply stays as it is, unless the workout tool was refused or failed in that reply. A correction is added below the text that the athlete already saw, in the language of the reply. A false claim that names none of these and used no workout tool is not found. It cannot send anything, because only a click on the card does. The terminal and the npm bot still hold the text and check every reply.
- If the athlete names no day, the Coach uses today and says the date (US 2.1).
- `desktop` is always `review-card`, with or without a key. The desktop bot keeps its tools and `ConfirmationGate`. The npm package passes no policy and behaves as today. No shipped app has a `cli` chat in this coach process, so these chats get `none`. The terminal program of this repository then has no workout tools when the new Chat is on.
- The same mode picks the prompt text (`mutationGuidance` and `staticRuleBlocks` in `system-prompt.ts`) and the value for `templateHashForChat`. The three must not be chosen separately.
- `composition.ts` sets no `workoutPreparation` today, and `requiresConfirmation` returns false for `desktop`. So the Coach's direct tools in Chat write at once today. The new mode takes them away. The desktop bot keeps its confirmation. A test fails if the `desktop` set has any tool from the `replacesTools` list (C-008).

Model: `card-only-writes`.

### The set in Chat

The service and its record stay. `desktop` gets its own folder, `workout-change-sets/desktop/`, and these changes to the service:

| Change | Why |
| --- | --- |
| The account is in the record. `prepare` saves it when intervals.icu answers. If it does not, the record has no account, and the first Send saves the one that is connected when the athlete presses it, before the first write, also if another one was connected before. Today the store path has the account id, and opening it needs intervals.icu. | FR-010, US 2.9: prepare with no key and no network. A card that was made for one account and never sent must not go to another one (edge case). |
| The record stays when the account changes. The card shows as `expired`, not hidden. | Board 3h |
| The account is checked before each write, not only at Send. See "Saving and not writing twice". | Edge case: the account changes between two writes |
| `resolve` takes `{setId, revision, press}`. The click names the version, so Chat needs no button token. Telegram and the terminal keep theirs. | FR-012 |
| New presses `check-again` and `dismiss` for an uncertain set. Today it takes only cancel, and the app looks in intervals.icu only at a start. | Boards 3e, 3i |
| `postedAt`, the turn id of the reply that made the set, and the entry id `card:workout:<setId>` in the timeline | Delete history, FR-028, the place of the card |
| `requestedDurationSeconds`, the time that the athlete asked for, in the record | FR-011. Today `workout-change-set-tool.ts` adds up the steps and nothing keeps the request. The Coach fills a new tool field, only in the `review-card` mode. The field is on a new cycling workout and on a change of a sent workout that has new steps. A strength workout needs none: its `durationMinutes` is already the time that the athlete asked for, and it has no steps to add up. The same is true for a change with no new steps. The tool of the terminal and the npm bot does not change. |
| A preparation is named by the turn id and the attempt, and the record keeps the turn id of its last commit | Retry keeps the turn id. Today a stopped turn id is refused for ever, so Retry could never make a card. See "Retry of a workout request". |
| An event with the external id of a new workout means "sent" | Today the event must also have the same duration, load and steps, but intervals.icu may fill these in. See "Saving and not writing twice". |
| The time when a write with no answer ended, also after its card is closed | A late write can still arrive, so a look that finds nothing is trusted only after 60 seconds, and the next Send on that day waits too. See "Saving and not writing twice". |
| `service.ts` has 746 lines. Its send and recovery code moves to a new file first. | The limit of 800 lines |

Changing or deleting a sent workout needs the workout as it is now, so the Coach can prepare it only while intervals.icu answers. Creating one needs nothing.

The service lives beside the config bundle, not in it. A config change builds a new bundle (`runtime-bundle.ts`), and a running write must not depend on it. It takes the live client once for each write: it reads the account of that client and then writes with the same client.

```mermaid
stateDiagram-v2
  [*] --> Staged: the Coach prepares
  Staged --> [*]: Stop, failure or quit, a new card
  Staged --> Ready: the reply commits it
  Ready --> Staged: the Coach changes it
  Staged --> Ready: Stop, failure or quit, the old version is back
  Ready --> Sending: Send, with the version on the screen
  Sending --> Ready: the day changed, no key, or no network
  Sending --> Sent: every write confirmed
  Sending --> Partial: a write was refused, or the account changed
  Sending --> Unsure: an answer was lost, or the app quit
  Partial --> Sending: Retry remaining
  Unsure --> Sending: Check and try again, look first
  Unsure --> Sent: it was there
  Unsure --> Partial: the look at a start, when a workout is left to send
  Ready --> Expired: day passed or account changed
  Partial --> Expired
  Unsure --> Expired
  Ready --> Canceled: Cancel
  Partial --> Canceled: Dismiss
  Unsure --> Canceled: Dismiss, look once first
  Expired --> Canceled: Dismiss, or a new request (point 8)
```

**Saving and not writing twice.**

1. The turn commits the set, then the turn is stored, then the card entry is posted, then the queue claim closes. A quit between any two leaves a state that the start repairs. A set with no entry gets one, unless its turn is stopped or waits to go again: then it gets one after Retry, or when the athlete leaves the turn with Discard, **Remove** or **Skip**. A decided set with no line gets one. The athlete can press **Send** or **Cancel** before the entry exists. Then the result is posted together with the entry, directly after it, and its time is never earlier than the time of the entry. If the set is still being sent, the result comes when the send ends, as always.
2. Send checks the version, the account and the day. Then it saves `executing` with the workout that comes next, and only then writes. This is how `execute()` works today. New: before each write it takes the live client, reads its account and compares it with the record. If it is another account, it writes nothing more and saves the set as `retry-ready`. What was sent stays marked as sent, and the rest shows as `expired`, because the account is different. If the athlete connects the first account again, **Retry remaining** is back. The look for a lost answer, at a start and after **Check and try again**, does the same check first: another account would say "not there", and the app would write a second time.
3. A write has a recovery id. For a lost answer the app looks for it first. A new workout counts as sent when an event on its day has its external id, whatever the other fields say. `recoverRecords()` compares the whole event today, so it misses a workout whose steps, load or duration intervals.icu filled in. The `desktop` set has its own opener, `openDesktopWorkoutSet` in `desktop.ts`, and only it uses the new rule and the wait. It shares the preparation and the calendar code with `openWorkoutChangeSets`. The terminal and the npm bot keep their way (C-008). They have the same gap, but they never write again by themselves. For a change, the app compares every field that it sent: name, date, description, duration, training load and structure. It means the fields of the write itself, so also the duration and the description that the tool made from the steps. It does not compare a field that it did not send. The change counts as sent only when every sent field is the same. If one is different or missing, also when intervals.icu may have filled it in, the workout stays unsure. **Check and try again** looks at the event again, and one of three things is true. Every sent field is the same: it was sent. The event is still the version that the athlete reviewed: the change did not arrive, so the app writes it again. Anything else: the app writes nothing, because somebody may have changed the event, and the card stays unsure with **Dismiss**. For a delete, "not found" means done. intervals.icu does not stop a second copy ([plan.md](plan.md#1-can-intervalsicu-stop-a-duplicate)), so the app gives a late write time to arrive:
   - The record keeps the time when the write with no answer ended. After a quit during a write, it is the time of the next start. If the clock of the computer went back, the time starts again.
   - A look that finds the workout means "sent", at any time. A look that finds nothing means "not sent" only if it started 60 seconds or more after that time. Before, it means "unknown". `lookForLost` in `desktop.ts` holds this rule for every look: at a start, after **Dismiss** and after **Check and try again**. A new request or a tool of the Coach causes no look.
   - **Check and try again** looks at once. If it is too early, the card shows `checking: "check-again"`, and the app looks again when the time is over. Only then does it send the workout again, with the checks of every send. The wait holds no invocation key, so **Dismiss**, Delete history and a quit do not wait for it. **Dismiss**, another account or a passed day ends it. If the coach process takes no new work at that moment, the look tries again each second until it does. After a restart nothing goes by itself: the athlete presses again, and the time that passed counts.
   - A card that closes while a write has no answer, by **Dismiss** or by Delete history, keeps that write in the record: its days, its account and, for a new workout, its external id. It stays until its days have passed. A later **Send** of any card with a workout on one of those days, on the same account, waits the rest of the 60 seconds in the same way, with `checking: "check-again"`. Then it reads those days. A new workout with the kept external id, or a changed workout, is shown to the athlete on the card, and nothing is written until the athlete presses **Send** again. Without this, the same request after **Dismiss** could write the workout a second time while the first write was still on its way.
   - If two events have the same external id, the workout counts as sent. The app deletes nothing. The result in the conversation has `isTwice`, and the Coach is told to tell the athlete.
4. At a start, `executing` becomes uncertain. It never writes by itself. Today `recoverRecords()` also looks in intervals.icu at once; Chat does that in the background when there is a connection, and after a press.
5. A second click finds another state or another version and gets `gone` or `changed`.
6. Send runs outside the reply slot, under its own invocation key. Stop does not touch it, and shutdown waits for the write that is on its way.
7. `expired` is not saved. The card view computes it from the day and the account each time, so a revision that is rolled back after midnight is also expired. Send checks the same thing again. The feed sends the card again at midnight and after an account change. A set that is being sent finishes.
8. Closing a card never hides what was sent. **Dismiss** on an unsure card looks once in the calendar before it closes. A workout that is there is saved as sent. One that is not there is saved as unknown in the first 60 seconds after the lost answer, because the write can still arrive, and as not sent after that (point 3). One that the app cannot look up, with no answer or with another account connected, is also saved as unknown, never as "not sent". A write that is unknown is kept for the next **Send** on its day (point 3). If anything on a card was sent or is unknown, a new request or a change of the card does nothing: the athlete must press **Dismiss** first, also when the day passed. On a card that is ready again after **Retry remaining**, that button is **Cancel**. If nothing was, a new request closes an expired card and then makes the new one, when a day passed or the account changed. If the reply is then stopped, the old card stays closed. A card with a workout that was deleted, or that is not the Coach's any more, also waits for **Dismiss**.
9. The card shows everything that Send writes. It reads the steps that the Coach made, with their names, and not the text that is made from them. For a workout that is already in intervals.icu it reads the saved steps, and then the text. When the text says more than the steps, such as a note or a heart rate, the card also gets the text. A ramp with no name that starts a workout gets the intent `warmup`, so the card calls it "Warm-up". The card cannot show a platform workout document, so Chat's tool takes new steps only as authored steps.

**Retry of a workout request.** Today `rollback()` in `service.ts` puts the turn id in `settledTurns` after Stop, a failure or a quit, and `prepare` then refuses that turn id for ever. Retry keeps the turn id, so for `desktop` the service looks at two things, in this order:

1. Did this turn already commit a set, for example just before the app quit? Then `prepare` writes nothing and answers `prepared` with `alreadyMade: true`, so the Coach does not describe a new card. This also holds when the athlete already sent or canceled the set. There is no second card (EC-06).
2. Is this attempt settled? `WorkoutPreparationTurns` in `packages/engine/src/agent/workout-preparation.ts` gives each run of a turn a new attempt id, and sends it with `prepare` and `settleTurn`. `settledTurns` holds the turn id with the attempt id. A late call of the stopped attempt is refused, and the new attempt can prepare. A late settle of the old attempt does not touch the new one.

The terminal and the npm bot keep the turn id alone, as today (C-008).

Only one set waits. The service refuses a second `complete` while one is pending. A different workout needs `replace`, and the tool text says that the athlete must agree first.

Model: `NoUnreviewedWrite`, `NoDuplicateWrite`, `SentIsTrue`, `NotSentIsTrue`, `OneWorkoutCard`, `CardWaitsForTheAthlete`, `NoHalfCard`, `StoredReplyHasItsCard`, `CardComesAfterItsReply`, `NoHiddenWorkout`, `ExpiredIsNeverSent`, `OnlyTheRightAccount`, `NoDeadEndCard`, `EverySendEnds`.

**Events.** The set store of `desktop` gets its own `onDecision`, which records `workout_review_*` and not `change_set_decided` (FR-046).

## 5. Plan Change check, and questions

### The check inside a reply

Today the `request_plan_change` tool only raises an event, and the window starts the check after the reply. New port:

```ts
export interface PlanChangeInReplyPort {
  check(input: {
    readonly turnId: string;
    readonly text: string;              // the newest message, empty for a clicked option
    readonly messages: number;          // how many of the athlete's last messages are the request, 1 to 3
    readonly signal: AbortSignal;       // the reply's own
    readonly budget: TurnBudget;        // the reply's own
  }): Promise<PlanChangeCheckResult>;
}

export type PlanChangeCheckResult =
  | {
      readonly status: "card";
      readonly changeId: string;
      readonly title: string;
      readonly summary: string;
    }
  | { readonly status: "unclear"; readonly question: string }
  | { readonly status: "not-possible"; readonly reason: string }
  | { readonly status: "one-at-a-time"; readonly waitingTitle: string }
  | { readonly status: "paused" | "no-plan" | "no-text" | "too-long" | "failed" };
```

- It looks for a waiting Plan Change first and returns `one-at-a-time`. `previewIntent` in `plan-change-preview.ts` would replace the waiting one. A typed check that still runs counts as waiting too. Only the old Chat starts typed checks, and Calendar sends a ready change. It looks again in the transaction that saves the card.
- **The checked text is always the athlete's.** The AI does not write the request. It only gives `messages`: how many of the athlete's last messages belong to the request, from 1 to 3, with 1 as the default. The coach process takes these messages from the saved conversation, word for word, and the Plan Change saves them as the athlete's request. A clicked option counts as a message, with its label as the text. So a request in several messages works after a restart, after a question with no check, and after a click, and a new request after a question is checked alone.
- **What counts as a message**: what the AI sees as one. A retried message counts once. A message whose reply was stopped before its first word is not in the AI's conversation, so it does not count. Messages that went as one turn count as one. Nothing from before Delete history or a new conversation counts. A file gives no text, and a message with only a file counts with no text. The messages together can have 2,000 characters, or the result is `too-long`. With no typed text at all it is `no-text`.
- With more than one message, the checker also gets the last 1,000 characters of what the Coach said after each earlier one, marked as the Coach's words. It may use them only to understand a short answer. They are never saved or shown as the athlete's words.
- A reply makes at most one card. When the Coach calls the tool again after `card`, it gets `one-at-a-time`. After another result it can check again with another number of messages. When the AI fails and the same reply tries again, it gets the same `card`.
- The check ends with its reply: after Stop, and also when the reply fails or reaches its time limit. `chat()` aborts its signal in every case, so no card comes later.
- Only the mode `review-card` gets this tool. Telegram and the other chats keep the tool and the text of today (C-008).
- It calls the translator and `previewIntent` directly. It does not use `runCheck`, which saves a pending check for the old answer box.
- The translator (`packages/engine/src/intent-translation.ts`) takes the reply's signal and budget. Its own limit of 30 seconds stays as an upper limit. Each of its calls goes through `chargeGenerateCall` and the spend ledger (FR-017, D-018).
- **It must use the translator of the bundle that runs the reply.** `reconfigurable.intentTranslator` waits while a save of the AI settings waits, and that save waits for the reply. Called inside a reply, the two would wait for each other. Only a save of the same settings waits. A change, for example another AI model, is refused during a reply, so a check always ends with the AI that started the reply.
- The command id comes from the turn id. Retry keeps the turn id, so it finds the card that exists, also after the athlete decided it. The place of the card comes from the same id (section 2).
- The result goes back to the Coach as tool output. The Coach answers unclear and impossible requests in words.

A Plan Change that is paused by old training data stays on its card. The feed sends `changesPaused` with the Plan, so **Apply** is on again after a sync. If the sync changed the Plan, the card closes as "your Plan changed first" (B31).

Model: `CheckLivesInsideTheReply`, `OneCardPerTurn`, `PlanChangeWaitsForTheAthlete`, `OnlyAPressApplies`.

### Coach Question

```mermaid
stateDiagram-v2
  [*] --> Open: the Coach asks
  Open --> OptionWaits: click on an option
  OptionWaits --> ByOption: its reply starts
  OptionWaits --> Skipped: Skip
  Open --> MessageWaits: a message that saw the question
  MessageWaits --> Open: Remove
  MessageWaits --> ByMessage: its reply starts
  Open --> Skipped: Skip
  Open --> [*]: Delete history
```

- An open question does not block the sender. The check for an open decision in `chat()` (`coach-agent.ts`) goes for `desktop`.
- **A typed answer.** `send` carries `seenQuestionId`, the question that was on the screen. If it is still open and nothing answers it yet, the item gets `answersQuestionId`. When the item is claimed, a `decision-answered` record with the new answer kind `message` and the message id is saved before the AI call. It starts no continuation. The message itself is the next turn, so there is one reply. It has no length limit of its own and keeps its files.
- A message that was sent before the question showed has no `seenQuestionId` or an older one. It goes as a normal message and the question stays open.
- **An option.** The click adds an `option` item. Its turn is today's continuation (`continueCoachDecision`), started by the sender. No AI: the options are off.
- One question at a time. The question tool refuses while a question is open or its option waits. The reply to an option can ask the next question.
- The first answer counts. An option click after a typed answer, and the reverse, gets `gone` or becomes a normal message.
- The model sees the question and then the athlete's message. The question tool call gets a short result, "answered in the next message", so the history stays valid for the provider.

Model: `OnlyTheAnswerCloses`, `AnswerHadSeenTheQuestion`, `OneAnswer`.

## 6. Delete history and old data

### Delete history

`deleteConversationHistory` answers `busy` today. New answer:

```ts
| { readonly schemaVersion: 2; readonly status: "refused";
    readonly reason: "reply-running" | "message-waiting" | "reply-stopped" | "option-waiting"
      | "workout-sending" }
```

- The checks and the erase run while the sender is held, so no reply can start between them. `ConversationHistoryRpcResult` gets the same `refusal`, so the Settings row can name it (B71).
- There are five reasons, because the athlete clears each one in a different way (B71): wait for the reply, **Remove** the message, **Retry** or **Discard** the stopped reply, **Skip** the option, or wait for the workout.
- A workout set closes if its entry is in the range. This covers ready, partial, uncertain and expired sets. Today `discard()` skips an uncertain set.
- The set closes before its entry is erased. The erase already continues after a crash (`coach-timeline/delete-history.ts`), and closing twice does nothing.
- An open question goes with its message. A waiting Plan Change, the Plan and the unsent text stay.
- The window gets one `erased` change with the new state.

ADR-0096 said that Delete history also clears a waiting Plan Change. FR-037 keeps it, and the spec wins.

Model: `NothingErasedUnanswered`, `DeleteIsNeverStuck`, `NoHiddenWorkout`, `PlanChangeWaitsForTheAthlete`.

### Data from the old version

`desktop-chat/start.ts` runs before the feed opens. Each step can run again without harm.

| Old data | What happens |
| --- | --- |
| Messages, cards, Plans, settings, unsent text, files | Read by the same stores, no change |
| Waiting messages | Stay waiting and go by themselves |
| Waiting `/` items | Become ordinary messages |
| A claim that was running | Becomes stopped |
| An option that was saved without its reply | Becomes a stopped `option` item, with Retry and Discard. Today it starts again by itself. |
| A Plan Change check in the answer box | `pending_check_json` is cleared, in every state: busy, error or ready |
| A Plan Change that waits for approval | Stays |
| An open question | Stays open |

Model: the start state has all of these. `OldCheckIsGone`.

## 7. Files and limits

Limits are the most lines that a file may have. The largest window file is 420.

### Window, `apps/desktop-renderer/src`

The old and the new Chat live side by side on the epic branch, so the new files need other paths. `ui/chat/ChatView.tsx`, `ui/chat/Composer.tsx`, `chat/markdown.ts`, `state/chat-slice.ts` and all of `ui/chat/plan-creation/` exist today. The new code goes in `coach-chat/` and `ui/coach-chat/`, and it keeps these names after the old code is gone.

| Row | Files with their limits | Sum | Spec |
| --- | --- | ---: | ---: |
| Control | `coach-chat/feed.ts` 230, `coach-chat/state.ts` 220, `coach-chat/actions.ts` 250, `coach-chat/outbox.ts` 120, `coach-chat/draft.ts` 150, `coach-chat/older.ts` 110, `coach-chat/notice.ts` 140, `state/coach-chat-slice.ts` 180 | 1,400 | 1,400 |
| Plan creation | `ui/coach-chat/plan-creation/`: `chip-popovers.tsx` 420, `WeekStep.tsx` 420, `GoalStep.tsx` 230, `LimitsStep.tsx` 200, `DraftCard.tsx` 230, `DraftWeeks.tsx` 200, `DraftChips.tsx` 140, `FlowCard.tsx` 140, `confirm.tsx` 150, `parts.tsx` 110, `draft-text.ts` 190, `text.ts` 130, `week-form.ts` 120, `limit-text.ts` 60; `coach-chat/plan-creation.ts` 160 | 2,900 | 2,900 |
| Conversation, text box, layout | `ui/coach-chat/`: `ChatView.tsx` 220, `Conversation.tsx` 230, `Composer.tsx` 260, `WaitingMessages.tsx` 90, `Messages.tsx` 130, `WaitingLine.tsx` 50, `StarterPrompts.tsx` 50, `copy.ts` 120; `coach-chat/rows.ts` 100 | 1,250 | 1,250 |
| Plan Change cards | `ui/coach-chat/plan-change/`: `PlanChangeCard.tsx` 260, `OneWorkoutCard.tsx` 110, `TodayChoice.tsx` 100, `PlanReference.tsx` 140, `decided.tsx` 70, `text.ts` 100 | 780 | 780 |
| Notices, AI-needed, free model | `ui/coach-chat/NoticePlace.tsx` 170, `ui/coach-chat/SetupCard.tsx` 300 | 470 | 470 |
| Coach cards | `ui/coach-chat/cards/`: `CardShell.tsx` 110, `CoachCards.tsx` 190, `PlanCards.tsx` 190, `text.ts` 70 | 560 | 560 |
| Attachments | `ui/coach-chat/Attachments.tsx` 330 | 330 | 330 |
| Markdown | `coach-chat/markdown.ts` 490 | 490 | 490 |
| Coach Question | `ui/coach-chat/QuestionCard.tsx` 180 | 180 | 180 |
| Workout card | `ui/coach-chat/workout/`: `WorkoutCard.tsx` 260, `PowerChart.tsx` 140, `steps.tsx` 110, `text.ts` 70 | 580 | 640 |
| **Total** | | **8,940** | **9,000** |

**Plan creation took lines from the other rows.** The first split gave it 2,600, which is out of reach without changing the approved ADR-0094 design. The old row has 3,711 lines. Of these, 614 are the flow, and most of it goes, because the state comes through the feed. Another 160 go with the header and one of the two Discard buttons. The other 2,900 lines draw the three steps and the Draft, and D-005 keeps them. The spec's table now has these rows. The total holds, with 60 lines to spare. They are in the workout card row, because Release 2 adds the same-day choice and the Calendar link there. So Release 1 has no spare lines at all.

Two more notes:

- The "today" numbers of the spec leave out 390 lines: `state/chat-stream.ts`, `state/coach-card-slice.ts`, `state/conversation-history-slice.ts` and `plan/chat-card.ts`. What replaces the first, second and fourth counts in the table above. `conversation-history-slice.ts` belongs to Settings and stays there.
- Notices fit only because `AiNeededCard.tsx` (507 lines) loses its waiting messages, focus rescue and draft restore to shared parts.
- Today Calendar, Activity review, the Plan store and the setup card import from the old Chat files (`planChangePendingCheck`, `planChangeAppliedCopy`, `plan-change-rpc.ts`, `coach-card-shell.tsx`). The new Chat must give them another place to import from before the old files go.

The Feedback form (US 9) is not Chat and has no row. It goes in `ui/feedback/`.

### Coach process, C-001 to C-003

| File | New lines, at most |
| --- | ---: |
| `packages/coach-contract/src/desktop-chat.ts` | 310 |
| `packages/coach/src/desktop-chat/feed.ts` | 180 |
| `packages/coach/src/desktop-chat/state.ts` | 200 |
| `packages/coach/src/desktop-chat/sender.ts` | 130 |
| `packages/coach/src/desktop-chat/actions.ts` | 190 |
| `packages/coach/src/desktop-chat/waiting.ts` | 85 |
| `packages/coach/src/coach-timeline/sqlite-conversation-store.ts`: the two searches for the place of a Plan Change | +25 |
| `packages/coach/src/desktop-chat/start.ts` | 80 |
| `packages/core/src/agent/chat-queue-store.ts`, now 606: move the schemas to `chat-queue-record.ts` | +110 |
| `packages/engine/src/index.ts`, `coach-agent.ts`, `coach-decision-tool.ts` | +90 |
| `rpc.ts`, `rpc-server.ts`, `client.ts`, `composition.ts`, `delete-history.ts` | +120 |
| Saved in part A: one case for the requests that send reply events | −50 |
| `rpc.ts`, `rpc-server.ts`, `call-timeouts.ts`, `composition.ts`: the request that reads one Plan Change, part E | +14 |
| **Total** | **1,484** of 1,500 |

These are the numbers of the plan. The measured size is larger, see below.

The place of a Plan Change takes 60 of these lines: 10 in the contract, 10 in the feed, 15 in `waiting.ts` and 25 in the timeline store. It is part of the order of the conversation (C-003), so it counts. Without the saving the total would be 1,534.

**The saving.** `rpc-server.ts` has the same code three times: the cases `answerCoachDecision` and `resumeCoachDecision` repeat the case that `resumeChatQueue`, `runQueuedCommand` and `retryQueuedTurn` already share. When part A moves them to `chat-rpc.ts`, the two requests join that case. This takes out 56 lines; the plan counts 50. Part I removes these requests later, so it gives back less.

`wire.ts`, `ports.ts` and the new lines of `composition.ts` did not fit in the free lines. So part A also gave `rpc-server.ts` one failure path in place of 46 equal catch blocks, and one progress path in place of four. This takes out 190 lines. `daemon-rpc-failures.test.ts` checks that every method still gives the same error. The growth after part A is 1,006 lines, with the fixes of its reviews. Of these, 30 are the empty versions of `sender.ts`, `actions.ts` and `start.ts`, which part B replaces, and 42 come from the move of the tool assembly in part C. The moved code makes the tools of every kind, not only the workout tools, so these 42 count.

`packages/coach/tests/desktop-chat-growth.test.ts` checks the 1,500. It has a fixed list: the files of this table, with the timeline store, `wire.ts`, `ports.ts`, `engine-ports.ts`, `plan.ts`, both `chat-rpc.ts` files, and each file that has a few lines of the feed or its connection: `wiring.ts`, `attachment-composer-operations.ts`, `serve.ts`, `local-runner.ts`, `runtime-bundle.ts`, `call-timeouts.ts` and the `index.ts` of the contract. A new file counts in full. A file that gives code to a new file is compared together with it, against their size before part A. Files with only ADR-0096 work are not on the list. A listed file that also holds ADR-0096 work gets a named allowance in the test, with its number of lines and the reason. The types of the workout card in `desktop-chat.ts` are such work: 115 lines. Part A owns the test and every allowance. Part D changes no file on the list, because part A connects its module. Part E changes a few lines of listed files for the request that reads one Plan Change, and these lines count. Part D does not change the test. Part E adds the files that the test does not count, each with its reason. Three files that received moved code count in full: `planning-read.ts`, `plan-change-read.ts` and `plan-library-rpc.ts`. `wire.ts`, `ports.ts` and `engine-ports.ts` have no row above, so the total is over the plan: 1,006 after part A, and 1,176 after part E.

**The recheck and Remove** (section 3 and "The outbox") came after the table. They add 30 lines in part B. The size test counts 26 of them:

| File | Lines |
| --- | ---: |
| `sender.ts`: `recheck()` with its timer, and its calls at the start and after a sign-in | 14 |
| `actions.ts`: `recheck-ai`, and Remove by submission id | 5 |
| `chat-queue-store.ts`: remember the id of a Remove that found no message | 7 |
| `chat-queue-hold.ts` and its port: clear the hold. Not on the list of the test. | 4 |

So part B first takes out 20 lines that are there twice ([plan.md](plan.md#part-b-queue-sender-questions-and-delete-history)). The plan then has 1,490 lines in place of 1,484. With the measured size of part A, the total is 1,622, which is 122 over the limit, and 1,792 with the 170 lines of part E as measured. The account check is ADR-0096 work, in `packages/core/src/workout-change-sets/`: about 20 lines.

The removed requests and `runCheck` should give back about 250 more lines, so the real growth should be near 1,390. This is an estimate.

ADR-0096 work, not counted there (spec, Size limits): the workout entries in `coach-card.ts` and `coach-timeline/` 60, the asked duration 30, `desktop-chat/workout-card.ts` 240, `desktop-chat/plan-change-in-reply.ts` 150, the service changes about 230, and the tool policy about 120.

Files over 800 lines are frozen at their size in `tools/code-quality-baseline.json`. `coach-agent.ts` (1,996), `rpc-server.ts` (2,038) and `plan-change-operations.ts` (868) are at their limit. `rpc.ts` (1,940 of 1,939) and `composition.ts` (1,701 of 1,681) are already over it on `main`. So the "+" lines above cannot go into these files. Each one first gives up at least as many lines to a new file. A changed file must also lose its other entries in that baseline, such as comments and non-null assertions.

## 8. Rejected

- **A second store for the whole Chat state.** Two stores can disagree, and the old ones must stay for Calendar and Telegram.
- **`chat.changes` as a poll.** It adds a delay or many calls, and still needs numbers.
- **Server events without an open request.** The client closes the connection on them, and changing that rule affects every other request.
- **Sending only differences.** A lost difference is wrong for ever. A full value repairs itself at the next change.
- **Replaying missed changes from a buffer.** Reading the state again is one path instead of two.
- **One request for each button.** Fifteen schemas and handlers for the same answer. Plan requests stay, because Calendar uses them.
- **Keeping the option reply outside the queue.** It needs its own Stop, Retry, Discard, restart and limit rules. Those were a source of bugs.
- **Closing the question when the message is saved.** Remove would then have to open a saved answer again.
- **Deciding the typed answer from the state in the coach process.** A message that was on its way when the question came would close a question that the athlete never saw.
- **A turn that combines waiting messages and an answer only in some cases.** One rule for batches is enough. The answer closes the question, and there is still one reply.
- **Putting the set in the timeline record.** The service already has crash-safe saving, and the npm package uses it.
- **Writing again by itself after a restart.** FR-012 wants a look first, and no write without a click on Send.
- **Building a second engine for the bot.** It doubles memory, locks and config changes. One policy for each chat is enough.
- **Keeping the sender in the window and fixing the locks.** C-002. It also stops when the window closes.

## 9. Choices where the spec was open

| Question | Choice |
| --- | --- |
| A refused key after Retry | Waits and goes by itself, like the first try. FR-004 makes no difference between them. |
| Retry while the daily limit blocks | Is accepted and waits |
| Remove of a message that answers a question | The question opens again. If the AI already refused its reply, the question stays answered, because it closes when the reply starts. |
| Discard of a stopped reply to a typed answer | The question stays answered. The Coach saw the answer. |
| An option that waits for an AI or the limit | **Skip** takes it back. Without this, the athlete could never clear it, and Delete history would stay refused. |
| An option and waiting messages at the same time | The option goes first, because it continues the reply that asked |
| An old option without its reply | Opens as stopped. "It does not start again by itself." |
| The waiting line and an **Undo** that still can be pressed | Does not count. The card is decided. An Undo that waits for approval is a Plan Change, and counts. |
| The date of a workout card for Delete history | The time of the reply that made it, not of the last change |
| A set that is being sent at midnight | Finishes |

## 10. Conflicts and design gaps

**SPEC_CONFLICT**: none. The one conflict, the outbox against C-004, is solved: C-004 now names it as its exception.

**DESIGN_DELTA**: no board shows the type of a new workout, a ride or strength. Part K must get a text for it.

**DESIGN_DELTA**: no board shows the wait after **Check and try again** (`checking: "check-again"`, up to 60 seconds, only **Dismiss** works). A new card shows the same wait after **Send** when a closed card on its day has a write with no answer, although its own answer was not lost. No board says that a workout is in intervals.icu two times (`isTwice`). Part K must get a text for both. Until then only the Coach says the second one.

The boards now answer the gaps that this file had before:

| Gap | Answer |
| --- | --- |
| The text for Delete history when a stopped reply or an option blocks it | B71 has five texts, one for each reason |
| An option that is saved but waits for the limit or the AI | B41 has both states, with **Skip** |
| One failure, `model_unavailable`, with two texts | B12 has one text: "The chosen model isn't available." |
| When an **Undo** counts | B13 counts it only while it waits for approval |
| A set that was sent in part when another account is connected, or when the day of the rest passed | B25 has both, with only **Dismiss** |
| Why a workout was not sent, a workout that was deleted in intervals.icu, and the line of a closed card with a workout that may have been sent | B27 |
| The training load and the text of a workout | B26 |

## 11. Build parts

The parts, their order, their files and their tests are in [plan.md](plan.md#build-parts). It changes the first split of this file in four ways:

1. Part A also makes room in the frozen files and gives each later part its own wiring file, so that parts can run at the same time.
2. B and C do not both own `coach-agent.ts` at the same time. C goes first.
3. The workout card in the window is its own part, K.
4. One test switch keeps the old Chat as the default until part I.

## 12. What the model proves, and what tests must add

The model has the rules above in one state machine, from a start with old data, with a quit or crash at any point. It extends the ADR-0096 model. Its [`SKILL.md`](../../verification/models/verify-desktop-chat/SKILL.md) has one table: each property, the spec rule that it checks, and the design rules that were taken out to show that it can break. A property that is not in that table is not checked.

Two reviews found mistakes that earlier versions of the model hid: the app noticed every fix of the AI, the account could not change while a set was being sent, one **Remove** took out a whole refused turn, and a message that vanished passed every check. All of these can now happen in the model, and the design has a rule for each.

Results with no rule taken out, TLC 1.7.4:

```text
DesktopChatQuestions.cfg: no violation; 690268496 states generated, 78043557 distinct, depth 43
DesktopChatProgress.cfg: no violation; 38638443 states generated, 4968861 distinct, depth 34
DesktopChatCardProgress.cfg: no violation; 34505914 states generated, 4502170 distinct, depth 31
DesktopChatMixedProgress.cfg: no violation; 1015734 states generated, 158568 distinct, depth 29
DesktopChat.cfg: not finished yet
```

The three with "Progress" in the name check what must happen in the end, so they have smaller bounds.

Then each of the 54 rules was taken out alone, and each time the property in the table broke.

Tests must cover what the model leaves out: the text box (FR-001), how fast the app sees that the AI works again, the time limits of FR-028 and SC-006, Delete history ranges that do not reach a card, the choice between "same workout" and "different workout", the config change during a reply with a check, and a write that arrives in intervals.icu after the app looked for it. For the last one, the app does two things. It waits for the request to end or time out before it offers **Check and try again**. Then it trusts a look that finds nothing only when 60 seconds have passed since that end (section 4, point 3). The model has no clock, so `workout-change-sets-desktop-late-write.test.ts` tests each look before and after that time, with a late write in between. A write that arrives even later is not covered ([plan.md](plan.md#1-can-intervalsicu-stop-a-duplicate)).
