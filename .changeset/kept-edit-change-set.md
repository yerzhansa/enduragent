---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/i18n": minor
---

User-facing: When a Plan Change in Chat would change a workout you edited in intervals.icu and kept, the card now says "Replaces your intervals.icu edit" and what you did, and you can approve it all or approve the rest and keep your own version. A Plan Change shown before you kept an edit now updates itself and says so, instead of being discarded.

`plan.list` marks each row of a pending coach Plan Change whose workout's intervals.icu copy is athlete-owned or deleted by the athlete (`keptEdit`: the copy's basis hash, what the athlete did, the intervals.icu `updated` stamp, and whether a Keep updated the change). A new `plan.calendar` action, `approve-change`, re-previews the change with the athlete's choice recorded as an `intervals-edits` premise: `replace-edits` applies it as shown, and `keep-edits` puts the kept rows back to the Plan's version and applies the rest. It returns `change-updated` when the shown rows no longer match. `plan_change.apply` refuses a coach change over a kept edit with `stale-version` unless that premise names the row with its current basis, and writes nothing to the copy. After the apply succeeds, `approve-change` hands each replaced copy back to the Plan, so the drain sends the coach's version or creates a deleted one again. It skips a copy that changed since the Approve read it. When the apply fails, the edit stays kept. Keeping an edit while a limit or event change is pending re-proposes that change with the request text and a `kept-edit-update` premise, and the change it replaces is left out of `plan.list`. The Chat card shows the mark on the row, one line per marked row under the list, and "Approve {n} changes", "Approve, keep my {day}" (or "{n} edits") and Cancel. Calendar operations now take the Plan Change operations object instead of a lone `applyChange`.
