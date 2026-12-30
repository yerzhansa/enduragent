---
"@enduragent/desktop": patch
---

fix(coach): never wait for a running reply while holding the store lane, so a settings swap at the app start or a later try of it cannot block Chat

User-facing: A message sent right after the app opens now gets a reply that ends. Before, Stop could stay on and hold back every later message until you quit the app.
