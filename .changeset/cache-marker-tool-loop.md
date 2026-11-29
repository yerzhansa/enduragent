---
"@enduragent/engine": patch
"cycling-coach": patch
---

On routes with explicit prompt-cache markers (direct Anthropic, and OpenRouter `anthropic/` and `qwen/` models), the message marker now moves to the newest message on every step of a tool loop, so tool calls and results from earlier steps are read from the cache. A tool message with several results gets one marker, keeping each request within four markers.

User-facing: When the coach looks things up before answering, each extra step now costs less on Anthropic and Qwen models.
