---
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/core": minor
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/engine": minor
---

User-facing: When your AI key is rejected, has no credit, or can't use the chosen model, Coach says which and how to fix it, and keeps your message waiting.
User-facing: The waiting message sends by itself once you switch AI or edit the key, also after you restart the app.

ADR-0095 Slice 4. An auth, billing or model failure on a turn the model never accepted releases the queue claim and stores an `ai-failed` hold (error kind, provider, and a fingerprint of the AI access) on the chat queue file, instead of `retryRequired`. The hold clears when the access fingerprint changes, turns into `no-ai` when the AI is disconnected, and a billing hold is rechecked once when the athlete returns from adding credit. The classifier maps a provider's model 404, Anthropic's low-credit 400 and `insufficient_quota` to the right kind. `coach_reply_finished` gains `error_kind` on failed replies.
