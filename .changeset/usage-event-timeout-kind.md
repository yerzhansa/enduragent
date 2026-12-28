---
"@enduragent/desktop": patch
"cycling-coach": patch
---

feat(usage-events): report a reply that ran out of time as `timeout`, apart from `network`

User-facing: With "Share usage data" on, a coach reply that the app stopped waiting for is now counted as a timeout, apart from a lost connection.
