---
"@enduragent/coach": patch
"@enduragent/kernel-node": patch
"@enduragent/desktop": patch
---

User-facing: You can now chat with your coach and open Settings while ride files are importing. Before, a ride import that took longer than 30 seconds could make the chat say it couldn't reach the coach.

A ride file import no longer holds the store lane while it reads and decodes its files. `importFiles` reads and decodes the files one at a time with the store lane free, then takes the lane back for the unchanged store work and reuses a decoded file only when its SHA-256 and the repair settings still match. The import keeps the window lane for its whole run, so syncs and other ride imports still wait for it.
