---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/engine": minor
"@enduragent/i18n": minor
---

User-facing: Open Calendar in Chat now opens the Calendar on this week, and the coach's Plan, week and workout cards appear for your Plan, with buttons that open Plan details, the Calendar or that workout. A workout card shows its steps in watts once your FTP is known.

The header's "Open Active Plan" and the Training context panel's "Open Plan" become "Open Calendar". Plan reference cards no longer need a phase or a safety guardrail, so they render for Chat Plans: the Plan card drops its Phase row, the week card its phase line, and the week and workout cards use the Calendar's dates ("Mon 5 Jan"). The workout card shows the Calendar card's step rows, its purpose from the workout's why, and its Safety guardrail row only when one exists. The card contract keeps its "Open Plan" action; the renderer labels the button by focus ("Open Plan details", "Open Calendar", "Open workout") and routes it to Plan details, this week or a new `openWorkout(planWorkoutId, dateKey)` Calendar action. Each closes any workout sheet left open from an earlier visit and keeps a running change, move or End Plan. `openWorkout` waits for the Calendar's read, shows the workout's week and opens its sheet, or only shows the week when the sheet can't open. The planning read adds each workout's content and the FTP in watts for the card; `read_plan_reference` leaves both out, so the coach sees what it saw before. The desktop coach no longer has the `request_plan_handoff` tool, so Chat makes no new handoff cards. An old handoff card, of any kind, keeps its title under "Plan request" and says the request went to the old Plan page, with no button. The workout attachment loses "Review in Plan". The kept Chat notices name the Calendar, and the coach's Plan gates read "This Plan is managed in the Enduragent desktop app. Change it in Chat there." because the desktop's Telegram channel shares them.
