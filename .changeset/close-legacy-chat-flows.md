---
"@enduragent/coach-contract": minor
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/engine": minor
"@enduragent/i18n": minor
---

User-facing: Chat no longer shows cards for requests that went to the old Plan page, and a request that never got there now shows its card with a note to ask in Chat. When Chat cannot check for an unfinished Plan Creation, its notice now says so and asks you to reconnect and try again.

Chat stops using the old Plan request flow. A past transcript keeps every message, and the Plan request card no longer renders. An old handoff card whose request reached the old Plan page stays hidden, as before. Every old handoff card stays hidden until Chat has read which requests were delivered. After one good read, a failed refresh keeps the last good ids. A handoff whose request never got there shows its card, with the old Plan page line and no button. Boot no longer calls `resumePlanningRequests`, and Chat no longer calls `retryPlanningRequest`, `createPlanningRequest` or `createWorkoutPlanningRequest`. `listPlanningRequests` stays as the Plan creation card's read; Chat keeps only the ids of the messages its delivered requests came from. The FTP question refresh after a sync and the return from the Plan page reread the card through it. When that read fails, the notice now reads "We couldn’t check for an unfinished Plan Creation. Reconnect and try again.", and its Try again is off while a read runs. Activate's confirm waits for a readable `plan.list` in place of `getPlanState`. The dialog's active Plan and the Plan it replaces still come from the Plan library, as before. The engine drops the unused Plan handoff tool and its `plan-handoff` turn event. Every catalog drops `chat.notice.planningRequestFailure` and 28 keys no source uses any more, and renames `chat.notice.planningRequestLoadFailure` to `chat.notice.planCreationLoadFailure`.
