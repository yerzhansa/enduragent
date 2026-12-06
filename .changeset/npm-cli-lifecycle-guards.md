---
"cycling-coach": patch
"@enduragent/desktop": patch
"@enduragent/core": patch
"@enduragent/engine": patch
---

User-facing: Leaving the terminal coach with /quit, /exit or Ctrl+D no longer makes its next start report a crash.
User-facing: Lines you type or paste while the terminal coach is still answering now wait their turn and run in order, and nothing more runs after you quit.
User-facing: If the first sync with intervals.icu fails when the coach starts, it now waits before trying again instead of retrying at once.
User-facing: When two copies of the coach refresh your ChatGPT sign-in at the same moment, the second now uses the fresh sign-in instead of asking you to sign in again.
User-facing: The coach no longer loses notes from a conversation that was reset or shortened, and quitting while it answers now gives it time to finish saving its notes.
User-facing: An intervals.icu sign-in that intervals.icu just refused is no longer marked as working again by an older check, and after too many requests the coach waits the full time intervals.icu asks for.

Fixes CLI-1 to CLI-7 from `verify-npm-cli-lifecycle`, whose nine rules now all hold as permanent guards. The CLI `close` handler calls `markCleanShutdown` after `closeRuntime` and the catalog shutdown, and `rl.on("line")` chains each line on `lineQueue`, dropping queued lines and prompts once readline closes. `Scheduler.start()` latches `started` and waits `intervalMs` when `.scheduler.json` is missing or already due. `refreshWithReauthConfirmation` adopts a disk token another process rotated. Recovery flushes RAM plus the archive tail after RAM's last message (`archiveMessagesAfter`), `flushNewMessages` marks only persisted history and advances past the user line after `appendTurn`, and `recoverIntent` finishes as flush-pending. `applyProbe` keeps a newer 401, 429 windows take `Math.max`, and `drainSessionLocks` loops until no new tail is chained.
