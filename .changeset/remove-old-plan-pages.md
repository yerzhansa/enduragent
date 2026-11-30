---
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/i18n": minor
---

User-facing: The sidebar no longer has the old Plan and Training pages, so the Plan library, an ended Plan's details and the Training charts are gone. Your Plan lives in the Calendar, where Plan details in the top bar holds End Plan, and your rides live in Activity review.

The renderer deletes the old Plan page, the Plan library, closed Plans' final details, the Training page with its charts and ride analysis, the Plan attention badge and the relaunch onto the Plan page. The Plan card, workout summary, Plan date hook, workout export control and Plan Change calls move to their users. The Plan library refresh that ran when the Plan page opened now runs when Chat or the Calendar opens, and the typed Plan Change editor, whose only way in was the library, is gone. Preload and main drop `getPlanState`, `executePlanTransition`, `onPlanProgress` and the Race Course picker. Every catalog drops 865 keys that only the old pages and that editor used.
