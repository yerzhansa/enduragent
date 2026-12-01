---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: When a button such as "Ask the coach about this ride" or "Plan a 20-minute test" adds its question to a message you already started in Chat, the chat box now shows the new question with the cursor after it, ready for you to type, and Chat shows its latest message. Before, the box showed only the start of your earlier message and hid the new question.
User-facing: If a Plan change was still waiting for you to apply or cancel it when you reopened the app, a question from "Ask the coach about this ride" now goes to your coach in Chat. Before, it was taken as a new Plan change request and answered with "I could not use that answer".

Every button that prepares a Chat draft goes through `composerPrefill`. ChatView now counts each prefill and, once Chat is the active view, scrolls the transcript to its end and calls the composer's new `revealEnd()`: focus, caret at the end, and the textarea scrolled to its end. Chat is display:none until the view switches, so the reveal waits for `activeView === "chat"`. The append and clean Plan-change draft rules are unchanged.

Activity review's `askCoach` (ride Ask, Plan a 20-minute test, the Next card's asks) now also closes Plan-change routing when a Change is pending in the library, not only when `textRouting` is set. After a relaunch the chat controller routes typed text to a pending Change implicitly, so the old guard let the ride question become a `plan_change.preview` text request.
