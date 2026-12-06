---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/engine": patch
"@enduragent/coach": patch
"@enduragent/coach-client": patch
"@enduragent/coach-contract": patch
"@enduragent/kernel": patch
"@enduragent/i18n": patch
---

User-facing: The coach now speaks first on the Coach page. After a ride syncs, a ride debrief shows its load, power and heart rate with a short note and a button to open the Activity review. On a day with a planned workout, a morning check shows your HRV, sleep, form and resting heart rate: Ride as planned answers it, and Make it easier puts a request in the message box for you to send. A change to one workout now shows as a short card with Approve and Not now, and each answered card shrinks to a one-line note.

ADR-0093 slice 5a. The daemon posts `card` entries to the SQLite timeline (migration 049 records synced ride verdicts, at most three a day) and the new `answerCoachCard` call resolves them without a model turn. The renderer reads new entries after each sync, after each answer, on opening the Coach page and every 15 seconds while it is open.
