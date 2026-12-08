---
"@enduragent/coach-contract": patch
"@enduragent/core": patch
"@enduragent/engine": patch
"@enduragent/desktop-renderer": patch
---

Adds the headless base for OpenRouter's free models, with nothing wired into model selection or the screen yet. A model id of `openrouter/free` or ending in `:free` resolves to a zero-rate catalog profile with curated free fallbacks and free compaction, stays out of the model selector, and records a zero cost in the usage ledger. `decideOpenRouterFreeRoute` offers the free route to a never-paid OpenRouter account and returns to paid once credits exist. OpenRouter's data-policy 404 becomes the `free_data_policy` failure and the `openrouter-free-data-policy` turn error kind, is not retried, and carries `OPENROUTER_PRIVACY_SETTINGS_URL` in core's classifier. `pnpm eval:coach:free` runs the issue #394 RestOrTrain messages on free models only.
