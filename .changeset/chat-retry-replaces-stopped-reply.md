---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/engine": patch
---

User-facing: After you stop a reply and press Retry, the new reply replaces the stopped one, so the answer no longer shows twice, even after a restart.

The timeline keeps every attempt of a retried turn but marks a stopped attempt `retried` once a later attempt of the same turn is saved. Chat, the coach's context and the memory flush leave marked attempts out, and a retry's prompt no longer repeats the stopped attempt.
