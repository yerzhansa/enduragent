---
"@enduragent/desktop": patch
---

Stop the frame of an open list from animating its height. With Reduce Motion on, the UI kit gives every element a transition of 0.01 ms, so the list measured its old height and kept its scroll arrow over the last row.

User-facing: With Reduce Motion on, the scroll arrow in a list no longer stays over the last choice.
