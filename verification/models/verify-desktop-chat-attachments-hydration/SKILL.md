---
name: verify-desktop-chat-attachments-hydration
description: Formally verifies Desktop Chat attachment write ownership, AttachmentPanel busy controls, debounced draft clearing vs active submits, and timeline pagination/hydration lifecycle (including reload() and jump-to-date loadWindow() superseding a page in flight) against live TypeScript code using TLC. Use when modifying chat/controller.ts attachment/draft methods, failed-draft-save.ts, AttachmentPanel.tsx, Composer.tsx draft timers, or chat/hydration.ts.
---

# Verify Desktop Chat Attachments & Hydration

Models the implicit state machines governing attachment draft mutations, debounced composer draft persistence, and transcript page hydration against live TypeScript code.

- **Sync commit:** `57b97da77`
- **Models:**
  - `attachments-draft` ([AttachmentsAndDraft.tla](model/attachments-draft/AttachmentsAndDraft.tla)) — `beginAttachmentWrite` busy ownership during `submit()`, `AttachmentPanel` button disabling, 300ms debounced draft saves vs completing `/plan` / `/feedback` / plan-change submits, stale refresh revision guards, and reconnect retry gating.
  - `transcript-hydration` ([TranscriptHydration.tla](model/transcript-hydration/TranscriptHydration.tla)) — single-flight `readPage` for the current generation, `restart-required` clear + single `LATEST` retry cap, disposal gating, `reload()` / `loadWindow()` superseding a `readPage` in flight (generation guard), and synchronous `loadEarlier()` during `onChange("ready")`. `loadLater()`, `loadNewer()`, and `retry()` go through the same `load()` guard.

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
| `transcript-hydration` | `AtMostOneHydrationRequestInFlight` | The `task` guard allows at most one current-generation `readPage()`; `reload()` and `loadWindow()` may leave a superseded one pending. |
| `transcript-hydration` | `RestartRequiredNeverLoopsOrKeepsStaleTurns` | `restart-required` publishes an empty `clear` snapshot and retries once with the `LATEST` anchor before failing. |
| `transcript-hydration` | `DisposedHydratorNeverPublishes` | Disposed hydrators never publish snapshots when an in-flight `readPage()` settles. |
| `transcript-hydration` | `SupersededLoadNeverPublishes` | A `readPage()` superseded by `reload()` or `loadWindow()` never publishes when it settles (`current()` checks `loadGeneration === generation`). |

### Open findings (re-verified at `f54e3aa6a`)

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `AH-1` | `attachments-draft` | `AttachmentMutationsNeverOverlapSubmit` | `controller.ts` `submit()` calls `beginAttachmentWrite(false)`, leaving `attachmentBusyTokens` empty so remove/retry/select/native attachment mutations run concurrently with `enqueueChatMessage`. |
| `AH-2` | `attachments-draft` | `EnabledAttachmentActionNeverSilentlyDropped` | `AttachmentPanel.tsx` never disables Remove, Retry, Select Workout, or Choose File buttons while `surface.attachmentBusy` is true, so clicks are silently dropped by `mutateAttachment()` / `runNativeAttachmentAction()`. |
| `AH-3` | `attachments-draft` | `CompletingSubmitNeverWipesNewerTypedDraft` | `Composer.tsx` debounces `saveAttachmentDraftText` by 300ms without advancing `draftSaver.revision()`, so completing `/plan`, `/feedback`, or text-routed Plan Change submits see equal revision and overwrite newly typed draft text with `""`. |
| `AH-4` | `transcript-hydration` | `SyncLoadEarlierOnReadyStartsNextPage` | `hydration.ts` clears `task = undefined` inside `pending.finally()` after synchronous `applyPage() -> onChange(ready)`, so a synchronous `loadEarlier()` triggered on `status === "ready"` hits `task !== undefined` and silently returns the finished promise without fetching page 2. |

## Scope & Bounds

- Models a single draft composer surface, single attachment mutation slot, and up to 2 current timeline pages plus one superseded `readPage()`, with one `restart-required` recovery boundary.
- `AtMostOneHydrationRequestInFlight` was reworded at `f54e3aa6a`: it used to say "at most one `readPage()` runs at a time". `reload()` (#1426) and `loadWindow()` (#1419) now supersede a page in flight on purpose; see the tests "reloads from the latest page and ignores a page still in flight" and "replaces the loaded entries with the window around a search match, superseding a page in flight" in `apps/desktop-renderer/tests/chat-hydration.test.ts`.
- Excludes the `newer` load's quiet failure handling and `MAX_NEWER_PAGES` paging; both go through `load()` and its guards.
- Excludes native OS file picker dialogs, binary attachment preprocessing, and scroll-anchor pixel math.
- To visualize user flows or bug traces from these specs, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep models, code facts, and `references/coverage.json` in sync.
