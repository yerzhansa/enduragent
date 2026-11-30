---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/i18n": minor
---

User-facing: Activity review now shows how long a ride with no Plan spent in each power zone, as a bar with each zone's minutes, and says which FTP the zones use.

The `rides` read gains `powerZoneSeconds`, the session's `icu_zone_times` in zone order from Z1, without intervals.icu's sweet spot bin, which overlaps Zones 3 and 4. A ride outside any Plan with some time in its power zones shows "Time in power zones" between the coach's verdict and the FTP line: Zone 1, Zone 2, Zone 3, and every zone from 4 up as "Zone 4 and above", in the brand, warn and danger colour tokens. Percentages and minutes use largest-remainder rounding, so the percentages add up to 100 and the minutes to the zones' total, rounded to the minute. When the ride's FTP is known and not an indoor one, the FTP line then reads "Zones use FTP …" in place of "FTP …".
