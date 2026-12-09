---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: You can now remove queued messages in Coach before connecting an AI.

`QueuedMessages` gated the Remove button on `setupReady` instead of `canType`, leaving queued messages unremovable before AI setup completed and racing initial setup settlement in `chat-queue-relaunch.integration.test.ts`.
