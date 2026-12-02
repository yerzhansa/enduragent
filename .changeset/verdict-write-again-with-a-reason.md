---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/coach": patch
"@enduragent/engine": patch
"@enduragent/i18n": patch
---

User-facing: On Activity review, the coach's verdict no longer counts its replies. Its meta line now says when it was written and what from, for example "Written Wed 7 Jan, 10:22 AM, from your ride file, your Plan and your note". Write again shows only next to a reason the verdict is out of date: your note is newer than it, it was written without your note, before the ride's laps or file arrived, or before you matched the ride to another workout or to Extra. Its label now says it uses your model once, and the reason next to it is darker amber, so it is easier to read in light mode. New verdicts are at most three sentences: a judgement against the Plan (or your recent weeks when the ride has no Plan), no repeat of numbers the table already shows unless they are compared, and one thing to do in the next one to two days.

The meta line's trigger phrases ("when you first opened this ride", "when you asked again"), the `· N coach replies · kept` suffix and the `Write again · N replies` button on every kept verdict are gone (`activity.review.verdict.{meta,metaNoPlan,metaNoPlanOn,before.*,from.*,written.*,replies_*,writeAgain_*,lapsArrived,fileArrived}` removed; `writtenOn`, `source.*`, `reason.*` and `writeAgain` added in all 17 catalogs). The out-of-date line picks one reason, the note first, then the verdict's marker. Its text uses a new renderer theme colour, `text-warn-ink` (`color-mix(in srgb, var(--warn) 75%, var(--ink))`, in `src/theme/application.css` until `@enduragent/ui` ships `--warn-ink`): 5.51:1 on the card in light (`--warn` alone is 3.78:1, under WCAG AA for 12 px text) and 8.73:1 in dark. The verdict prompt (`coachTextPrompt` in `@enduragent/engine`) asks for at most three sentences, a judgement first, no restated table numbers and a closing instruction for the next one to two days. For a ride with no Plan or outside the Plan, the verdict facts now carry `recentWeeks`: the four weeks before the ride, each with its rides, total duration and total load.
