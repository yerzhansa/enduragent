---
"@enduragent/desktop": patch
"cycling-coach": patch
---

The partial text of a cut-off reply is now cleared only when a new attempt starts streaming, not as soon as the failure is seen.

User-facing: A reply that fails for good, or that you stop while it is retrying, keeps the text it had already written.
