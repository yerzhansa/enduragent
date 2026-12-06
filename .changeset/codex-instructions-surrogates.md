---
"cycling-coach": patch
"@enduragent/desktop": patch
"@enduragent/engine": patch
---

User-facing: With ChatGPT sign-in, a cut-off emoji in the coach's notes is now cleaned up before it reaches ChatGPT, as it already was in your messages.

Fixes F4 from the ADR-0093 verification. `buildRequestBody` now runs `body.instructions` through `sanitizeSurrogates`, the same cleaning user, assistant and tool text already get. This covers the base system prompt and the system messages `withSystemMessagesInInstructions` folds into it.
