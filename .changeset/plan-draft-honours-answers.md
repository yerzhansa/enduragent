---
"@enduragent/desktop": patch
"@enduragent/sport-cycling": patch
---

User-facing: A new Plan's Draft now follows your answers. It uses the days you can ride, stays within your weekly hours, builds your long ride up to your longest ride, adds easier weeks, eases off before your race and plans nothing after race day.

`buildCreationDraft` filled every week with the same three 45, 60 and 100 minute templates, whatever the athlete answered. It now asks `plan-builder.ts` for the week-by-week periodization (`periodizedWeeks`: the skeleton's phases and volume multipliers, plus build/recovery weeks at the experience ratio and a one-week race taper) and shapes each week in `creation-week-sessions.ts`: the long ride on the longest available day, scaled to the longest-ride answer; hard sessions on days away from it; the rest spread over the remaining usable days; every week within the weekly hours. A week has at most 5 rides, never more than the days available, so a Supporting Event can still be added on any day. The FTP test takes its day first and counts as one of the week's hard sessions. Race week and flexible taper weeks keep sessions to 45 minutes or less with no long ride, and no day on or after the race gets a session besides the race. The Draft's `builderVersion` is now 5.
