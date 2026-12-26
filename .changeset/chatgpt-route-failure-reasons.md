---
"@enduragent/desktop": patch
---

When ChatGPT refuses a reply, the app now records why. A rejected model is reported as an unavailable model, a plan without access as a plan problem, and a missing sign-in as signed out. The local log keeps the HTTP status and the error code of each refusal, and never the message or the sign-in token.

User-facing: If ChatGPT can't use the chosen model, or the ChatGPT sign-in is missing, the app now says so instead of "The coach couldn't respond."
