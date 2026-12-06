---
name: verify-desktop-chat-attachments-hydration
description: Formally verifies Desktop Chat attachment write ownership, AttachmentPanel busy controls, debounced draft clearing vs active submits, and timeline pagination/hydration lifecycle (reload, search windows, and the background loadNewer poll) against live TypeScript code using TLC. Use when modifying chat/controller.ts attachment/draft methods, failed-draft-save.ts, AttachmentPanel.tsx, Composer.tsx draft timers, chat/hydration.ts, or the loadNewer callers in page-wiring.ts and boot.ts.
---

# Verify Desktop Chat Attachments & Hydration

Models the implicit state machines governing attachment draft mutations, debounced composer draft persistence, and transcript page hydration against live TypeScript code.

- **Sync commit:** `6330ca8ee` (re-synced on 2026-12-06 after ADR-0093; previous sync `57b97da77`)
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

### Changed on purpose at `6330ca8ee`

- `AtMostOneHydrationRequestInFlight` became `AtMostOneCurrentHydrationRequestInFlight`. Old wording: "At most one readPage() transcript request runs at a time in the hydrator." New wording: "At most one current-generation readPage() timeline request runs at a time in the hydrator; an older-generation read may still be settling after reload()/loadWindow()." Evidence: `reload()` and `loadWindow()` in `hydration.ts` (`d0bda492d`, `11e4f8820`) clear `task` and start a new read while the old one is still in flight, and the test "reloads from the latest page and ignores a page still in flight" in `apps/desktop-renderer/tests/chat-hydration.test.ts` pins that behavior. The old read is now covered by `SupersededReadNeverPublishes`.

### Open findings at `6330ca8ee`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `AH-1` | `attachments-draft` | `AttachmentMutationsNeverOverlapSubmit` | `controller.ts` `submit()` calls `beginAttachmentWrite(false)`, leaving `attachmentBusyTokens` empty so remove/retry/select/native attachment mutations run concurrently with `enqueueChatMessage`. |
| `AH-2` | `attachments-draft` | `EnabledAttachmentActionNeverSilentlyDropped` | `AttachmentPanel.tsx` never disables Remove, Retry, Select Workout, or Choose File buttons while `surface.attachmentBusy` is true, so clicks are silently dropped by `mutateAttachment()` / `runNativeAttachmentAction()`. |
| `AH-3` | `attachments-draft` | `CompletingSubmitNeverWipesNewerTypedDraft` | `Composer.tsx` debounces `saveAttachmentDraftText` by 300ms without advancing `draftSaver.revision()`, so completing `/plan`, `/feedback`, or text-routed Plan Change submits see equal revision and overwrite newly typed draft text with `""`. |
| `AH-4` | `transcript-hydration` | `SyncLoadEarlierOnReadyStartsNextPage` | `hydration.ts` clears `task = undefined` inside `pending.finally()` after synchronous `applyPage() -> onChange(ready)`, so a synchronous `loadEarlier()` triggered on `status === "ready"` hits `task !== undefined` and silently returns the finished promise without fetching page 2. Reachable at `6330ca8ee`: `boot.ts` publishes the chat surface inside `flushSync`, so React runs `ChatView`'s fill `useEffect` synchronously inside `onChange(ready)`; on a page shorter than the view its `loadEarlier()` gets the finished task back. No test pins this. |
| `AH-5` | `transcript-hydration` | `AthleteLoadEarlierNeverLostToBackgroundPoll` | Introduced by `697d52b1b` (#1421). `loadNewer()` (Coach page opened, the 15 s timer, a coach-card answer, or a finished training sync in `boot.ts`) holds `task` without publishing "loading". An athlete `loadEarlier()` in that window gets the poll's task back. When the poll finds nothing new it publishes nothing, so no revision change re-runs `ChatView`'s fill effect: the timeline keeps showing "Loading earlier" with no older messages, and a timeline shorter than the view has no scroll to try again. |

### How the AH-5 reader recognizes a fix

`HydratorKeepsAthleteLoadsOutOfBackgroundPoll` turns TRUE if `load()` stops returning every in-flight `task`, if quiet `newer` loads stop sharing `task` or start publishing, if an empty poll page publishes, if `loadEarlier()` waits on or checks `task`, or if neither `startCoachCards()` nor `boot.ts`'s training-sync callback calls `loadNewer()` any more.

## Scope & Bounds

- Models a single draft composer surface, single attachment mutation slot, and up to 2 paginated transcript pages with one `restart-required` recovery boundary, one superseded read at a time, and one poll at a time.
- Not covered since ADR-0093: `loadLater()`, the poll's own `restart-required` path (it publishes a clear and reads the latest page like any other load), `loadNewer()`'s 8-page loop, how `ChatView` reacts to `change: "window"` after a search jump, and `dispose()` during a quiet poll (the model disposes only while loading; the code's `current()` check also covers the poll).
- Excludes native OS file picker dialogs, binary attachment preprocessing, and scroll-anchor pixel math.
- To visualize user flows or bug traces from these specs, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep models, code facts, and `references/coverage.json` in sync.
