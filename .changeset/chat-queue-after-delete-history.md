---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/core": patch
"@enduragent/engine": patch
---

User-facing: After you delete everything in Settings, the first message you send to the coach now shows up and gets an answer.

Fixes TQ-6 and TQ-7 of `verify-desktop-chat-turn-queue`. The `history-erased` reducer forgets `queueRevision`, so the queue revision that restarts at 0 after Delete everything is accepted. `ConversationStore.getChatQueue()` is now a plain read, so the Delete history busy check never settles a running turn's queue claim; the engine reconciles through the new `reconcileChatQueue()` port instead.
