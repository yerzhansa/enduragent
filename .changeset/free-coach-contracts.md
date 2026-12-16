---
"@enduragent/coach-contract": patch
"@enduragent/core": patch
"@enduragent/engine": patch
"@enduragent/coach": patch
"@enduragent/i18n": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

Adds the base for Free Coach, an optional AI lane with free starter credits for Google sign-in, with nothing wired into the screen yet. The provider value `enduragent-free` is valid in every provider list, the saved chat queue and the usage events; the Free Coach record, view, chat action and change have contracts; core has a client for the Credits service's catalog, grant and erase routes; the engine sends Free Coach turns to OpenRouter with zero data retention, no data collection, the lowest price and a capped reply size; the usage catalog has the five Free Coach events; and the coach process lets the window send only the Free Coach focus event.
