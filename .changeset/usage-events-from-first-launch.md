---
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/core": minor
---

User-facing: Enduragent now shares anonymous usage data from first launch without a separate popup, with a short note in the Setup card. You can turn it off any time in Settings › Privacy.

ADR-0095 Slice 2. Removes the desktop usage notice card, setup notice, undo bar, and in-memory hold so desktop usage events send from first launch. Adds a muted usage line with "What we send" and "Turn off in Settings" links to the Coach Setup card footer when sharing is active, focuses Settings › Privacy when opened from that link, keeps existing v1 `usage-events.json` files readable while writing `noticeAcknowledged: true` for older readers, trims unused i18n keys, and updates `guides/privacy.md`.
