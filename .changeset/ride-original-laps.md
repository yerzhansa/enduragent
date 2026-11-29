---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/core": patch
"@enduragent/engine": minor
"@enduragent/kernel": minor
---

`ride-plan-detail` now lines a ride up only with the laps from its original file, never with the laps in intervals.icu's generated FIT, which are intervals.icu's detected intervals rather than the athlete's lap presses. For a ride confirmed to a Plan workout with steps, the first read answers `reading` and downloads `GET /api/v1/activity/{id}/file` once in the background, with a 120 s budget for that one request. The download stops once the body passes 128 MiB. The file is scanned in one pass for its laps only (FIT, TCX, gzipped or not), and only each lap's start, elapsed and timer seconds are kept, in the new `ride_file_read` and `ride_file_lap` tables (migration 041). The file is never stored.

A file with one lap answers `one-lap`. These answer `no-laps`: a file with no laps, a GPX, a FIT or TCX that can't be read, and a file whose laps can't be stored. So do a file over 128 MiB, a file with more than 2,000 laps or nested more than 32 deep, a file whose lap starts go backwards, a UTF-16 file, a zip, a gzip that inflates with bytes after it or won't inflate, a gzip of a gzip, and an XML file whose DOCTYPE has an internal subset. A ride intervals.icu has no original file for answers `no-file`, kept apart from a file with no laps in `ride_file_read.outcome`. None of these is asked for again.

A failed download, and an answer that isn't a ride file (an HTML page, an empty body, a JSON error, other XML or a gzip cut short), answer `failed`. The request's new `open` field decides what happens next. A read with `open: false` answers `failed` and never downloads. A read with `open: true` downloads again and answers `reading`, unless the read failed less than 10 s ago. Every read answers `reading` while a download runs. The steps detail gains `lapsReadAtMs`. A ride whose laps came from the athlete's own imported FIT file keeps those stored laps, even when intervals.icu also has the ride. A ride with no intervals.icu record still uses its stored laps without the generated-FIT check. That path is unchanged and can't be reached yet. Nothing the athlete sees changes yet.

For 4c-2: send `open: true` when Activity review opens a ride, and `open: false` while you poll a read that answers `reading`. Any poll interval works, because a poll never retries a failed read. For 4c-3: `lapsReadAtMs` is also set for a `no-laps` or `no-file` read, so "Written before this ride's laps arrived" must also check that the ride has laps.
