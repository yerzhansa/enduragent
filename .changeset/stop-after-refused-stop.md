---
"@enduragent/desktop": patch
---

User-facing: If the coach can't stop a reply the first time you press Stop, pressing Stop again now stops it.

`sendStopRequest` now treats a `stopChat` answer of `{ stopped: false }` like a failed call and clears the sent flag, so the next Stop press sends `stopChat` again. Failed and timed-out stop calls already did this.
