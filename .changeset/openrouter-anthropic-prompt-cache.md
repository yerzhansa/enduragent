---
"@enduragent/engine": patch
"@enduragent/desktop": patch
"cycling-coach": patch
---

Anthropic models on the OpenRouter lane now get prompt-cache markers on the coach's instructions and the latest message, the same way Qwen models already did. Settings › Spending labels such a route as explicitly cached instead of "caching unavailable".

User-facing: With an Anthropic model through OpenRouter, the coach now reuses its cached instructions between steps, so each message costs less. Settings › Spending says "Explicit caching on this route." for that model.
