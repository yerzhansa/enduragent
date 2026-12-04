---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: If the app could not read your units when it opened, it now reads them again the next time it refreshes your training, so imperial units no longer show as metric for the rest of the session.

Any failed units read or save now leaves the training context controller's `UnitsRead` in `failed`, and the next `refresh()` reads the units again. Only a dropped connection or a protocol fault reconnects first; a timeout or a coach error reads on the same connection.
