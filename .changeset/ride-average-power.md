---
"@enduragent/kernel": patch
"@enduragent/coach": patch
"@enduragent/desktop": patch
---

User-facing: Activity review shows a ride's average power from intervals.icu, and the coach's verdict now reads it. Before, average power always said "Not recorded", and a verdict could say no power was recorded for a ride with power.

The training-history reader took a ride's average power from `average_watts` and its energy from `kj`. intervals.icu's activities endpoint sends neither: it sends `icu_average_watts` and `icu_joules`. The reader now prefers `icu_average_watts` and `icu_joules / 1000`, and falls back to `average_watts` and `kj` for payloads that carry only those. `ActivitySchema` now declares `icu_average_watts` and `icu_joules`. The coach's training-history tool gets the same average power and energy.
