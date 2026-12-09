---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/i18n": patch
---

User-facing: The Coach message box now grows as you type, and Send stays off until there is something to send. Adding a 6th file now says the limit is 5 files per message and no longer blocks sending the other 5.

The composer textarea uses `field-sizing: content` within its 40–140px bounds. Send is disabled for a blank draft with no file. Terminal admission rejections no longer block Send; only `selected` and `admitting` admissions do. Desktop main reports picked or dropped files past the 5-file limit as `message_limit` rows (up to 20 selected files per pick or drop). Unsupported-file and limit rows name the file in plain copy, the formats list sits in an info tooltip and omits images when the model cannot view them, near-zero durations show "—", and file-type icons use `--ink-2` on `--sunk`.
