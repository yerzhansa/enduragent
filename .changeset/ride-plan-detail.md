---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/engine": minor
---

The `plan.calendar` RPC gains `ride-plan-detail`, a read-only action that compares one ride with the Plan workout it is confirmed to. It returns `not-confirmed` until the match is confirmed and only the planned length for a workout with no content. Otherwise it returns the workout's expanded steps, with watts from the ride's own FTP, and the whole ride's time, load and average power. When the file's laps line up one to one with the steps (the last rest may fold into the cool-down, and laps after the plan are ignored), each step's done time, average power and heart rate come back with a length and a power judgement and rep grouping. A ride whose laps don't line up gets the whole ride only. A power series of at most 300 points, by lap or by time from the start, comes back whenever the ride's FTP and power are known, and a ride with no power gets its share of time in the workout zone's heart-rate zones. Activity review's ride reads now get the ride's own FTP. Nothing the athlete sees changes yet.
