---
"cycling-coach": patch
"@enduragent/desktop": patch
"@enduragent/core": patch
"@enduragent/coach": patch
"@enduragent/i18n": patch
---

User-facing: In the Telegram bot, only the bot owner can run /update now. Anyone else is told that only the owner can install updates.
User-facing: If /update fails to install, the bot now tells you and gives you the command to run yourself, then shuts down cleanly instead of going silent. A successful update also shuts the bot down cleanly.
User-facing: If you remove someone from the bot's allowed senders, they no longer get replies to messages they sent just before you removed them.

Fixes TG-1 and ACC-6 from the verify-telegram-runtime and verify-telegram-access-capture TLA+ models, which now guard both. `/update` checks `isPrimaryOperator`, and its install chain ends in a new `release.shutdown()` host seam wired to `makeBotShutdown`; `selfUpdate()` no longer calls `process.exit(0)`. `runTurn` re-reads the allowlist through a new `authorization.isAllowedSender` before `engine.chat`, before an error reply and before delivering the answer.
