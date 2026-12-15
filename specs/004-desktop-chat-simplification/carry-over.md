# What the new Chat keeps from past fixes

These are 37 `fix` commits from 2026-11-20 to 2026-12-12 on `origin/main` `4170a4773`. 34 touched the Chat window. 3 touched only the conversation code in the coach process. Each one is a real case that broke. The new Chat keeps the behavior, not the code. [spec.md](spec.md) has the FR numbers.

- **Keep:** the new Chat must behave this way, with a test that fails without it.
- **Changed:** the problem still matters, but the new design solves it differently.
- **Gone:** the feature or the lock no longer exists.

## Sending, stopping and waiting messages

| Fix | Behavior | Decision | Covered by |
| --- | --- | --- | --- |
| [#1489](https://github.com/yerzhansa/enduragent/pull/1489) | Waiting messages can be removed before an AI is connected | Keep | FR-003 |
| [#1490](https://github.com/yerzhansa/enduragent/pull/1490) | Actions that need an AI are off until one is connected. Remove, Discard and Skip still work | Keep | FR-003, FR-006, FR-021 |
| [#1479](https://github.com/yerzhansa/enduragent/pull/1479) | The text box grows, Send is off when empty, and a sixth file does not block the other 5 | Keep | FR-001, FR-033 |
| [#1477](https://github.com/yerzhansa/enduragent/pull/1477) | The stopped notice sits above the text box. "Jump to latest" hides no messages | Keep | FR-024, FR-029 |
| [#1465](https://github.com/yerzhansa/enduragent/pull/1465) | Text that starts with `/` reaches the Coach, also on Claude Code | Keep | FR-008 |
| [#1473](https://github.com/yerzhansa/enduragent/pull/1473) | Retry replaces the stopped reply, also after a restart | Keep | FR-006 |
| [#1457](https://github.com/yerzhansa/enduragent/pull/1457) | The first message after Delete everything shows and gets an answer | Keep | FR-037 |
| [#1381](https://github.com/yerzhansa/enduragent/pull/1381) | A message shows once while the Coach works on it | Keep | FR-004 |
| [#1395](https://github.com/yerzhansa/enduragent/pull/1395) | Stop works on the second press if the first one fails | Keep | FR-005 |
| [#1394](https://github.com/yerzhansa/enduragent/pull/1394) | An error goes away when the reply arrives | Keep | FR-006, FR-026 |
| [#1246](https://github.com/yerzhansa/enduragent/pull/1246) | Unsent text is saved again after the connection returns | Keep | FR-007 |
| [#1297](https://github.com/yerzhansa/enduragent/pull/1297) | Retry keeps the athlete's message in view | Changed: the message stays, and the new reply replaces the stopped one (#1473) | FR-006 |
| [#1281](https://github.com/yerzhansa/enduragent/pull/1281) | A stopped or failed message can be discarded, and later messages then go | Keep | FR-006 |
| [#1261](https://github.com/yerzhansa/enduragent/pull/1261) | Waiting messages keep going after a failed reply, and Chat recovers from a bad start | Keep | FR-004 |
| [#1260](https://github.com/yerzhansa/enduragent/pull/1260) | Unsent text survives page changes, messages never double, and question keys work only in Chat | Keep, and the keys now work only inside the card | FR-007, FR-023 |
| [#1399](https://github.com/yerzhansa/enduragent/pull/1399) | Retry shows as not available while Plan creation holds Chat | Gone: Plan creation no longer holds Chat | FR-001 |
| [#1299](https://github.com/yerzhansa/enduragent/pull/1299) | Chat locks while a Plan question is open | Gone: Chat never locks | FR-001 |
| [#1280](https://github.com/yerzhansa/enduragent/pull/1280) | The text box and Stop stay in place while another editor is open | Changed: there is no other editor, and Stop is always there during a reply | FR-001, FR-005 |
| [#1482](https://github.com/yerzhansa/enduragent/pull/1482) | `/sync` is grey until intervals.icu is connected | Gone with the `/` menu | FR-008 |

## Notices and errors

| Fix | Behavior | Decision | Covered by |
| --- | --- | --- | --- |
| [#1232](https://github.com/yerzhansa/enduragent/pull/1232) | Chat says what went wrong with the AI provider and what to do | Keep | FR-026 |
| [#1298](https://github.com/yerzhansa/enduragent/pull/1298) | The spend limit shows once | Keep | FR-026 |
| [#1340](https://github.com/yerzhansa/enduragent/pull/1340) | Page headers stay on one row in a narrow window | Keep | FR-024 |

## Conversation, history and cards

| Fix | Behavior | Decision | Covered by |
| --- | --- | --- | --- |
| [#1469](https://github.com/yerzhansa/enduragent/pull/1469) | Chat follows new cards and messages, also after a visit to another page | Keep | FR-029 |
| [#1459](https://github.com/yerzhansa/enduragent/pull/1459) | Older messages load when the athlete scrolls up, also during a refresh | Keep | FR-036 |
| [#1475](https://github.com/yerzhansa/enduragent/pull/1475) | Delete history removes Plan Change cards and their Undo for good | Keep | FR-037 |
| [#1458](https://github.com/yerzhansa/enduragent/pull/1458) | A saved answer to a Coach Question continues after Delete history | Keep. A question without an answer still goes with its message | FR-037 |
| [#1461](https://github.com/yerzhansa/enduragent/pull/1461) | Deleting part of the history does not stop the Coach from saving notes, or save them twice | Keep: the coach process code stays. `packages/coach/tests/coach-timeline-context-port.test.ts` fails without it | FR-037 |
| [#1460](https://github.com/yerzhansa/enduragent/pull/1460) | A delete that fails partway finishes before a new card shows, and no card is lost | Keep: the coach process code stays | FR-037 |
| [#1449](https://github.com/yerzhansa/enduragent/pull/1449) | New cards wait until old conversations have moved to the new storage | Keep: the coach process code stays | FR-035 |
| [#1462](https://github.com/yerzhansa/enduragent/pull/1462) | The sync card offers the right action, and old replies lose "Started a fresh session" | Keep | FR-020, FR-035 |
| [#1178](https://github.com/yerzhansa/enduragent/pull/1178) | The text box comes back after a new chat closes a question | Gone: there is no New chat, and the box never goes away | FR-001 |
| [#1283](https://github.com/yerzhansa/enduragent/pull/1283) | A failed New conversation does not lock New chat | Gone: there is one conversation (ADR-0093) | - |

## Plan Changes and Plan creation

| Fix | Behavior | Decision | Covered by |
| --- | --- | --- | --- |
| [#1478](https://github.com/yerzhansa/enduragent/pull/1478) | The athlete can ask for a Plan change in Chat, for one ride too, and Ask from Calendar names the date | Keep, now through the Coach | FR-009, FR-017 |
| [#1476](https://github.com/yerzhansa/enduragent/pull/1476) | Plan cards say what each step does, and weeks that do not change fold into one line | Keep | FR-020, FR-027 |
| [#1342](https://github.com/yerzhansa/enduragent/pull/1342) | A question added by an Ask button shows with the cursor after it, and goes to the Coach | Keep | FR-002, FR-009 |
| [#1448](https://github.com/yerzhansa/enduragent/pull/1448) | A limit under an hour shows in minutes | Keep | FR-032 |
| [#1445](https://github.com/yerzhansa/enduragent/pull/1445) | Six Plan creation timing bugs: stuck dialog, mixed limits, lost answers, a discarded Plan that returns | Keep, except its `/plan` part | FR-032 |

## Existing end-to-end tests

Sorted by file name. The build plan must read each test before it changes or deletes it.

| Group in `apps/desktop/tests/e2e/` | Plan |
| --- | --- |
| `chat-core`, `chat-stop-*`, `chat-retry-keeps-*`, `chat-retry-replaces-*`, `chat-discard-*`, `chat-reply-after-error`, `chat-draft-error-*`, `chat-earlier-pages`, `chat-markdown-reply`, `chat-composer-attachments`, `chat-chrome-notices`, `chat-provider-failure-notices`, `chat-openrouter-credits`, `chat-during-ride-import`, `chat-continues-past-daily-reset`, `chat-links-calendar` | Keep the behavior and update the screen parts |
| `coach-delete-history*`, `coach-follows-newest`, `coach-long-conversation`, `coach-proactive-cards`, `coach-timeline-*` | Keep |
| `waiting-messages`, `key-failure-notices`, `openrouter-*`, `open-on-coach`, `pages-with-no-ai`, `slice1-readiness-gates` | Keep. Notices move to the single notice |
| `plan-creation-*`, `plan-ftp-at-approve` | Keep. Update Discard and the header |
| `plan-change*` except `plan-change-text`, `chat-qa-plan-cards`, `calendar-*` | Keep |
| `plan-change-text`, `ask-coach-*`, `replace-plan-clears-change-draft` | Rewrite: typed text now goes to the Coach |
| `page-header-narrow`, `window-rereads-after-reconnect`, `crashed-window-reopen`, `keep-language-during-refresh` | Keep the behavior and update the parts that use Chat's header and reconnect |
| All other files (`activity-review*`, `life-happened*`, `one-ftp*`, `race-*`, `repro-*`, `setup-*`, `settings-*`, `retired-model*`, `usage-events-privacy` and the rest) | Keep. They are mostly outside Chat. Change only the lines that use Chat's screen parts |
| `chat-composer-locked-editor`, `chat-retry-during-plan-question`, `chat-slash-sync-needs-intervals`, `coach-search`, `coach-jump-to-date` | Delete with the feature or the lock |
