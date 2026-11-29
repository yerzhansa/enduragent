---
"@enduragent/coach": patch
"@enduragent/desktop": patch
---

The spend meter labels an OpenRouter `anthropic/` route as explicitly cached, because the engine now sends cache markers on it.

User-facing: With an Anthropic model through OpenRouter, most replies now cost less, and Settings › Spending says "Explicit caching on this route." for that model.
