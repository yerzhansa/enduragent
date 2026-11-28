---
"@enduragent/engine": minor
"@enduragent/core": minor
"@enduragent/coach": patch
"cycling-coach": minor
---

User-facing: If you use OpenRouter, you can now list backup models in your config file. When your main model fails, OpenRouter answers with the next model on the list, and your spending shows the model that actually answered.

`llm.fallback_models` in `config.yaml` is an ordered list of OpenRouter model ids. It is read only while `llm.provider` is `openrouter` and is sent as the OpenRouter `models` request field, with `model` still first. The usage ledger's `model` on a generation row is the model that answered the last step. When that differs from the configured model, the row keeps OpenRouter's reported cost and drops the catalog estimate for the configured model. The model call span keeps `gen_ai.request.model` and adds `gen_ai.response.model`. The runtime config's strict field check accepts `fallbackModels` and rejects it on other providers or when it is not a list of non-empty ids.
