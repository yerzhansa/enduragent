---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: In Coach chat, the "Response stopped" notice now sits right above the message box, its button says Dismiss, and Plan Change notices go away once you send your next message. The attached-file list no longer covers the conversation, "Jump to latest" no longer hides messages, and Coach shows one "Open Calendar" button.

The renderer moves the chat `Notice` from the pinned row into `.composer-wrap`, gates `PlanChangeNotice` in `ChatView` until the next sent or queued athlete message (the paused notice stays), caps `.composer-adjacent` at `min(40vh, 320px)`, centres the Jump to latest pill on the composer border, removes the Training context panel's duplicate Open Calendar button, makes the compact context drawer one full-height `surface-2` surface, and returns focus to Delete history… when its dialog closes.
