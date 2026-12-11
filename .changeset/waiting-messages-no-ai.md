---
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/core": minor
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/engine": minor
---

User-facing: A message you send before choosing an AI now waits in Coach with a note, and sends by itself once you connect an AI.
User-facing: While the coach writes, Coach now says "Coach is replying…".

ADR-0095 Slice 3. The daemon chat queue gets a typed `no-ai` hold (queue file v3, reads v2), refuses to claim or call a model while no AI is saved, and clears the hold and sends once an AI is configured. `message_sent` moves from the renderer's enqueue tap to the daemon, fired once per queued message at its first accepted turn and recorded as `sentRecorded` so Retry and restart never count it twice. The Coach timeline shows the waiting message with a local ai-needed card (Boards 3, 3b, 3c), and the Setup card's Coach AI row points to it so there is one place to choose an AI.
