# Chat and Past Chats

## Sub-features

- Owned views and source entry points: **Chat** (`activeView: "chat"`) and **Past chats** (`activeView: "archive"`) in `apps/desktop-renderer/src/app/views.ts`, kept mounted via `apps/desktop-renderer/src/app/Shell.tsx` and driven by `apps/desktop-renderer/src/ui/chat/ChatView.tsx`, `apps/desktop-renderer/src/chat/controller.ts`, `apps/desktop-renderer/src/ui/archive/ArchiveView.tsx`, and `apps/desktop-renderer/src/archive/controller.ts`.
- `chat.streaming.ordered`: visible ordered streaming and canonical completion; live executor `playwright`, deterministic citation `apps/desktop-renderer/tests/chat-controller.test.ts`.
- `chat.history.current-conversation`: earlier current-chat pages; executor `vitest`, citation `apps/desktop-renderer/tests/chat-surface.test.tsx`.
- `chat.history.past-list`: newest-first archive list; executor `vitest`, citation `apps/desktop-renderer/tests/archive-controller.test.ts`.
- `chat.history.past-viewer`: read-only archived transcript and delete confirmation; executor `vitest`, citation `apps/desktop-renderer/tests/archive-surface.test.tsx`.
- Additional Chat Playwright specs cover new-conversation reset recovery (`apps/desktop/tests/e2e/chat-new-conversation-settles.spec.ts`), discarding stopped replies with queued work (`apps/desktop/tests/e2e/chat-discard-stopped-message.spec.ts`), retrying interrupted turns (`apps/desktop/tests/e2e/chat-retry-keeps-athlete-message.spec.ts`), OpenRouter credit and provider failure notices (`apps/desktop/tests/e2e/chat-openrouter-credits.spec.ts`, `apps/desktop/tests/e2e/chat-provider-failure-notices.spec.ts`), and draft resave after reconnect (`apps/desktop/tests/e2e/chat-draft-error-after-reconnect.spec.ts`). Chat-to-Calendar links and Plan creation/change cards live on [`calendar.md`](calendar.md).

Fixture profile: `ready`. Supported executors: renderer `vitest`, `playwright`, and macOS `cdp` (`apps/desktop/tests/chat-panels.integration.test.ts`).

## How to get to it (user POV)

- Choose **Chat** in **Main navigation** to send messages and read the current conversation, or choose **New chat** in the sidebar to archive the current thread and start fresh.
- Scroll the current transcript to its top, or choose **Load earlier messages**, to load earlier turns when available.
- Choose **Past chats** in **Main navigation**, open a conversation to read it without a composer, use **All past chats** to return, or choose **Delete conversation** to remove an archived thread after confirmation.

## Driving it with verify-enduragent

```bash
pnpm --filter @enduragent/desktop-renderer exec vitest run tests/chat-controller.test.ts tests/chat-surface.test.tsx tests/archive-controller.test.ts tests/archive-surface.test.tsx
ENDURAGENT_ACCEPTANCE_HIDDEN=1 pnpm --filter @enduragent/desktop test:e2e --workers=1 tests/e2e/chat-core.spec.ts
```

For targeted recovery, reset, or provider-notice changes, add the matching spec(s) from `tests/e2e/chat-new-conversation-settles.spec.ts`, `tests/e2e/chat-discard-stopped-message.spec.ts`, `tests/e2e/chat-retry-keeps-athlete-message.spec.ts`, `tests/e2e/chat-openrouter-credits.spec.ts`, `tests/e2e/chat-provider-failure-notices.spec.ts`, and `tests/e2e/chat-draft-error-after-reconnect.spec.ts`. For seeded live transcript paging and Past chats open/delete over Electron CDP on macOS, run `pnpm --filter @enduragent/desktop exec vitest run tests/chat-panels.integration.test.ts`.

Require the Playwright assertions in `chat-core.spec.ts` to show the athlete message, ordered coach deltas, canonical completed response, preserved draft and in-flight response across navigation to **Past chats** and back to **Chat**, and clear separation between the latest reply and `.composer-shell` while queued work shares the shell (including dark reduced-motion compact viewport). Require the cited Vitest files to prove earlier-page loading, newest-first archives, and a read-only past-chat viewer.

## Gotchas

- The Playwright fixture uses isolated athlete and Electron state, memory credentials, blocked HTTP, `ENDURAGENT_ACCEPTANCE_HIDDEN=1`, and owner-scoped cleanup.
- The mapped `chat-core` Playwright fixture returns an empty archive list. Seeded live Past chats on `chat-core.spec.ts` is `verified-unreachable` until that fixture seeds archives (use `apps/desktop/tests/chat-panels.integration.test.ts` on macOS for Electron CDP proof instead). Do not substitute the operator's data or a Plan-owned e2e spec.
- Failure artifacts live under `apps/desktop/test-results/e2e/`; passing `chat-core.spec.ts` runs do not retain screenshots or traces, while specs using `hidden-chat-app.ts` or screencasts may retain recordings under `apps/desktop/test-results/e2e/`.
