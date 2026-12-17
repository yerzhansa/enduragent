---
"@enduragent/engine": patch
"@enduragent/i18n": patch
---

Translates the Free Coach strings and the three Free Coach Telegram answers into all 16 translated catalogs, still hidden in builds with no Google client ID. Removes the `free-coach` entry from `unshipped-flags.json`, so `check:catalogs` and the complete-catalog test cover these keys again.
