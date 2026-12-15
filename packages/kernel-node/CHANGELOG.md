# @enduragent/kernel-node

## 0.1.14

### Patch Changes

- Updated dependencies [8379036]
  - @enduragent/kernel@0.3.7

## 0.1.13

### Patch Changes

- Updated dependencies [4366fc1]
  - @enduragent/kernel@0.3.6

## 0.1.12

### Patch Changes

- Updated dependencies [d86d67a]
  - @enduragent/kernel@0.3.5

## 0.1.11

### Patch Changes

- Updated dependencies [823471e]
- Updated dependencies [aad7b39]
  - @enduragent/kernel@0.3.4

## 0.1.10

### Patch Changes

- Updated dependencies [da9ccd8]
- Updated dependencies [5f34b2b]
- Updated dependencies [697d52b]
- Updated dependencies [11e4f88]
- Updated dependencies [d0bda49]
- Updated dependencies [b7f362c]
- Updated dependencies [b3ac851]
  - @enduragent/kernel@0.3.3

## 0.1.9

### Patch Changes

- Updated dependencies [129aee6]
  - @enduragent/kernel@0.3.2

## 0.1.8

### Patch Changes

- fb19d93: User-facing: You can now chat with your coach and open Settings while ride files are importing. Before, a ride import that took longer than 30 seconds could make the chat say it couldn't reach the coach.

  A ride file import no longer holds the store lane while it reads and decodes its files. `importFiles` reads and decodes the files one at a time with the store lane free, then takes the lane back for the unchanged store work and reuses a decoded file only when its SHA-256 and the repair settings still match. The import keeps the window lane for its whole run, so syncs and other ride imports still wait for it.

## 0.1.7

### Patch Changes

- 3ee5d21: User-facing: A ride you delete on intervals.icu now disappears from the app, with its verdict and note, once a sync confirms it is gone; deleting many at once can take a few syncs, and the verdict and note stay in your saved data and export. A ride you typed in again shows once, a ride you moved to another date stays on that date, and rides older than 84 days stay.

  Each sync's reference capture lists intervals.icu activities for its 84-day window in one request. `inventoryActivityWindow` calls that list complete only when it is an array and every row carries an id. When it is complete, `capture.ts` calls `reconcileConfirmedWindow` as its last store step, after the import and the store transaction. It reads the stored intervals.icu records dated in the window (`session.local_date_key`) that the list no longer has (`missingFromUpstreamList`, `missingFromList`), and asks `GET /api/v1/activity/{id}` about at most `MAX_ACTIVITY_CHECKS` (8) of them (`activityChecks`, which starts at a record picked from a hash of the capture time, so records whose checks keep failing do not hold back the same others every sync); the rest wait for a later sync (`upstream_window_checks_deferred`). Only a 404 JSON answer `{"status":404,"error":"Activity <id> not found"}` for that same id counts as deleted. The reconcile (`reconcileUpstreamWindow`) takes those ids as an explicit `deletedExternalIds` set, and `planRetirement` retires only missing records in that set, with a row in the new `source_record_retirement` table (migration 045). There is no empty-list or mass-retirement guard: deleting every ride in the window, or most of it, leaves over one or more syncs. A 200 answer for that id keeps the record and imports the activity on its current date (`landPresentRides`); an answer that cannot be stored keeps the record on its old date (`upstream_window_moved_ride_not_stored`). Any other status or a 404 of another shape keeps that record for this sync and asking goes on with the next id; a 429, a request error, a timeout or the request budget keeps the record and stops asking (`upstream_window_retirement_unconfirmed`). The check reserves the 4 requests the analytics curves need before it asks, so it never starves `refreshCurves`. A reconcile that throws is caught (`upstream_window_reconcile_failed`, with the error name only): deleted rides stay for this sync, and the capture, its sidecars and its manifest still complete. Any import that carries a retired id (a capture list, a platform record from the history audit, or bulk FIT evidence for that id) deletes its retirement in that import's own rebuild; a local file with the same bytes is not such an answer. A reconcile that changes anything runs the global replan, which leaves retired records, and bulk FIT files whose every id is retired, out of the derived rows. Every rebuild and every import (`importArtifactsSettlingRides`) then settles ride state by candidate: live rides are placed first, and a ride whose key changed takes its verdict, note and plan match to its new key when no other ride keeps or claims it; a ride that left loses its file reads and plan match, so the planned workout can be matched again, and its verdict and note are kept aside in the new `parked_ride_review` table with its candidates, never deleted. A kept-aside note lands only on a key no live ride keeps or claims and that holds no rows, the latest kept-aside note first (`landingParkedReviews`), so it never hides the note on a ride intervals.icu still lists. A deleted ride's file uploaded again in the same sync takes its verdict and note. Every later rebuild honours the retirement table, and an import that carries a retired id, or a file with a retired file's bytes, takes the full rebuild. The global replan module is split into source rows, caches, orphan reports, cluster planning and materialize modules. The `verify-intervals-sync-model` skill gains a `RideRetirement` TLA+ model with ten rules.

- Updated dependencies [3913ace]
- Updated dependencies [0b75ad8]
- Updated dependencies [c5772a1]
- Updated dependencies [3ee5d21]
  - @enduragent/kernel@0.3.1

## 0.1.6

### Patch Changes

- e9a83f0: User-facing: This update includes security fixes and behind-the-scenes updates across the desktop app and coach.

  Consolidate Dependabot npm security patches and routine dependency updates, including `i18next` v26 and transitive runtime security fixes.

- d38521f: The coach drops the code that only the old Plan and Training pages and the old Chat planning flows used. That covers the legacy planning operations and lifecycle, the cycling draft builder, the planning request intake, the race outcome code and most of the race course code, the Training page's activity analysis, and the kernel repositories nothing reads any more. The RPC methods `getPlanState`, `executePlanTransition`, `createPlanningRequest`, `createWorkoutPlanningRequest`, `getPlanningRequest`, `retryPlanningRequest`, `resumePlanningRequests`, `getActivityAnalysis` and `plan.history` are gone, with the `coach.planProgress` notification and the PL-T and PL-S ids. `listPlanningRequests` stays as Chat's Plan creation read. Every table and migration stays.
- Updated dependencies [e9a83f0]
- Updated dependencies [d38521f]
- Updated dependencies [5b012df]
- Updated dependencies [8f35038]
  - @enduragent/kernel@0.3.0

## 0.1.5

### Patch Changes

- a94f8f2: `ride-plan-detail` now lines a ride up only with the laps from its original file, never with the laps in intervals.icu's generated FIT, which are intervals.icu's detected intervals rather than the athlete's lap presses. For a ride confirmed to a Plan workout with steps, the first read answers `reading` and downloads `GET /api/v1/activity/{id}/file` once in the background, with a 120 s budget for that one request. The download stops once the body passes 128 MiB, and an answer that isn't a 2xx is closed without reading its body. The file is read off the coach's thread, in a worker with a 256 MiB heap and 10 s to answer, and scanned in one pass for its laps only (FIT, TCX, gzipped or not). Only each lap's start, elapsed and timer seconds come back, and only they are kept, in the new `ride_file_read` and `ride_file_lap` tables (migration 041). The file is never stored.

  A file with one lap answers `one-lap`. These answer `no-laps`: a file with no laps, a GPX, a FIT or TCX that can't be read, and a file whose laps can't be stored. So do a file over 128 MiB, a file with more than 2,000 laps or nested more than 32 deep, a file whose lap starts go backwards, a UTF-16 file, a zip, a gzip that inflates with bytes after it, won't inflate or inflates past 128 MiB, a gzip of a gzip, an XML file whose DOCTYPE has an internal subset, and a file that runs the worker out of memory or past 10 s, which is logged as `ride_file_parse_out_of_memory` or `ride_file_parse_timed_out`. A FIT file counts as unreadable only when the FIT reader rejects the file itself, as with a bad CRC or header; when the reader throws instead, the read fails and is tried again. A ride intervals.icu has no original file for answers `no-file`, kept apart from a file with no laps in `ride_file_read.outcome`. None of these is asked for again.

  A failed download, an answer that isn't a ride file (an HTML page, an empty body, a JSON error, other XML or a gzip cut short), and any other error while reading the file answer `failed`. A lap start corrupted inside the file is read as it stands as long as the lap starts stay in order, so a lap's window can overlap the next lap's; this is accepted, since a download over HTTPS can't corrupt bytes. The request's new `open` field decides what happens next. A read with `open: false` answers `failed` and never downloads. A read with `open: true` downloads again and answers `reading`, unless the read failed less than 10 s ago. Every read answers `reading` while a download runs. The steps detail gains `lapsReadAtMs`. A ride whose laps came from the athlete's own imported FIT file keeps those stored laps, even when intervals.icu also has the ride. A ride with no intervals.icu record still uses its stored laps without the generated-FIT check. That path is unchanged and can't be reached yet. Nothing the athlete sees changes yet.

  For 4c-2: send `open: true` when Activity review opens a ride, and `open: false` while you poll a read that answers `reading`. Any poll interval works, because a poll never retries a failed read. For 4c-3: `lapsReadAtMs` is also set for a `no-laps` or `no-file` read, so "Written before this ride's laps arrived" must also check that the ride has laps.

- Updated dependencies [71a5e7d]
- Updated dependencies [df8343a]
- Updated dependencies [09a5e23]
- Updated dependencies [2efcf2b]
- Updated dependencies [7cba733]
- Updated dependencies [3436f66]
- Updated dependencies [8fb56b4]
- Updated dependencies [001b496]
- Updated dependencies [2a0d62e]
- Updated dependencies [60bd772]
- Updated dependencies [1949824]
- Updated dependencies [5de1cb7]
- Updated dependencies [a94f8f2]
  - @enduragent/kernel@0.2.0

## 0.1.4

### Patch Changes

- Updated dependencies [2fd6f2e]
  - @enduragent/kernel@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [d4be2cf]
- Updated dependencies [1e3c8f9]
- Updated dependencies [aae19b5]
  - @enduragent/kernel@0.1.3

## 0.1.2

### Patch Changes

- 2354437: User-facing: Attached PDFs are read in full up to the size limit instead of half, and the coach is told plainly when a document was cut.
- Updated dependencies [b30d963]
  - @enduragent/kernel@0.1.2

## 0.1.1

### Patch Changes

- 09c5ca3: Refresh runtime dependencies, including XML parser security fixes and desktop updater compatibility updates.

  User-facing: This update improves the safety of imported files and refreshes the libraries used for coaching and app updates.

- 68bf244: Read selected activity files during processing and traverse XML without recursion.

  User-facing: Importing a batch of activity files uses less memory. Deeply nested GPX and TCX files no longer interrupt the import with a stack error.

- 30ca87f: User-facing: Backups made before the Planning storage update now restore successfully when they contain a replaced Plan. Current backups continue to restore the replacement history safely.
- Updated dependencies [39902fa]
- Updated dependencies [09c5ca3]
- Updated dependencies [b2ddccb]
- Updated dependencies [b38ae00]
- Updated dependencies [66579e6]
- Updated dependencies [8c20aef]
- Updated dependencies [d6d960f]
- Updated dependencies [dc24ae3]
- Updated dependencies [2d09c46]
- Updated dependencies [68bf244]
- Updated dependencies [30ca87f]
- Updated dependencies [9ed12a5]
- Updated dependencies [9a9665f]
- Updated dependencies [c507634]
- Updated dependencies [e649a25]
- Updated dependencies [b02a1e8]
- Updated dependencies [b87174d]
- Updated dependencies [a52086c]
- Updated dependencies [6546ba5]
- Updated dependencies [2567965]
- Updated dependencies [a415177]
- Updated dependencies [4018b25]
- Updated dependencies [f65201d]
  - @enduragent/kernel@0.1.1

## 0.1.0

### Minor Changes

- 10c6d16: Add read-only local bundle projection for the Reference layer.

### Patch Changes

- a17fdef: Add the per-athlete store-home resolver (the one-athlete `store`/`archive`/`config`
  layout with an ENDURAGENT_HOME override) and an idempotent FTP-history seeder that
  maps legacy per-binary FTP history into cycling anchor rows, insert-if-absent by
  (sport, anchor type, effective date), and no-ops cleanly on the empty-on-real-install
  case.
- a6f259c: Add resumable incremental activity-history preparation and materialization while retaining the full Reference layer rebuild as an invariant oracle. Internal operator infrastructure; ships nothing to athletes.
- d36c593: Add the governed Reference layer sync composition root and share the existing Node writer lifecycle. Internal infrastructure; ships nothing to athletes.
- 180df32: Attribute coach store writer failures precisely: recognize write-lock contention across bundle copies by error name, and carry the underlying failure cause through the writer result onto the thrown error.
- e20ada6: Add the internal localhost daemon core, authenticated RPC projection, wall-clock scheduler, and safe newer-store refusal.
- 42c6efa: Decode FIT artifacts into deterministic local-store rows with content-derived
  keys, identity-preserving developer fields, aligned stream blobs,
  archive-first persistence, and byte-identical re-ingest verification.
- a2ac0c4: Reject unmanifested activity fixtures and validate canonical fixture metadata before activity bytes enter the repository.
- 111261c: Add deterministic dedup planning, authored confirmations, and stable import reporting.
- 4e996bc: Add the content-addressed raw-archive manager to the pure kernel and its Node
  host adapter: content-addressed artifact writes, gzipped canonical-JSON payload
  snapshots, quarantine routing for unparseable inputs, and a structurally
  never-delete, archive-first write surface behind the injected Crypto and
  FileSystem ports.
- 66fc866: Add the node:sqlite Storage-port driver, the pure repository-port layer
  (anchor-history insert-if-absent / read-current, raw_file and source_record
  upserts), and the INV-2 canonical ordered-logical-dump harness with an
  engine-stable float serializer.
- 0b73876: Add strict TCX/GPX fallback parsing, deterministic quarantine reasons, and
  quality-ranked whole-concern arbitration that preserves higher-quality data.
- 51cd022: Add macOS service installation, status, restart, and fail-closed service-owner arbitration for the internal enduragent executable.
- 00ee9f4: Persist per-source synchronization failures and keep mixed API and FIT activity presentations deterministic.
- 68821e7: Add immutable Reference capture sidecars with replayable endpoint evidence and exact live-fetch ordering. Private infrastructure; ships nothing to athletes.
- ded6067: Add opt-in repair-fixer settings with deterministic derived-state rebuilds. Internal infrastructure; ships nothing to athletes.
- edbc0a1: Release the writer lock cleanly after liveness probes or other peer connections.
- Updated dependencies [8ac6eec]
- Updated dependencies [a6f259c]
- Updated dependencies [ec24061]
- Updated dependencies [5428c22]
- Updated dependencies [0ab935f]
- Updated dependencies [42c6efa]
- Updated dependencies [517a34f]
- Updated dependencies [c122f29]
- Updated dependencies [111261c]
- Updated dependencies [4e996bc]
- Updated dependencies [66fc866]
- Updated dependencies [b8a8ef0]
- Updated dependencies [0b73876]
- Updated dependencies [00ee9f4]
- Updated dependencies [68821e7]
- Updated dependencies [10c6d16]
- Updated dependencies [9a7961c]
- Updated dependencies [ded6067]
- Updated dependencies [336462d]
- Updated dependencies [fd9cd3a]
  - @enduragent/kernel@0.1.0
