---
"@enduragent/engine": patch
"@enduragent/core": patch
"@enduragent/desktop": patch
"cycling-coach": patch
---

User-facing: If your AI model was failing when you started a new conversation, the coach now still saves what you told it to its memory once the model works again, even after you restart the app or change the model in Settings.

When the memory save before an explicit reset fails, `resetSession` now passes `{ flushPending: true }` to `resetConversation`, which writes the same `.flush-pending.<archive>` marker the automatic stale reset already writes. The next turn's existing recovery flush reads that marker, so the save survives a new `CoachAgent` (app restart or Settings change). A reset whose save succeeded writes no marker.
