---
"@enduragent/coach": patch
"@enduragent/desktop": patch
---

User-facing: Activity review keeps a ride's weighted average power, time in power zones and FTP once the app has downloaded the ride's file from intervals.icu. Before, as soon as the file arrived they showed "Not recorded", and the FTP line showed today's FTP or none instead of the FTP intervals.icu used for that ride.

The coach reads intervals.icu's own numbers for a ride (`icu_weighted_avg_watts`, `icu_zone_times`, `icu_hr_zone_times`, `icu_ftp`) from the current revision of the session's intervals.icu source record instead of `session.summary_json`. A FIT file outranks intervals.icu in the merge, so once it lands the session's summary is the file's own (`{"developer_fields":[],"trigger":null}`) and the intervals.icu numbers were lost. Reading the source record also repairs stores that already merged files, with no re-import. A session with two intervals.icu records reads the one the merge ranks first, as `summary_json` did before the file.
