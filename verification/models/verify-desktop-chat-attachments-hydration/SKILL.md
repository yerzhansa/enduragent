---
name: verify-desktop-chat-attachments-hydration
description: Formally verifies Desktop Chat attachment write ownership, AttachmentPanel busy controls, debounced draft clearing vs active submits, and timeline pagination/hydration lifecycle (reload, search windows, and the background loadNewer poll) against live TypeScript code using TLC. Use when modifying chat/controller.ts attachment/draft methods, failed-draft-save.ts, AttachmentPanel.tsx, Composer.tsx draft timers, chat/hydration.ts, or the loadNewer callers in page-wiring.ts and boot.ts.
---

# Verify Desktop Chat Attachments & Hydration

Models the implicit state machines governing attachment draft mutations, debounced composer draft persistence, and transcript page hydration against live TypeScript code.

- **Sync commit:** `14305b9d5` (re-synced on 2026-12-09 after ADR-0095 Slice 1 (`68b8693a9`), PR #1489 (`c14b8dfe5`), and Slice 1 readiness gates (`14305b9d5`): `controller.ts` `start()` and `submit()` switched from `!canChat()` to `!canType()` while `boot.ts` calls `start()` on `canType` and `resume()` on `setupReady`/`canDrain`; attachments, draft text saves, and transcript hydration intentionally operate under `canType() && !canDrain()`, preserving every holding guard and leaving `AH-1`..`AH-3` open; previous sync `8d65332e9`, re-synced on 2026-12-08 after the chat QA S2 polish rewrote `AdmissionFailure` and the workout-row hover class in `ReadyPreview`; previous sync `d726c25c0`, re-synced after `loadNewer()` started publishing change `"newer"`; previous sync `de72e51bf`, AH-4 and AH-5 fixed at `4c238e19f`; previous sync `6330ca8ee`, ADR-0093)
- **Models:**
  - `attachments-draft` ([AttachmentsAndDraft.tla](model/attachments-draft/AttachmentsAndDraft.tla)) — `beginAttachmentWrite` busy ownership during `submit()`, `AttachmentPanel` button disabling, 300ms debounced draft saves vs completing `/plan` / `/feedback` / plan-change submits, stale refresh revision guards, and reconnect retry gating.
  - `transcript-hydration` ([TranscriptHydration.tla](model/transcript-hydration/TranscriptHydration.tla)) — the ADR-0093 timeline hydrator: single-flight `load()`, `restart-required` change `clear` + one latest-anchor recovery read, disposal gating, generation superseding by `reload()` / `loadWindow()`, the quiet `loadNewer()` poll that `page-wiring.ts` `startCoachCards()` runs on opening the Coach page, every 15 s and after a coach-card answer, and `boot.ts` runs after each training sync, and synchronous `loadEarlier()` during `onChange("ready")`.

## Run

```bash
node verification/models/verify-desktop-chat-attachments-hydration/scripts/check.ts
```

Optional flags:

- `--model attachments-draft` or `--model transcript-hydration` — run one model.
- `--trace <RuleName>` — print the shortest TLC counterexample for a rule.
- `--confirm` — re-verify all models, witnesses, and broken variants, and update `references/coverage.json`.

## Rules

### Holding (regression guards)

| Model | Rule | What it guarantees |
| --- | --- | --- |
| `attachments-draft` | `StaleAttachmentRefreshNeverOverwritesNewerWrite` | Out-of-order `getChatAttachmentComposer` refreshes cannot overwrite newer attachment writes. |
| `attachments-draft` | `ReconnectRetryNeverClobbersActiveSubmit` | WebSocket reconnect draft-save retries are blocked while `activeSubmits > 0`. |
| `transcript-hydration` | `AtMostOneCurrentHydrationRequestInFlight` | Single-flight guard prevents concurrent current-generation `readPage()` calls. An older-generation read may still settle after `reload()` / `loadWindow()`. |
| `transcript-hydration` | `SupersededReadNeverPublishes` | A read started before `reload()` / `loadWindow()` never publishes or fails: `current()` compares `loadGeneration` with `generation`. |
| `transcript-hydration` | `RestartRequiredNeverLoopsOrKeepsStaleTurns` | `restart-required` publishes change `clear`, reads the latest anchor once, and calls `fail(LATEST)` if that read is restart-required again. |
| `transcript-hydration` | `DisposedHydratorNeverPublishes` | Disposed hydrators never publish snapshots when an in-flight `readPage()` settles. |
| `transcript-hydration` | `SyncLoadEarlierOnReadyStartsNextPage` | A `loadEarlier()` made inside `onChange(ready)` (`ChatView`'s fill effect under `boot.ts`'s `flushSync`) reads the next page: `load()` frees `task` through `release()` before every final publish. |
| `transcript-hydration` | `AthleteLoadEarlierNeverLostToBackgroundPoll` | An athlete `loadEarlier()` made while the quiet `loadNewer()` poll holds `task` waits for the poll, then reads the older page, unless `reload()` / `loadWindow()` replaced the timeline meanwhile. |

### Changed on purpose at `6330ca8ee`

- `AtMostOneHydrationRequestInFlight` became `AtMostOneCurrentHydrationRequestInFlight`. Old wording: "At most one readPage() transcript request runs at a time in the hydrator." New wording: "At most one current-generation readPage() timeline request runs at a time in the hydrator; an older-generation read may still be settling after reload()/loadWindow()." Evidence: `reload()` and `loadWindow()` in `hydration.ts` (`d0bda492d`, `11e4f8820`) clear `task` and start a new read while the old one is still in flight, and the test "reloads from the latest page and ignores a page still in flight" in `apps/desktop-renderer/tests/chat-hydration.test.ts` pins that behavior. The old read is now covered by `SupersededReadNeverPublishes`.

### Fixed at `4c238e19f`

- `AH-4` (`SyncLoadEarlierOnReadyStartsNextPage`): `hydration.ts` `load()` used to clear `task` only in `pending.finally()`, after `applyPage() -> onChange(ready)` had already run. `ChatView`'s fill effect runs inside that `onChange` (React flushes sync-lane effects inside `boot.ts`'s `flushSync`), so its `loadEarlier()` got the finished task back. `load()` now calls `release()` right before each final publish (`applyPage`, the recovery result, and `fail` in the catch), and keeps `task` through the intermediate restart-required `clear`. Red then green: "fills a first page shorter than the view with the page before it" in `apps/desktop-renderer/tests/chat-timeline-earlier-pages.test.tsx` (real controller, real hydrator, React 19 `ChatView` through the `flushSync` chat adapter) and "starts the earlier page when the ready publish asks for it" in `chat-hydration.test.ts`.
- `AH-5` (`AthleteLoadEarlierNeverLostToBackgroundPoll`): the quiet `loadNewer()` poll shared `task` with athlete loads, so an athlete `loadEarlier()` during the poll got the poll's task back, and an empty poll published nothing to retry it. `load()` now marks the poll's task (`polling = quiet`), and `loadEarlier()` waits while the poll holds `task`, drops the request if `reload()` / `loadWindow()` changed the generation, then reads. Red then green: "reads the earlier page the athlete scrolled to while the Coach poll is reading" (`chat-timeline-earlier-pages.test.tsx`), plus "reads the earlier page asked for while the quiet poll reads newer entries" and "reads the earlier page after a poll that reads several newer pages" in `chat-hydration.test.ts`. "drops an earlier page asked for during the poll once a reload replaces the timeline" pins the generation check.

### Open findings at `14305b9d5`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `AH-1` | `attachments-draft` | `AttachmentMutationsNeverOverlapSubmit` | `controller.ts` `submit()` calls `beginAttachmentWrite(false)`, leaving `attachmentBusyTokens` empty so remove/retry/select/native attachment mutations run concurrently with `enqueueChatMessage`. |
| `AH-2` | `attachments-draft` | `EnabledAttachmentActionNeverSilentlyDropped` | `AttachmentPanel.tsx` never disables Remove, Retry, Select Workout, or Choose File buttons while `surface.attachmentBusy` is true, so clicks are silently dropped by `mutateAttachment()` / `runNativeAttachmentAction()`. |
| `AH-3` | `attachments-draft` | `CompletingSubmitNeverWipesNewerTypedDraft` | `Composer.tsx` debounces `saveAttachmentDraftText` by 300ms without advancing `draftSaver.revision()`, so completing `/plan`, `/feedback`, or text-routed Plan Change submits see equal revision and overwrite newly typed draft text with `""`. |

### How the AH-4 and AH-5 readers recognize the fix

- `HydratorClearsTaskBeforePublishingReady` is TRUE only when `load()` defines `release()` (clears `task` only while it is still this load's `pending`), calls it right before `applyPage(page, ...)`, before the recovery result (`fail(LATEST)` / `applyPage(newest, ...)`) and first thing in the catch before `fail(failureRequest)`, publishes the restart-required `clear` with no `release()` before it, and passes `release` to `pending.finally()`.
- `HydratorKeepsAthleteLoadsOutOfBackgroundPoll` is TRUE only when `load()` sets `polling = quiet` right after `task = pending` and `release()` clears it, and `loadEarlier()` captures `startGeneration`, waits with `while (task !== undefined && polling) await task`, checks `generation !== startGeneration` after the wait, and reads the `before` page after that check.
- Both rules are regression guards now: a reader that turns FALSE fails `check.ts` as a regression.

## Scope & Bounds

- Models a single draft composer surface, single attachment mutation slot, and up to 2 paginated transcript pages with one `restart-required` recovery boundary, one superseded read at a time, and one poll at a time.
- Launch & submission readiness scope (ADR-0095 Slice 1): `controller.ts` `start()` and `submit()` gate on `canType()` (language gate done) rather than `canDrain()`/`setupReady` (AI provider ready), and `boot.ts` runs `start()` when `canType` becomes true and `resume()` when `setupReady` becomes true. Attachments, draft persistence, and transcript hydration intentionally run under `canType() && !canDrain()`; single-flight `probeTask`, `hydrator.load()`, and attachment surface revision/generation guards preserve every modeled invariant across both launch and AI-ready `resume()`.
- Not covered since ADR-0093: `loadLater()`, the poll's own `restart-required` path (it publishes a clear and reads the latest page like any other load), `loadNewer()`'s 8-page loop (the unit test "reads the earlier page after a poll that reads several newer pages" covers an athlete load waiting through it), how `ChatView` reacts to `change: "window"` after a search jump, and `dispose()` during a quiet poll (the model disposes only while loading; the code's `current()` check also covers the poll).
- Excludes native OS file picker dialogs, binary attachment preprocessing, and scroll-anchor pixel math.
- To visualize user flows or bug traces from these specs, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep models, code facts, and `references/coverage.json` in sync.
