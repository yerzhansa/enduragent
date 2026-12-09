---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/i18n": patch
---

User-facing: Until intervals.icu is connected, /sync stays in the Coach command menu but is greyed out and says to connect intervals.icu in Settings first.

`filterSlashCommands` takes an `intervalsConnected` context and marks `/sync` disabled with `chat.commands.syncNeedsConnection` as its detail. The arrow keys, pointer, Tab and Enter skip a disabled row, and the composer sets no active option when every match is disabled.
