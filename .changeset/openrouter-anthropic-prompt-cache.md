---
"@enduragent/engine": patch
"cycling-coach": patch
---

Anthropic models on the OpenRouter lane now get prompt-cache markers on the coach's instructions and the latest message, the same way Qwen models already did.

User-facing: With an Anthropic model through OpenRouter, the coach now reuses its saved instructions, so most replies cost less.
