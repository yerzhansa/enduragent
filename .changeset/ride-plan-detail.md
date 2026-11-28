---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/engine": minor
---

The `plan.calendar` RPC gains `ride-plan-detail`, a read-only action that compares one ride with the Plan workout it is confirmed to. It returns `not-confirmed` until the match is confirmed and only the planned length for a workout with no content. Otherwise it returns the workout's expanded steps, with watts from the ride's own FTP, and the whole ride's time, load and average power. When the file's laps fit the steps, each step's done time, average power and heart rate come back with a length and a power judgement and rep grouping. Laps fit when none is longer than 1.5 times its step and together they are within 25% of those steps' planned time. The last rest may fold into the cool-down, laps after the plan count only when the plan's laps add up to the plan, and a ride that stops early marks each later step not done. A ride whose laps don't fit, or can't be read, gets the whole ride only. A power series of at most 300 points, by lap in moving time or by time from the start, comes back when the ride has power, its FTP is known and the workout has at most 300 steps. A ride with no power gets its share of time in the workout zone's heart-rate zones. Activity review's ride reads now get the ride's own FTP. Nothing the athlete sees changes yet.
