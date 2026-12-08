---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Calendar side panels no longer cover Friday to Sunday; they sit beside your week, or fill the page on narrow windows.

Chat QA #19. The Approve, Workout, Changed in intervals.icu, Plan details and Set FTP sheets dock beside the week grid when the Calendar page is wide enough (container query on the page), and cover the page below that width. The week grid scrolls sideways inside its region with a sticky Training Week column and an edge fade, and keeps the opened workout in view.
