---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/engine": minor
"@enduragent/i18n": minor
---

User-facing: When the coach proposes a new FTP from intervals.icu's estimate, the reason now also says how your newest threshold ride in the last 14 days went, for example "Threshold 4×8 on Wed 19 Aug held 274 to 279 W with heart rate level."

The drift basis of the `ftp` read gains `ride`: the newest ride in the 14 days up to today that is confirmed to a Plan workout, lined up by lap, has power over time and a known ride FTP, is not an FTP test (an all-out step, the `ftp-test` zone or kind, or an FTP test name), and has at least one work step whose lowest target is 88% of FTP or more. Its work steps whose length is as planned give the watts, one value when they averaged the same; "below" when any of them is below its target power; and "with heart rate level" when there are two or more and the last one's average heart rate is at most 5 bpm above the first one's. A ride whose laps are not stored yet, or whose as-planned work steps have no power, is passed over for the next one. If the newest such ride has no work step as planned, there is no sentence. The read never asks for a ride file. The confirming read leaves `ride` null. The sentence is evidence only: the proposal machine does not change.
