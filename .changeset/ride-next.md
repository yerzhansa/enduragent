---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/i18n": minor
---

User-facing: Activity review now says what comes next under your newest ride: your next Plan workout, with a button that opens it on the Calendar, a reminder to check the FTP your test proposes, or, with no Plan, a button that starts a message asking the coach for one.

The `rides` read gains `nextWorkout`: the active Plan's first workout from today on with no ride confirmed or waiting for "Is this it?", leaving out workouts removed or kept as the athlete's own in intervals.icu. It is read from the local store, with no intervals.icu call. The Next card shows only on the newest ride, never while its match is pending, and only once the FTP read has answered. It names the workout by weekday up to six days ahead and by date from seven, and its button calls the Calendar's `openWorkout`. While a planned FTP test's proposal waits, it asks the athlete to check that proposal and opens the FTP sheet. A ride with no Plan gets "No Plan yet, so nothing is scheduled." and a Chat draft that sends nothing and keeps any existing draft. With a Plan but no workout left, there is no card, except on the Plan's goal race, which gets the race page's Next.
