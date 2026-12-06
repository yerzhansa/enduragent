---
name: verify-desktop-chat-attachments-hydration
description: Formally verifies Desktop Chat attachment write ownership, AttachmentPanel busy controls, debounced draft clearing vs active submits, and transcript pagination/hydration lifecycle against live TypeScript code using TLC. Use when modifying chat/controller.ts attachment/draft methods, failed-draft-save.ts, AttachmentPanel.tsx, Composer.tsx draft timers, or chat/hydration.ts.
---

# Verify Desktop Chat Attachments & Hydration

Models the implicit state machines governing attachment draft mutations, debounced composer draft persistence, and transcript page hydration against live TypeScript code.

- **Sync commit:** `57b97da77`
- **Models:**
  - `attachments-draft` ([AttachmentsAndDraft.tla](model/attachments-draft/AttachmentsAndDraft.tla)) — `beginAttachmentWrite` busy ownership during `submit()`, `AttachmentPanel` button disabling, 300ms debounced draft saves vs completing `/plan` / `/feedback` / plan-change submits, stale refresh revision guards, and reconnect retry gating.
  - `transcript-hydration` ([TranscriptHydration.tla](model/transcript-hydration/TranscriptHydration.tla)) — single-flight `readPage`, `restart-required` clear + single-retry cap, disposal gating, and synchronous `loadEarlier()` during `onChange("ready")`.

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
| `transcript-hydration` | `AtMostOneHydrationRequestInFlight` | Single-flight guard prevents concurrent `readPage()` calls. |
| `transcript-hydration` | `RestartRequiredNeverLoopsOrKeepsStaleTurns` | `restart-required` clears stale turns and retries once with `cursor: null` before failing. |
| `transcript-hydration` | `DisposedHydratorNeverPublishes` | Disposed hydrators never publish snapshots when an in-flight `readPage()` settles. |

### Open findings at `57b97da77`

| ID | Model | Rule | Summary |
| --- | --- | --- | --- |
| `AH-1` | `attachments-draft` | `AttachmentMutationsNeverOverlapSubmit` | `controller.ts` `submit()` calls `beginAttachmentWrite(false)`, leaving `attachmentBusyTokens` empty so remove/retry/select/native attachment mutations run concurrently with `enqueueChatMessage`. |
| `AH-2` | `attachments-draft` | `EnabledAttachmentActionNeverSilentlyDropped` | `AttachmentPanel.tsx` never disables Remove, Retry, Select Workout, or Choose File buttons while `surface.attachmentBusy` is true, so clicks are silently dropped by `mutateAttachment()` / `runNativeAttachmentAction()`. |
| `AH-3` | `attachments-draft` | `CompletingSubmitNeverWipesNewerTypedDraft` | `Composer.tsx` debounces `saveAttachmentDraftText` by 300ms without advancing `draftSaver.revision()`, so completing `/plan`, `/feedback`, or text-routed Plan Change submits see equal revision and overwrite newly typed draft text with `""`. |
| `AH-4` | `transcript-hydration` | `SyncLoadEarlierOnReadyStartsNextPage` | `hydration.ts` clears `task = undefined` inside `pending.finally()` after synchronous `applyPage() -> onChange(ready)`, so a synchronous `loadEarlier()` triggered on `status === "ready"` hits `task !== undefined` and silently returns the finished promise without fetching page 2. |

## Scope & Bounds

- Models a single draft composer surface, single attachment mutation slot, and up to 2 paginated transcript pages with one `restart-required` recovery boundary.
- Excludes native OS file picker dialogs, binary attachment preprocessing, and scroll-anchor pixel math.
- To visualize user flows or bug traces from these specs, use `/statechart`.
- When covered product code changes or findings are fixed, use `/maintain-formal-verification-skill` to keep models, code facts, and `references/coverage.json` in sync.
