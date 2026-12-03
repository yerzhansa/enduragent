---
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/engine": patch
"@enduragent/i18n": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Asking your coach in Chat for a training plan, in any words, now opens the same Plan questions as /plan instead of a plan written into the chat that was never saved.
User-facing: "Start a Plan in Chat" on the Calendar now opens the first Plan question straight away.
User-facing: "Apply to Plan" now sends the change to intervals.icu straight away and then says whether intervals.icu has it, gets it with a later week, does not have it yet, did not need to change, or is not connected.

The coach hosted by the desktop app (desktop Chat, and the Telegram and CLI chats it serves) runs with a desktop sport: the legacy `plan_save`, `plan_load`, `build_plan_skeleton` and `get_sample_week` tools are left out, the soul and skills point plan requests at a new `start_plan_creation` tool, and that tool starts Plan creation through `plan_creation.start` and emits a `plan-creation-opened` turn event that the renderer answers by opening the Plan creation card. Outside desktop Chat the tool answers that Plans are made in the desktop app. The shared cycling coach used by the npm bot and CLI is unchanged.

`plan_change.apply` (and Approve on a card over a kept intervals.icu edit) now kicks the calendar drain, waits up to 10 seconds for it, and returns an `intervals` state (`written`, `written-later-weeks`, `later-weeks`, `waiting`, `not-connected`, `unchanged`) that picks the notice. Workouts the athlete owns in intervals.icu are neutral, removed workouts count only when this change removed them, and a failed read after a committed apply reports `waiting`. The RPC boundary now types the apply result as `PlanChangeRpcOperations`. Protocol version 41.
