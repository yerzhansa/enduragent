---
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/engine": patch
"@enduragent/kernel": patch
"@enduragent/i18n": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: After you end a Plan, the Calendar says how many workouts were removed from intervals.icu and how many you kept, and shows the kept ones on their days. The workout card's coach button now reads "Ask the coach to change your Plan" and starts a request about that weekday's rides.

The End cleanup now stores its counts on its `plan_reconciliation_job` (migration 045: `removed_workouts`, `kept_workouts`). Each try adds the events it deleted, so a retry after a partial failure still reports the full number, and the verified try records how many copies it released as the athlete's own. A released copy now remembers the day, name and length intervals.icu held (`lastSeen`), and the Calendar read returns `endedPlan` (counts once the cleanup is verified, plus the kept workouts in range) while the latest closed Plan was ended and no Plan is active. The workout card's draft names the weekday ("Please change my Thursday rides:") so the request fits the Plan Change grammar's weekday changes; the grammar itself is unchanged.
