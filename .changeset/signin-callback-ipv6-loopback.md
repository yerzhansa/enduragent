---
"@enduragent/desktop": patch
"cycling-coach": patch
---

ChatGPT and OpenRouter sign-ins send the browser back to `localhost`, but the app listened on `127.0.0.1` only, so a browser that resolved `localhost` to the IPv6 loopback address never reached it. The app now listens on both loopback addresses for those two sign-ins.

User-facing: ChatGPT and OpenRouter sign-in now finishes when your browser reaches the app over IPv6.
