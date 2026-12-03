---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: While the coach works on a message you sent in Chat, the message now shows once, in the conversation. Before, it could also stay under "Queued messages" with a Remove button until the coach started answering.

The drain's `submit` now carries the queue ids it is sending, and the Chat adapter hides those ids from the strip while that turn is streaming. A refused, failed or stopped send ends streaming, so the message shows under Queued messages again exactly as before. The queue itself still drops the item only on `turn-start`.
