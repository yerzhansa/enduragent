---
"@enduragent/sync-intervals-icu": patch
"@enduragent/coach": patch
"@enduragent/desktop": patch
---

User-facing: A ride you typed into intervals.icu by hand, with only a time and a distance, no longer makes every sync stop with "Sync needs attention". Activity review shows that ride with its summary only, and the coach writes about it from that summary.

The bulk FIT lane no longer asks `download-fit-files` for a ride intervals.icu holds no file for: `source: "MANUAL"`, or a `file_type` that is present and null or empty. intervals.icu leaves such a ride out of the ZIP, and the missing entry failed the whole batch with `IncompleteBulkFitBatchError` on every sync, so the cursor never moved. A requested ride that is still missing from the ZIP, or that the one-file `fit-file` fallback answers 404, now keeps its summary and the cursor moves past it; a ZIP entry nobody asked for still fails the batch. Activity review's ride data no longer counts the two-sample time stream that every intervals.icu summary lands (the ride's start and end) as the ride's file, so a typed-in ride reads `typed-in` and writes its verdict from the summary, and a ride whose file never came reads `waiting`, as the A-rev-syncing board shows.
