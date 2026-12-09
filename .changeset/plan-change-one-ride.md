---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/engine": patch
"@enduragent/sport-cycling": patch
---

User-facing: Asking the coach to change your Plan now works from the Coach chat too, and you can make a single ride easy or shorter. Asking from a workout on the Calendar now names that ride's date.

Fixes chat QA findings 17 and 20. A new `request_plan_change` coach tool emits `plan-change-requested` with the athlete's own words, and the renderer sends them to the Plan Change check after the reply. A new `easy-ride` Plan Change intent (date, optional minutes) eases the hard ride on that date and caps its length, as a standing limit.
