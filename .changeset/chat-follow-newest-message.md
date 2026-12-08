---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Coach chat now scrolls new coach cards and your sent messages into view, and stays at the newest message after you visit another page.

The timeline hydrator's background `loadNewer()` poll now publishes change `"newer"` instead of `"append"`, so the scroll anchor follows it while the athlete is at the bottom. The anchor remembers whether the athlete follows the newest message across hidden views, snaps to the bottom when the athlete sends a message, keeps the bottom in view when the composer grows, and anchors prepends to real timeline rows.
