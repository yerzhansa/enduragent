---
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
---

User-facing: Enduragent now opens straight on Coach. You can type, browse Calendar and Activity review, and set up your AI and rides from a card in the conversation.

ADR-0095 Slice 1. Deletes the full-screen setup gate; the language screen is the only gate. Setup status is checking, loaded or unavailable and never blocks the shell. The chat controller's single readiness check splits into "can type" (language picked) and "can drain" (setup loaded and an AI ready), so a message typed with no AI waits in the queue and sends once an AI connects. One selector (`coachSetupView`) decides the Setup card, the rides chip and the connection receipts. The Setup card's Coach AI row opens a picker (Claude Code when found, OpenRouter, ChatGPT, or an API key); Settings keeps its own setup panel, with placement-suffixed ids and drafts. First sync now starts when training data first connects.
