---
"@enduragent/core": patch
"@enduragent/engine": patch
"@enduragent/i18n": patch
"@enduragent/desktop": patch
"cycling-coach": patch
---

User-facing: You can now pick Claude Sonnet 5.6, Claude Opus 5.6, Gemini Helium, MiniMax M4 and GLM-5.4 in Setup and Settings, and outdated models are gone from the lists.
User-facing: New ChatGPT sign-ins now start on GPT-6 Luna. If you used GPT-5.6 Sol or GPT-5.6 Luna with ChatGPT, the app moves you to GPT-6 Luna, because ChatGPT no longer offers them.
User-facing: The model lists no longer label a model as "recommended".

Bundled model catalog seed revision 13, matching the published catalog revision 13. New defaults: Anthropic `claude-sonnet-5-6`, ChatGPT sign-in and Codex agent `gpt-6-luna`, MiniMax `MiniMax-M4`, Z.ai `glm-5.4`. Saved configs that name `gpt-5.6-sol` or `gpt-5.6-luna` on ChatGPT sign-in, or `gpt-5.6-sol` on the Codex agent, load with `gpt-6-luna`. Every other id the list dropped is still served by its provider, so a saved choice is kept and Settings offers its successor. The published `gpt-6.3-astra` entry needs a compatibility profile this app does not install, so it is not offered.
