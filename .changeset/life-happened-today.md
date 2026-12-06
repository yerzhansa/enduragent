---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/sport-cycling": patch
"@enduragent/engine": patch
"@enduragent/kernel": patch
"@enduragent/i18n": patch
---

User-facing: Today's workout on the Calendar has Life happened: cut it to 45 minutes, skip it, or say you are tired or sick and keep the next days easy until you feel better. Each change goes to intervals.icu at once and has one-tap Undo, and Main Chat shows a one-line receipt for it.

ADR-0094 slice 4. Tapping today's Active Plan workout opens the Life happened popover (Workout details opens the sheet the card opened before). A tap applies through the `plan.calendar` `life-happened` action; a workout edited in intervals.icu asks first and approves with replace-edits. Keep it easy and I feel better go through `plan_change.preview` and `plan_change.apply`. New usage events `life_happened_applied`, `life_happened_undone` and `keep_it_easy_decided` are listed in Settings › Privacy and in the privacy guide.
