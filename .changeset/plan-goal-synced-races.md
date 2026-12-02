---
"@enduragent/coach": patch
"@enduragent/desktop": patch
---

User-facing: When you start a Plan in Chat, the first question now lists your upcoming races from intervals.icu, nearest first, so you can pick one as the Plan's goal instead of typing its name and date.

Production wired `plan_creation.start`'s `GoalEventCandidateSource` to an empty list since Plan-in-Chat Slice 1 (#873). The new `createGoalEventCandidateSource` reads the same synced-race source as Supporting Event candidates (`RACE_A`/`RACE_B`/`RACE_C` in `latest.json`, empty without a saved intervals.icu sign-in), keeps races on or after today in the athlete's timezone, sorts them by date, then name, then intervals.icu id, and labels each "Intervals.icu event"; Plan creation keeps the first ten. Candidates are captured when a creation starts, so a creation started before this change still shows none until it is discarded. Choosing a race still makes the Plan's own race Plan Workout, which goes to intervals.icu as a one-hour workout next to the athlete's race event; the decided race-event mirror change removes that.
