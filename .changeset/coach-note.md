---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/kernel": minor
"@enduragent/engine": minor
"@enduragent/desktop-renderer": minor
"@enduragent/desktop": minor
"@enduragent/i18n": minor
---

User-facing: You can leave a short note for the coach on any workout in your Calendar, and the coach reads it in Chat and when it changes your Plan. The note stays on this computer and never goes to intervals.icu.

Migration 039 adds `plan_workout_note` (one note of up to 500 characters per Plan Workout, deleted with its workout). `plan.calendar` gains `save-workout-note` and each Calendar workout gains `note` and `noteEditable`; saving starts no sync, no coach reply and no model call. End Plan and a released Replace delete the notes on the workouts they take off. The planning read gives the current week's workouts an `athleteNote` and lists later notes in `upcomingNotes` (20 nearest, with `upcomingNotesLeftOut`), and the Plan Change check receives the notes from today as `athleteNotes`.
