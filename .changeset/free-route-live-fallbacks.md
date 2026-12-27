---
"@enduragent/desktop": patch
"cycling-coach": patch
---

fix(core): fall back to free models that are answering when OpenRouter's free router fails

User-facing: The free OpenRouter model now fails less often, because its backup models are ones that currently answer.
