---
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/core": minor
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
---

User-facing: When your OpenRouter account has no credits, or your credits run out, Coach offers OpenRouter's free model and keeps your message waiting until you choose.
User-facing: After you choose the free model, a quiet note says so and offers Add credits; if OpenRouter's privacy settings block free models, Coach says how to allow them.

ADR-0095 Slice 5. `decideOpenRouterFreeRoute` now offers the free model to a paid account whose credits ran out (Option A) and takes the stored consent with the credit status it was given under, so only a never-paid account buying credits ends it. Main stores that consent per OpenRouter key (a key fingerprint in `openrouter-free-route.json` in the app's user data), forgets it on a new key, a disconnect, or a return from the credits page for an account that had paid before, and sends a non-persisted `free_route` flag on every runtime configuration. The daemon routes the chat, summary and memory models through `openrouter/free` only while that flag is set, which also changes the AI access fingerprint so a held billing message is released. The renderer re-reads the credit status at start and on every window focus while OpenRouter is the active AI. `free_model_offered` and `free_model_used` now have emitters.
