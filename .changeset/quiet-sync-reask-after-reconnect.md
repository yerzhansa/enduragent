---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: If the connection drops during the sync that starts after you confirm an FTP, Enduragent now checks that sync again by itself once it reconnects, so Training and the sidebar catch up without pressing Sync now.

The sync coordinator's quiet run is now one union (`none`, `started`, `interrupted`). A quiet sync that ends indeterminate still shows what the sidebar showed before it, and is now marked interrupted, so the next connection asks the coach again quietly, on the same waits as the re-ask after a shown dropped-connection failure. A quiet sync the coach answered with a failure is not asked again, and any new sync clears the mark.
