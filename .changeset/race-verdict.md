---
"@enduragent/coach": minor
"@enduragent/engine": minor
"@enduragent/desktop": minor
---

User-facing: The coach's verdict on a race now reads the race: its name, whether it was your Plan's goal or a Supporting Event, and how your power held in each hour, or each 20 minutes in a race under 2 hours. It never compares the race with targets, because your Plan stores none for a race, and its second sentence says how to recover.

A ride confirmed to an event gets new verdict facts, `matched: { kind: "race", race, noteBeforeRide }`, in place of the Plan Workout facts. `race` is `{ name, role, durationS, power }`: the Event's name from its Plan Workout, its role (`goal`, `important` or `training`), the ride's own length, and `power: { unit, parts }` from `ride-plan-detail`'s race bars, each part labelled as the race page labels its bar ("0–1 h" to "4 h–end", or "0–20 min" to "40 min–end") with its average power in % of the ride's FTP, or in watts with no FTP, or null; `power` is null with no power. The facts carry no planned length, load or steps for a race, and the verdict's Plan week gives every event a null length, since an event's stored minutes are a calendar placeholder. The race rule tells the coach to describe pacing only from those parts, never to compare the race with a plan or a target, to use a place or an official time only from the athlete's notes, and to put the recovery advice in the second sentence. The verdict still counts as written from the Plan and from the workout note, so its meta line is unchanged.
