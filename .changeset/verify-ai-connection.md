---
"@enduragent/desktop": patch
"cycling-coach": patch
---

Check that a newly connected AI answers. After a key, sign-in or model change the app sends one tiny test message (no athlete data) and shows the result on the AI row in Settings and in Chat: works, key rejected, no credit, model not available, not answering or can't be reached. A rejected key, missing credit or unavailable model is shown before the first message, and messages wait until it is fixed. Provider errors with status 400 or 404, and errors sent inside a successful response, are now read for what they say (key, credit, model or a refused request) instead of ending as an unexplained failure.

User-facing: Enduragent now checks that your AI answers as soon as you connect it, and tells you if the key, credit or model is the problem.
User-facing: When a reply fails, the notice now says why and offers the fix, such as choosing another AI, instead of only Retry.
