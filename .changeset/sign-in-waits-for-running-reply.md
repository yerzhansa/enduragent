---
"@enduragent/desktop": patch
---

Refuse every change of the intervals.icu connection at once with `busy-replying` while a reply runs, and send the saved sign-in again every 5 seconds until the reply has ended, for 10 minutes at most. Do the same after a restart of the coach process. When intervals.icu refuses the saved athlete ID after the reply, check the key again and send it with the new approval, because the first approval went with the refused call. Show the sign-in as "Completing sign-in…" while it waits, and read its state again when the wait ends, whichever part of the app ended it. Sync once from the window when a new sign-in replaced a refused one and the last sync had failed.

User-facing: An Intervals.icu sign-in made while the coach is replying now connects by itself when the reply ends.
User-facing: Settings no longer says that an Intervals.icu sign-in failed while the app still works on it, or after it has connected.
User-facing: The sidebar no longer stays at "Sync needs attention" after a new Intervals.icu sign-in replaces one that stopped working.
