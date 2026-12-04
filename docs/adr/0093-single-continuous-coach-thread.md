# ADR-0093: The desktop keeps one continuous conversation with the coach

Status: Proposed (2026-12-04). Draft for operator review. Nothing in this ADR is built until the operator approves it.

**Design:** [Claude Design canvas "ADR-0093: One continuous Coach conversation"](https://claude.ai/artifact/XNLH1hcqcU4qjhpu8DqVXS): an overview board with four screenshots of today's app, plus ten "after" boards. The boards use only `@enduragent/ui` tokens, font sizes 12/14/16/20/24 px and radii 3/6/12/9999 px. The screenshots come from the hidden app at `origin/main` `69b1003cf`.

**Supersedes:** local issues [223](../issues/223-desktop-parity-session-reset-new-conversation-start-equivalent.md) (New conversation as the desktop `/start`) and [255](../issues/255-past-conversations-viewer.md) (Past conversations viewer), for the desktop only.
**Amends:**
- [ADR-0038](0038-prompt-cache-layout-and-role-based-model-routing.md): the design budget for system block 2 goes from about 5k to about 8k tokens, so it can hold a 14-day training block.
- [ADR-0024](0024-per-turn-budget-fixed-safety-ceiling.md): background compaction gets its own maintenance budget and stops drawing on the turn's budget.
- [ADR-0062](0062-managed-conversation-owned-chat-attachments.md): attachments belong to a conversation that never ends, so Delete history is the only thing that frees attachment space.
- [ADR-0091](0091-usage-events-go-to-posthog-through-our-own-address-and-crashes-to-sentry-on-a-click.md): the `archive` page and the desktop `conversation_started` event are removed (section 6).

**Related:**
- [ADR-0081](0081-ios-keeps-one-conversation.md): the iPhone keeps one conversation but still has New conversation and History. This ADR goes further, on the desktop only. The iPhone is unchanged.
- [ADR-0066](0066-main-chat-owns-plan-creation-and-editing.md): host-owned cards in Main Chat run typed host commands with no model turn. Proactive cards follow it.

## Why

A cyclist who texts a human coach does not open a "new chat" each morning. Enduragent Desktop does it for them:
- **New chat** archives the conversation.
- **Past chats** lists the archived conversations.
- The daemon also starts a new conversation by itself on the first turn after 04:00 every day. This is `session.dailyResetHour`, default `4` (`packages/core/src/runtime-config.ts:733-744`). Validation accepts only 0–23, so there is no "off" value (`runtime-config.ts:376-382`).
- After a reset, Chat shows only messages since the last boundary (`packages/core/src/agent/transcript-store.ts:854-885`). Yesterday's talk about a sore knee moves to Past chats.
- The coach's first reply after a reset starts with "Started a fresh session…" (`packages/engine/src/agent/coach-agent-copy.ts:16-32`, `coach-agent.ts:1323-1328`).

Two open problems follow from this design:
- **Local issue 467.** The memory-flush watermark is a message index held only in RAM (`packages/engine/src/agent/coach-agent.ts:345-346`). A restart resends everything. Any rewrite of the history, such as `overwriteHistory`, moves what the index points at (`coach-agent.ts:1015`).
- **PR #1390 (merged 2026-12-04).** It kept a failed memory save across a restart. That save is the one New chat makes before it archives.

Both exist only because a conversation can end.

## Decisions

1. **One conversation, never reset.**
   - The desktop has one conversation with the coach, chat id `"desktop"`, from first launch onward.
   - Nothing ends it. New chat, Past chats, the desktop `/start`, Settings › Reset conversation, and the daily and idle resets for `desktop` all go.
   - Telegram and the terminal app keep their own threads and their resets, unchanged.
2. **One append-only timeline in SQLite.** The display history and the model history are one SQLite timeline in the kernel store (migration 047). It replaces `sessions/desktop.jsonl` and `transcripts/<sha256("desktop")>.jsonl` for the desktop chat.
3. **The model sees a short, well-defined window.** Each turn the model gets the system prompt (two cached blocks, ADR-0038), then the newest episode summaries, then recent entries word for word, then the new message. Old turns leave that window through background compaction, which the athlete never sees.
4. **Compaction runs after the reply, never during the turn.**
   - It never waits on the athlete, and a new athlete message cancels it.
   - It summarizes raw turns only, never earlier summaries.
   - If it keeps failing, it writes a plain digest instead of stalling.
5. **Every past conversation moves into the timeline.** They are merged in date order, in one checked transaction. The old files are only read, never changed. They are deleted 30 days after a successful move.
6. **Delete history replaces Delete conversation.**
   - It lives in Settings › Conversation & time.
   - It deletes messages, cards, attachments, summaries, search rows, legacy files and the matching daily-note summaries.
   - The athlete picks older than 90 days, older than 1 year, or everything.
7. **Telemetry changes in step.**
   - Desktop `conversation_started` is dropped in slice 1, because New chat and the session probe that drive it go there.
   - `archive` leaves `views.ts`, the usage-event catalog, `guides/privacy.md` and `website/public/privacy.html` together in slice 2.
   - The usage-events Worker and the website keep both, marked for older versions, until 90 days after the release that stopped sending them.
8. **Four pull requests, each one shippable.**
   - Stop the resets.
   - Move to SQLite, migrate, remove Past chats.
   - Add search and jump to a date.
   - Add background compaction and the 14-day training block.

---

## 1. UX and mental model

**The mental model is a text thread with your coach.** The athlete opens the app and sees the latest messages. Scrolling up goes back in time with no edge, all the way to the first message. Nothing is "archived", nothing is "new", and nothing in the UI says "session".

**Sidebar** (board "Coach timeline, 1280 window"):
- The sidebar holds Coach, Calendar, Activity review and Settings, in that order.
- The New chat button is removed (`apps/desktop-renderer/src/ui/sidebar/Sidebar.tsx:39-57`), and so is the Past chats entry (`apps/desktop-renderer/src/app/views.ts:41-50`).
- The page id stays `chat`, so telemetry and `data-view` do not churn. Only its label changes, from "Chat" to "Coach" (i18n `sidebar.views.chat`).

**Coach header:**
- The title is "Coach".
- Three icon buttons: Search (⌘F, Ctrl+F on Windows), Jump to a date, and the training-context toggle that exists today.
- At window widths of 860 px and below, the toggle opens the existing sheet (board "Coach timeline, 760 window").

**Timeline** (boards "Coach timeline", "Scrolled back" and "Timeline parts"):
- **Day dividers** between entries that fall on different local days:
  - "Today · Thu 10 Dec", "Yesterday · Wed 9 Dec", or "Tue 24 Nov".
  - The year is added when it is not the current year: "Mon 30 Dec 2025".
  - The local day is the athlete's saved timezone (Settings › Conversation & time), or the computer's.
- **Week dividers** at the start of each week:
  - With a running Plan, weeks are Training Weeks counted from the Plan's start day (ADR-0092): "TRAINING WEEK 2 · 8–14 DEC" on the left, the Plan name on the right.
  - Without a Plan, weeks follow the computer's region: "30 NOV – 6 DEC", "No Plan".
- **Infinite scroll up.** Older entries load by themselves near the top, using the auto-load that exists today (`apps/desktop-renderer/src/ui/chat/ChatView.tsx:400-415`, threshold 32 px). This replaces the "Load earlier messages" button. A row at the top says "Loading earlier messages…". If loading fails, it says "Couldn't load earlier messages." with **Try again**.
- **Start of the conversation.** At the very top: "Start of your conversation with your coach", with the date of the first entry.
- **Jump to latest.** A pill button, centred above the composer. It appears once the athlete has scrolled up more than one screen.
- **Messages and cards are unchanged.** No per-message timestamps. Cards keep the existing family (border `--line-2`, radius 12, uppercase eyebrow), and the eyebrow carries the time the card arrived.
- **Old conversations are invisible as such.** Earlier "conversations" leave no seam. Their turns sit in date order under the same dividers. The board "Scrolled back" shows a November turn that used to live in Past chats.

**Search** (board "Search"):
- ⌘F opens a bar under the header, with a field, "2 of 9", up and down arrows, and **Done**.
- Matches are marked in place (`<mark>`, `--brand-soft`), and the current match is outlined.
- Enter and Shift+Enter, or the arrows, move between matches. The timeline loads the window around each match.
- Esc or Done closes the bar.

**Jump to a date** (board "Jump to a date"):
- A month grid opens from the header. A dot marks each day that has entries.
- Days before the first entry and after today are disabled.
- Picking a day loads the window around that day and scrolls its day divider to the top.

**Proactive cards** (board "Proactive cards"):
- The boards show three cards inline in the timeline: a morning check, a ride debrief and a workout approval.
- **This ADR reserves their place, not their producers** (section 2.9).
- The workout approval on the boards is today's Plan change card, in its place in the timeline. No new approval flow is added.

**Settings** (board "Delete history"):
- Settings › Conversation & time gains a "Conversation history" row. It reads "Kept on this computer: 1,284 messages since 18 Nov 2026. What the coach saved to memory stays until you change it." and has a **Delete history…** button.
- The dialog offers Older than 90 days (default), Older than 1 year, or Everything.
- The Settings › Danger section goes away. Its only row was Reset conversation (`apps/desktop-renderer/src/ui/settings/ApplicationSection.tsx:216-238`).

**What the athlete never sees:**
- Compaction, summaries, token counts or "memory saved" notices.
- A notice that a session started fresh. That copy can no longer fire for `desktop`.

---

## 2. Storage and context window

### 2.1 Tables (kernel migration 047, `047_coach_timeline.sql`)

The highest migration today is 046 (`packages/kernel/src/store/migrations/index.ts`). No table holds chat messages yet. Chat lives in two JSONL files per chat id: `packages/core/src/agent/chat-store.ts` and `transcript-store.ts`.

```sql
-- One row per thing that happened in the conversation. Never updated.
CREATE TABLE coach_timeline_entry (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,   -- append order; never reused
  id             TEXT NOT NULL UNIQUE,                -- turnId, decision id, card id or legacy resetId
  chat_id        TEXT NOT NULL CHECK (chat_id = 'desktop'),
  kind           TEXT NOT NULL CHECK (kind IN (
                   'turn', 'turn-interrupted',
                   'decision-requested', 'decision-answered', 'decision-skipped',
                   'decision-abandoned', 'decision-continuation-completed',
                   'card', 'card-resolved',
                   'legacy-boundary')),
  occurred_at_ms INTEGER NOT NULL,                    -- when the athlete's message (or card) arrived
  local_day      TEXT NOT NULL CHECK (local_day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  display_json   TEXT NOT NULL,                       -- what the renderer shows (today's transcript record body)
  model_json     TEXT,                                -- provider messages for this entry; NULL = never in model context
  model_tokens   INTEGER NOT NULL DEFAULT 0,          -- chars/4 x 1.2 estimate (token-utils.ts:4-5, 21-27)
  source         TEXT NOT NULL CHECK (source IN ('live', 'migrated'))
) STRICT;
CREATE INDEX idx_coach_timeline_order ON coach_timeline_entry (chat_id, occurred_at_ms, seq);
CREATE INDEX idx_coach_timeline_day   ON coach_timeline_entry (chat_id, local_day, seq);

CREATE TRIGGER coach_timeline_entry_no_update BEFORE UPDATE ON coach_timeline_entry
BEGIN SELECT RAISE(ABORT, 'coach timeline is append-only'); END;

-- Delete history writes a row here first; a delete is refused unless a row covers it.
CREATE TABLE coach_timeline_erasure (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  before_ms    INTEGER NOT NULL,                      -- entries with occurred_at_ms < before_ms
  scope        TEXT NOT NULL CHECK (scope IN ('older-than-90-days', 'older-than-1-year', 'everything')),
  erased_at_ms INTEGER NOT NULL
) STRICT;
CREATE TRIGGER coach_timeline_entry_guarded_delete BEFORE DELETE ON coach_timeline_entry
WHEN NOT EXISTS (SELECT 1 FROM coach_timeline_erasure WHERE OLD.occurred_at_ms < before_ms)
BEGIN SELECT RAISE(ABORT, 'delete only through Delete history'); END;

-- Durable summaries of entries that left the model window. Contiguous, never overlapping.
CREATE TABLE coach_context_episode (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id        TEXT NOT NULL CHECK (chat_id = 'desktop'),
  first_seq      INTEGER NOT NULL,
  last_seq       INTEGER NOT NULL CHECK (last_seq >= first_seq),
  first_day      TEXT NOT NULL,
  last_day       TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('summary', 'digest', 'carried')),
  text           TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
  text_tokens    INTEGER NOT NULL,
  tokens_before  INTEGER NOT NULL,                    -- estimated tokens of the entries it replaced
  model          TEXT,                                -- NULL for 'digest' and 'carried'
  prompt_version INTEGER NOT NULL,
  created_at_ms  INTEGER NOT NULL,
  UNIQUE (chat_id, first_seq)
) STRICT;

-- One row per chat: where the model window starts and how far memory has been flushed.
CREATE TABLE coach_context_state (
  chat_id              TEXT PRIMARY KEY CHECK (chat_id = 'desktop'),
  origin_seq           INTEGER NOT NULL,              -- first seq the model may ever see
  flushed_through_seq  INTEGER NOT NULL,              -- memory flush watermark (fixes local issue 467)
  updated_at_ms        INTEGER NOT NULL
) STRICT;

-- One row per migration attempt (section 3). No message content.
CREATE TABLE coach_timeline_migration (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  status          TEXT NOT NULL CHECK (status IN ('done', 'failed', 'empty')),
  source_sha256   TEXT,
  source_bytes    INTEGER NOT NULL,
  turns_in_source INTEGER NOT NULL,
  entries_written INTEGER NOT NULL,
  failure_code    TEXT,
  attempted_at_ms INTEGER NOT NULL
) STRICT;
```

**Rules**

- **Order.** Display order is `(occurred_at_ms, seq)`. Model and compaction ranges use `seq`.
- **Model scope.** The model may see an entry only when `seq >= origin_seq AND model_json IS NOT NULL`.
  - Migrated older conversations have `model_json = NULL`. They were flushed to memory when they were reset.
  - So they never re-enter the model window, but they stay visible and searchable.
- **Search index.** It comes in slice 3 as migration 048: `CREATE VIRTUAL TABLE coach_timeline_fts USING fts5(text, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2')` with `rowid = seq`.
  - The store writes it in the same transaction as the entry.
  - `contentless_delete=1` (SQLite 3.43 or later) is what lets Delete history remove rows from a contentless index.
  - Node 24's bundled SQLite has FTS5, per `packages/kernel-node/src/sqlite/database.ts:1-5`.
  - Slice 3 checks FTS5 and SQLite 3.43 or later at startup in the packaged app on macOS and in the Windows VM. Without them, search falls back to a `LIKE` scan of the display text. This is not a setting; it is what the code does.
- **Attachments.** They keep their tables (`025_chat_attachments.sql`). `conversation_id` stays `'desktop'` and `chat_message_attachment.message_id` stays the turn id, so no attachment row changes.
- **Planning requests.** `plan_source_request.source_boundary_ref` (`013_plan_conversations.sql:100-124`) still resolves. Each old boundary survives as a `legacy-boundary` entry whose `id` is the resetId.

### 2.2 The store the model reads

**SQLite is the only store for the desktop chat: both the display and the model read from it.**
- `model_json` holds exactly what `ChatStore.appendTurn` writes today for one turn (`chat-store.ts:881-907`): the athlete line, including the `Current time:` line from `appendCurrentTimeLine` (`packages/engine/src/sport/user-time.ts:146`), and the coach line.
- It also holds what `persistDecisionContext` writes (`chat-store.ts:909-1002`): the decision tool call and its result.
- It keeps the same lineage fields (`chat-store.ts:149-160`): `ts`, `templateHash`, `assembledHash`, `provider`, `model`, `lineageVersion` and `provenance`.
- Attachment system context is added per turn, as today (`coach-agent.ts:1054-1062`), and is not stored.

**How the stores are chosen.** A `SqliteConversationStore` implements the existing `ConversationStorePort` (`packages/core/src/agent/conversation-store.ts:32-84`) for chat id `desktop`. The JSONL `ConversationStore` keeps serving `telegram:*` and the terminal app's `cli*` ids. Composition picks the store by chat id in one place. This is not a feature flag: `desktop` has no JSONL path after slice 2.

**Cut points.** An entry is the unit of compaction. A cut never falls inside an entry, so a tool call is never separated from its result. A cut also never falls between a `decision-requested` and the entry that settles it.

### 2.3 What the model is sent each turn, in order

This is the full request for a desktop turn after slice 4. Steps 1, 2 and 5 exist today; step 2 gains the training block in slice 4. Steps 3 and 4 replace the "Previous conversation summary" message and the trimmed history (`coach-agent.ts:1054-1084`).

1. **System block 1, the stable prefix. Cache breakpoint 1.**
   - Soul, Domain Knowledge skills and static rules (`packages/engine/src/agent/system-prompt.ts:298-313`).
   - New: a short `CONVERSATION_RULES` paragraph. This is one continuous conversation. Earlier parts appear as dated summaries. Use `conversation_search` for anything older. Never tell the athlete about sessions, resets or summaries.
   - `MEMORY_RECALL_RULES` (`system-prompt.ts:131-140`) gains `conversation_search`.
2. **System block 2, the volatile athlete context. Cache breakpoint 2.** Day-granular and byte-stable (ADR-0038 §2).
   - `# Athlete Context`: Athlete Memory, Today's Notes and Current Plan, from `Memory.getContext` (`packages/core/src/memory/store.ts:564-596`). Capped at 20,000 chars (`system-prompt.ts:21`).
   - **New, slice 4: `# Training context (last 14 days, as of <local day>)`.** Capped at 6,000 chars. It holds:
     - Plan, Training Week and goal event.
     - Fitness, Fatigue and Form for today and 7 days ago.
     - One line per completed activity in the last 14 days: day, sport, duration, load, type.
     - Planned workouts for the next 7 days.
     - The 7-day wellness direction as enums (HRV, sleep, resting HR).
     - It replaces the athlete snapshot block (`packages/engine/src/agent/athlete-snapshot.ts:146-191`, 7-day lookback). Its profile and wellness lines fold in.
   - Time zone, reply language and the degrade block, unchanged.
   - Block 2 is rebuilt only when the local day changes, a synced activity is added or changed, or the Plan or memory changes, with a content-hash short-circuit (ADR-0038 §2).
3. **Earlier-in-this-conversation message** (present only when episodes exist). A single system message:
   - It starts `[Earlier in this conversation]` and holds the newest episodes that fit `E`, oldest first.
   - Each episode is headed by its date range, for example "24 Nov – 2 Dec".
   - It changes only when an episode is committed, so it is byte-stable between compactions.
4. **The tail.**
   - Contents: `model_json` of every model-scope entry with `seq` greater than the newest episode's `last_seq`, or greater than or equal to `origin_seq` when there are no episodes, in `seq` order.
   - Card entries contribute one system line each, for example `[Card 9 Dec 18:05] Ride debrief: …` or `[Card answered] Approved …`, so the coach knows what the athlete saw.
5. **The new athlete message.**
   - It carries the `Current time:` line and attachments, as today (`coach-agent.ts:1055-1062`, `1185-1189`).
   - The last-message cache breakpoint is unchanged (`packages/engine/src/llm.ts:251-289`, `cache-markers.ts:64-74`).

### 2.4 Token budgets

`W` = min(model context window, 200,000) and `S` = the estimated system prompt (blocks 1 and 2). All counts are the existing estimate, chars ÷ 4 × 1.2.

| Part | Budget | Source |
|---|---|---|
| Block 1 | ≤ ~15k | ADR-0038 |
| Block 2 | ≤ ~8k (raised from ~5k) | Memory 20,000 chars (~6k), plus training block 6,000 chars (~1.8k), plus time zone, language and degrade |
| Episodes `E` | ≤ 3,000 | Whole episodes only. Each is ≤ 1,000 tokens / 4,000 chars (`compaction.ts:28-30`) |
| Tail `T` | `computeHistoryTokenBudget(W, S) − E`, floor 8,000 | `token-utils.ts:53-63`: `0.3 × W − S − 20,000` |
| Reserve | 20,000 | `RESERVE_TOKENS`, unchanged |

**Worked example at W = 200k.** T = 0.3 × 200k − 23k − 20k − 3k = 14k tokens of verbatim conversation, about 40–60 turns. Whole prompt ≈ 15k + 8k + 3k + 14k + new message ≈ 41k. That is under ADR-0002's whole-prompt reconsider-trigger of ~50k.

**Small windows.** Small local models hit the 8,000 floor. The provider-overflow rescue (`coach-agent.ts:1416-1449`) stays as the last resort.

### 2.5 Background compaction

**Triggers**
- **After a turn commits** (the reply has been delivered and stored), if the tail estimate exceeds `0.8 × T`. The job is debounced 30 s, so a quick back-and-forth does not start it.
- **At daemon start**, if the tail exceeds `0.8 × T`. This catches up after a crash or after the computer was offline.
- There is no count-based trigger, and no trigger inside the turn.

**Job.** At most one runs per chat. It takes a snapshot through `seq = X`.
1. **Choose the range.** Take the oldest model-scope tail entries so that what remains is ≤ `0.5 × T`.
   - Always keep the 6 newest turns verbatim.
   - Cut only between entries. Never cut inside an unsettled decision.
2. **Flush memory.** Run memory flush over `(flushed_through_seq, cut]` with the flush role and the existing `runMemoryFlush` (`packages/engine/src/agent/memory-flush.ts:172-281`).
3. **Summarize.** Use the compact role (`COMPACT_MODEL_DEFAULTS`, `packages/core/src/runtime-config.ts:191`).
   - Input: the range's `model_json` and display text only, never earlier summaries.
   - Leave out what block 2 re-injects every turn: training numbers, memory sections and the Plan.
   - Keep the coach's commitments, Plan changes it proposed or the athlete approved, preferences, injuries and niggles, open questions, and anything the athlete asked to be remembered, with dates.
   - Use the existing audit for required sections, with one retry (`compaction.ts:35-41`, `408-449`).
4. **Commit in one transaction.**
   - Insert the episode. `first_seq` must equal the previous episode's `last_seq + 1`, or `origin_seq`.
   - Advance `flushed_through_seq` only if the flush wrote successfully.
   - A job whose range was already committed fails the `UNIQUE (chat_id, first_seq)` check and does nothing.

**Never on the athlete's time**
- A turn never waits for the job. It reads the last committed state.
- When the athlete sends a message, the job's in-flight model calls are aborted. The job reschedules after that turn commits. One provider request at a time also keeps a BYOK key under its rate limit.
- The turn-time trim (`coach-agent.ts:982-1031`) and its persisted `overwriteHistory` are not used for `desktop`. If the tail is over `T` when a turn starts (the job failed or a message was huge), the turn drops the oldest tail entries **for this request only** and schedules the job. Nothing persists.

**Failure and retry**
- If the summary fails (timeout of 120 s, `compaction.ts:31`, or the audit fails twice), retry after 1 min, then 10 min, then after the next turn commits.
- After 3 failed attempts on the same range, commit a `digest` episode with no model call. It holds, per day:
  - the first 160 chars of each athlete message;
  - Plan references;
  - decisions and how they were settled.

  It is capped at 4,000 chars. Copied from OpenClaw, which commits without a summary rather than stall (research report, source 1).
- A failed flush does not block the episode. `flushed_through_seq` stays behind, and the next job flushes from there first.
- **Maintenance budget**, replacing ADR-0024's per-turn budget for this work:
  - At most 12 compaction or flush model calls per athlete per local day.
  - After that, the job writes digests until the next day.
  - The spend meter records these calls under the compact and flush roles.

**Costs we accept**
- **One cache rebuild per compaction.** A new episode changes the message prefix from step 3 onward. It costs one rebuild per compaction, not one per turn.
- **One Claude CLI rebuild per compaction.** The Claude CLI session pool rebuilds once when the history hash changes (`packages/engine/src/agent/claude-cli/session-pool.ts:129-145`).
- **Episodes stop going to daily notes.** Desktop episodes no longer go to daily notes under `### Compaction summary` (`compaction-note.ts:4-22`). Existing blocks stay (see section 4 for deletion).

### 2.6 Episode summaries are durable

- **Episodes are append-only.** An episode is deleted only by Delete history (section 4), never edited.
- **Only the newest episodes are in context.** The context carries the newest episodes that fit `E` (3,000 tokens, about 3–6 episodes). Older episodes stay in SQLite and in search.
- **No recursive summary.** No summary is ever built from another summary. This avoids the drift that OpenClaw's `qualityDegraded` path, MemGPT's recursive summary and Claude Code issue #108876 show (research, failure mode 1).

### 2.7 Memory flush watermark (fixes local issue 467 for the desktop)

- **The watermark moves to SQLite.** It becomes `coach_context_state.flushed_through_seq`, an entry `seq` stored in SQLite, so it survives restarts and coach rebuilds.
- **It cannot be shifted by a history rewrite.** It no longer points at a message index, and slice 4 stops `overwriteHistory` for the desktop.
- **The soft-threshold flush moves into the compaction job.** Today it runs at 80% of budget with a 5-message cooldown (`memory-flush.ts:21-35`; `coach-agent.ts:1033-1052`).
- **Telegram keeps the in-RAM index.** Issue 467 stays open for Telegram.

### 2.8 Recall beyond the window (slice 3)

- **A new read-only model tool, `conversation_search {query, from?, to?}`.** It returns up to 8 snippets with their local day, from the FTS index. It covers `desktop` entries only, deleted entries are excluded, and it costs no model call.
- **Recall chain.** With this tool, the coach can find anything said in the relationship, without carrying it in context. Copied from Letta's `conversation_search` (research, source 32). The memory files remain the place for facts the coach must always know.

### 2.9 Proactive cards: the slot only

- **Reserved entry kinds.** `card` and `card-resolved` are reserved in 047 for host-owned cards with typed actions (ADR-0066).
  - `display_json` holds `{cardType, eyebrow, title, facts[], body, actions[]}`.
  - Answering a card appends `card-resolved`. The renderer collapses the answered card to a one-line receipt (board "Timeline parts").
  - The renderer hides any `cardType` it does not know.
- **This ADR builds no producer:**
  - Ride verdicts are stored in `activity_review` (migrations 037 and 044) by a one-shot writer (`packages/engine/src/coach-text-writer.ts:349-375`), not in chat.
  - Nothing produces a morning check today.
  - The desktop has no `workoutPreparation` port (`packages/coach/src/composition.ts:1073-1124`). The approval card is today's Plan change card.
- **Follow-up ADR.** A proposed ADR-0094, "Proactive coach cards", decides:
  - the triggers: a sync completing, or the local morning;
  - the data each card uses;
  - who pays for unprompted model calls on a BYOK key. The ride debrief can reuse the stored verdict text and so needs no new call.
- **Plan change cards stay projection rows** from `planLibrary`. Slice 2 fixes their order. Today, any projection older than the loaded window is pinned to the top of the window (`apps/desktop-renderer/src/ui/chat/conversation-timeline.ts:55-95`). After slice 2, a projection renders only when its time falls inside the loaded window, between the right entries.

### 2.10 Growth and limits

- **Reads.** Paging reads use the `(chat_id, occurred_at_ms, seq)` index. Today every page read loads the whole transcript (`transcript-store.ts:2270-2340`); that goes away for the desktop.
- **Size.** No size cap is needed for SQLite rows. The 64 MiB file caps enforced only on Windows (`chat-store.ts:54`; `transcript-store.ts:60-75`) stop applying to the desktop.
- **Attachments.** The per-conversation cap of 1 GiB (`packages/coach-contract/src/chat-attachment.ts:4-8`) becomes a lifetime cap until Delete history runs. When the cap is hit, the existing "full" message adds "Free space in Settings › Conversation & time › Delete history". The 10 GiB per-athlete cap is unchanged.
- **Precompact copies.** `.precompact.*` copies (`chat-store.ts:1179-1190`) stop for the desktop, because nothing rewrites history.

---

## 3. Zero-data-loss migration (slice 2)

**What exists on disk today.** For `desktop` there is one display transcript, `transcripts/<sha256("desktop")>.jsonl`. It holds every conversation the athlete has not deleted, as segments separated by `conversation-boundary` records (`transcript-store.ts:124-213`). Deleting a Past chat already removed its segment from this file (`transcript-store.ts:1888-1978`). The same file therefore holds Chat plus all of Past chats, in time order.

The model context for the current segment is in `sessions/desktop.jsonl`. On Windows the session file is `sessions/<sha256("desktop")>.jsonl` (`chat-store.ts:355-362`). Older model contexts are in `desktop.jsonl.reset.<boundaryAt>.<resetId>`, and full copies in `desktop.jsonl.precompact.<ts>`.

**When it runs.**
- At daemon start, after kernel migration 047, and before the RPC server accepts renderer calls.
- It holds the session lock for `desktop` (`packages/engine/src/agent/session-lock.ts:3-8`).
- It runs after the JSONL store's own recovery has finished: the reset-intent recovery in `conversation-store.ts:124-137` and `438-460`.

**Steps**
1. **Skip check.** If `coach_timeline_migration` has a `done` or `empty` row, stop. If there is no transcript file (a new athlete), write `empty` and stop.
2. **Read the source.** Read the whole transcript with the existing parser, every segment, in file order.
   - Corrupt lines are quarantined as they are today (`chat-store.ts:1192-1212`). Each quarantined line is counted in `turns_in_source` as unreadable, so the counts below stay honest.
   - Read `sessions/desktop.jsonl` too.
3. **Build the entries in file order.**
   - `turn-completed` becomes `turn`, and `turn-interrupted` becomes `turn-interrupted`.
   - Each `decision-*` record keeps its kind. `decision-abandoned` with `reason: "new_conversation"` is kept and shows as "Not answered".
   - Each `conversation-boundary` becomes a hidden `legacy-boundary` entry that keeps the `resetId`.
   - `occurred_at_ms` is the record's start time. `local_day` uses the athlete's current timezone setting, because the timezone at the time is not recorded.
   - Every entry gets `source = 'migrated'`.
4. **Decide what the model may see.**
   - Entries of every segment before the last boundary get `model_json = NULL`. Those conversations were flushed to memory at their reset (`coach-agent.ts:2098-2106`, or deferred through `.flush-pending.*`).
   - Entries of the current segment get `model_json` from `sessions/desktop.jsonl` where the lines can be matched to them.
     - Session lines carry no turn id. Their `ts` is the time `appendTurn` wrote them, not the turn's `completedAt` (`chat-store.ts:881-907`).
     - So matching is by content, aligned from the newest end. Walk the session file's user/assistant pairs and the segment's turns backwards together. A pair matches a turn when the user line starts with the turn's `athleteText` and the assistant line equals its `coachText`.
     - Matching stops at the first pair that does not match.
     - Decision tool lines carry `decisionKey = "<decisionId>:…"` (`chat-store.ts:909-940`). They attach to the entry of that decision.
   - Current-segment turns newer than the oldest matched turn that still have no match get `model_json` built from the transcript text: one athlete line and one coach line. This loses only that turn's `Current time:` line and decision tool pair.
   - If the session file starts with a `[Previous conversation summary]` system message (`packages/engine/src/agent/history-limit.ts:10`, `39-52`), that text becomes a `carried` episode. It covers the current-segment turns older than the oldest matched turn.
     - If nothing matches, or there is no summary, no `carried` episode is written.
     - Every current-segment turn then gets `model_json` built from the transcript, and the startup compaction trigger (§2.5) brings the tail back under `T`.
5. **Write the state.**
   - `origin_seq` = the first entry after the last `legacy-boundary`.
   - `flushed_through_seq` = `origin_seq − 1`, unless a `.flush-pending.<archiveRef>` marker exists (`chat-store.ts:305-353`, kept by PR #1390). If one exists, the watermark is set just before that segment's first entry, so the first compaction job flushes it.
6. **Verify, then commit.** All of this runs before COMMIT, in the same transaction.
   - **Every turn is moved once.** For every turn or interrupted-turn record that today's `getTranscriptPage` or `getArchivedTranscriptPage` can return, exactly one entry exists with the same `id`, and the SHA-256 of its canonical `display_json` equals the SHA-256 of the record body.
   - **Counts match.** Turn records counted in the file equal `turn` plus `turn-interrupted` entries.
   - **No new orphans.** Every `chat_message_attachment` row with `conversation_id = 'desktop'` that resolved to a turn before still resolves to an entry. Orphans are counted before and after, and the counts must be equal.
   - **Boundaries kept.** Every `plan_source_request.source_boundary_ref` for `desktop` resolves to a `legacy-boundary` entry.
   - On success, write a `done` row with the transcript's SHA-256, byte count and counts.
   - On any mismatch, ROLLBACK, write a `failed` row with a `failure_code` (no content), and go to "If it fails" below.
7. **Source files are never modified by migration.**
   - Files read: the transcript, the session file, `.reset.*`, `.precompact.*` and `.flush-pending.*`.
   - Thirty days after a `done` row, a startup task deletes them. The privacy page says so (section 6).
   - Delete history deletes them at once (section 4).

**If it fails**
- **The Coach page still works.** New turns are written live, with `origin_seq` at the first live entry.
- **The athlete sees a notice** at the top of the timeline: "Your earlier messages couldn't be moved into this version. They're still on this computer. [Try again]".
- **Retries.** Migration also retries at every start.
- **A later success.** Because `origin_seq` already points at live entries, entries migrated later get `model_json = NULL`. They then show in date order through the `(occurred_at_ms, seq)` display order and never enter the model window.
- **Context loss.** A failed migration therefore costs the coach the current segment's verbatim context, as a reset does today, but never costs the athlete any history.

**Downgrade.** An older app refuses to open a store with a newer schema (`StoreNewerThanAppError`, `packages/kernel/src/store/migrator.ts:23`, `61-65`). The athlete must reinstall the newer version; nothing is lost. This is how every kernel migration works today.

**Scale.** The worst case is a 64 MiB transcript, about 100k turns. It is written in one transaction under WAL. Slice 2 measures it on the Windows VM and on macOS, and the gate is under 10 s.

---

## 4. Delete history (slice 2)

It replaces `deleteArchivedConversation` (`packages/coach-contract/src/rpc.ts:656-673`). There is no gap: the same PR removes Past chats.

**What runs.** RPC `deleteConversationHistory {scope}`, where scope is `older-than-90-days`, `older-than-1-year` or `everything`. The cut-off is computed in the athlete's timezone at the start of a local day.

**When it can run.** It is refused while a turn is running or a message is queued. The button is disabled with "Wait for the coach to finish". It runs under the session lock.

**One transaction, in this order:**
1. **Erasure row.** Insert a `coach_timeline_erasure` row with `before_ms`.
2. **Planning-request sources.** Run the existing cleanup (`packages/coach/src/planning-request-source-cleanup.ts:71-130`) for the message and attachment ids in range.
3. **Attachments.** Run the existing cleanup (`packages/coach/src/attachment-operations.ts:349-381`) for every attachment linked to a deleted entry, including bytes in the managed store.
4. **Timeline rows.** Delete the entries in range, their FTS rows (slice 3 on), and every episode whose `first_seq` falls in range.
   - An episode that straddles the cut-off is deleted.
   - `origin_seq` moves to the first remaining model-scope entry, so the next compaction job summarizes again from there.
   - `flushed_through_seq` is raised to at least `origin_seq − 1`.
5. **Commit.**

**After commit (files):**
- **Daily notes.** Delete the `### Compaction summary` blocks (`compaction-note.ts:4-22`) in daily notes dated inside the range. With `everything`, delete them in every note.
  - The rest of memory stays: MEMORY.md sections, other daily-note lines, the ledger and the Plan. That is "what the coach saved to memory" in the dialog.
- **Legacy files.** Delete every legacy desktop chat file: the frozen transcript, `sessions/desktop.jsonl*`, `.reset.*`, `.precompact.*` and `.flush-pending.*`.
  - They hold the whole history, so any delete removes them.
  - The timeline already holds everything they held.
- **Chat queue.** With `everything`, delete `chat-queues/<sha256("desktop")>.json` as well. It holds nothing at that point, because deletion refuses to run while messages are queued.

**Renderer.** A page loaded before the delete gets `restart-required` and reloads from latest. The `restart-required` signal stays (`apps/desktop-renderer/src/chat/hydration.ts:265-271`) but now means "erased", not "reset".

---

## 5. Deletion inventory

Every item is deleted in the slice named. No flag, setting or fallback keeps any of it alive. Line numbers are at `origin/main` `69b1003cf`. Usage-event lines are at PR #1389's branch `feature/adr-0091-desktop-privacy-ui` `f747a461d`.

### Slice 1: New chat and the desktop resets

**Engine and daemon**
- `packages/engine/src/agent/coach-agent.ts:911-934` (stale-reset branch) becomes unreachable for chat id `desktop`: `evaluateSessionFreshness` is not called for it.
  - `session-freshness.ts:57-89` stays for Telegram and the terminal app.
  - `archiveMarker()` injection (`coach-agent.ts:173-175`, `1064-1067`) and the reset reply prefix (`coach-agent-copy.ts:16-32`, called at `coach-agent.ts:1323-1328`) can no longer fire for `desktop`.
  - The i18n keys `coach.history.reset*` stay, because Telegram uses them.
- `packages/coach/src/daemon/rpc-server.ts:506-557`: remove `resetSession` and `hasSession` from the renderer allow-list. The renderer's only other `hasSession` reader is the `conversation_started` tap, which slice 1 also removes (section 6).

**Renderer, whole files**
- `src/ui/chat/NewConversationDialog.tsx`
- `src/state/new-conversation-opener.ts`
- `src/chat/new-conversation.ts`

**Renderer, parts**
- `src/ui/sidebar/Sidebar.tsx:7`, `18-19`, `23`, `26-31`, `33`, `39-57`: the button, opener and disabled state.
- `src/ui/settings/ApplicationSection.tsx:133-134`, `216-238`: the Danger section and Reset conversation.
- `src/chat/commands.ts:9`: the desktop `/start`. Keep `isSlashCommandText` (`:33-36`) working for the remaining commands.
- `src/ui/chat/ChatView.tsx:32`, `109`, `112-118`, `190-200`, `662-667`.
  - The `.new-conversation-status` live region (`:579-605`) is renamed `.chat-announcement`, because `/feedback` still uses it (`controller.ts:2054-2076`).
  - The "Check again" button goes.
- `src/state/chat-slice.ts:23`, `119-124`, `170-173`, `221-226`, `466-471` (reset fields and actions). `announcement` stays.
- `src/state/adapters/chat.ts:526-533`, `693-698`.
- `src/boot.ts:290-293`.
- `src/chat/controller.ts`:
  - `:53-56`, `85-88`, `100`, `103`, `158-162`, `236-239`, `251`, `260-292`, `434-536`, `2777-2857`;
  - every `resetBlocksWork()` / `resetTask` guard at `:293, 350, 405, 1222, 1497-1498, 1659, 2016, 2050, 2110, 2205, 2247, 2628, 2668, 2714, 2861, 2874`: remove the guard and keep the path;
  - the session probe `:1144-1155`, `1593-1595`, `2747`, plus `controller-helpers.ts:139-151`.
- `src/chat/controller-helpers.ts:18`, `59-65`, `190-191`, `295-298`.
- `src/turn-state.ts:18-24`, `98-99`, `136-156`, `205-229`, `570-631`. `announce` (`:157`, `632-637`) stays.
- `src/chat/hydration.ts:56-58`, `314-363` (`beginReset`, `resetSucceeded`, `resetFailed`). The `"clear"` change stays.
- `src/chat/failed-draft-save.ts:16`, `102`.
- `src/ui/chat/copy.ts:60-67`.

**i18n.** Delete from `packages/i18n/catalogs/en.json` and all 17 locale catalogs plus their `*.meta.json` hashes:
- `sidebar.newChat`
- `chat.newConversation.{attachmentDraft, base, cancel, confirm, hydrated, title}`
- `chat.notice.checkNewConversation`
- `chat.notice.newConversation{MemoryWarning, NotStarted, Success, Uncertain}`
- `chat.commands.start`
- `settings.application.{danger, reset, resetDetail}`

Then regenerate `packages/i18n/src/catalog-keys.generated.ts`. `i18next-parser.config.ts:20` keeps removed keys (`keepRemoved: true`), so this deletion is manual.

Also reword `settings.credentials.disconnect.detail` ("…your synced rides and past chats stay…"; `en.json:1928`).

**Tests**
- **Delete whole files:**
  - `apps/desktop-renderer/tests/new-conversation.test.ts`
  - `apps/desktop/tests/e2e/chat-new-conversation-settles.spec.ts`
- **Remove the reset cases from:**
  - `chat-controller.test.ts` (`:3909-4656` and the others the audit lists)
  - `chat-controller-drain-races.test.ts`
  - `chat-hydration-controller.test.ts`
  - `chat-hydration.test.ts:515`, `553`
  - `chat-queue-recovery.test.ts`
  - `chat-decision-controller.test.ts`
  - `chat-surface.test.tsx:2695-2805`, `1175`, `5126`
  - `chat-adapter.test.tsx`
  - `turn-state.test.ts:827-1122`, `1218-1235`
  - `shell.test.tsx`
  - `sidebar-surface.test.tsx`
  - `chat-catalog.test.tsx:152-165`, `197-202`
  - `class-string-guard.test.ts:23`
  - `calendar-ask-clean-draft.test.tsx:378-387`
- **Desktop integration tests:**
  - `chat-panels.integration.test.ts:718-719`, `1426`, `1725-1744`, `2055-2105`
  - `chat-recovery-relaunch.integration.test.ts:833-985`
  - `chat-attachment-lifecycle.integration.test.ts:1140-1265`
  - `chat-decision-continuation.integration.test.ts:565-571`
- **Fake-daemon `resetSession` cases:**
  - `helpers/desktop-fixture.ts:401-404`
  - `session-timezone-startup.integration.test.ts:70`
  - `spend-meter.integration.test.ts:387`
  - `intervals-sign-in-offline-launch.test.ts:149`
  - `desktop-telegram-release-chain.integration.test.ts:462`
- **E2E rewrites:**
  - `sidebar-pages.spec.ts:70-77`
  - `chat-discard-stopped-message.spec.ts:148-215`
- **Windows parity** (`apps/desktop/tests/fixtures/windows-parity/chat-settings.scenarios.json`):
  - remove `chat.new-conversation.cancel` (`:113`), `chat.new-conversation.confirm` (`:120`), `chat.archive.on-reset` (`:127`) and `settings.application.reset-conversation` (`:291`);
  - update the counts at `windows-parity-scenarios.test.ts:76`.
- **Application UI states:** `apps/desktop/tests/e2e/application-ui-states/scenarios.ts:226`, `230-241` (the Settings h2 list ends with "Danger"). Reseal `desktop--settings-preferences.png`.
- **Tooling:** `verification/models/verify-design-parity/scripts/dom-sampler.ts:334` (`sidebarNewChatBtn`).

### Slice 2: Past chats, archive RPCs and the JSONL desktop path

**Contract and client**
- `packages/coach-contract/src/rpc.ts`:
  - method names `:271-274`;
  - `MAX_ARCHIVED_CONVERSATION_ENTRIES` `:341`;
  - archived cursor and `boundaryRef` schemas `:399-411`, `420-428`;
  - results `:604-673`;
  - `CoachOperations` `:1231-1239`;
  - envelopes `:1458-1480`;
  - registry `:2050-2066`.
- `getTranscriptPage` and its fence cursor (`:375-418`, `601`) are replaced by `getTimelinePage`.
- `decision-abandoned` keeps `reason: "new_conversation"` (`:500-507`) only as a value that migrated history can hold.
- `packages/coach-client/src/call-timeouts.ts:28`, `31-33`.

**Daemon**
- `packages/coach/src/daemon/rpc-server.ts:526-531`, `1288-1320`.
- `packages/coach/src/operations.ts:111`, `348-380`.
- `packages/coach/src/runtime-bundle.ts:45-50`, `156-163`.
- `packages/coach/src/composition.ts:1515-1536`.

**Core stores**
- `conversation-store.ts`: the archive entries in the port (`:69-82`) and their implementations (`:230-258`). The port becomes the live-conversation port only.
- `transcript-store.ts`:
  - `listArchivedConversations`, `readArchivedConversationPage`, `inspectArchivedConversation`, `finalizeArchivedConversationDeletion` (`:1721-1978`);
  - `parseArchivedSegments`, the manifest helpers and archived cursor v2 (`:887-1061`);
  - `ArchivedConversationDeletionConflictError` (`:367`).
- `chat-store.ts:1104-1177` (`deleteResetArchive`).
- Already dead, deleted with them: `ChatStore.archiveAndReset` (`:1088-1102`), `appendMessage` (`:860`), `appendFailureMarker` (`:1077-1086`) and `attachmentOperations.cleanupConversation` (`attachment-operations.ts:383`).

**Desktop main and preload**
- `apps/desktop/src/main/constants.ts:12-17`: the three archive channels.
- `apps/desktop/src/main/transcript-ipc.ts`: the archive half (`:3-6`, `9-14`, `17-18`, `23-25`, `32-40`, `67-75`, `109-117`, `121-123`, `135-164`). The live page is renamed to the timeline page.
- `apps/desktop/src/main/index.ts:1317-1322`.
- `apps/desktop/src/preload/index.ts`:
  - `:5-6` (archive schemas), `:27-29`, `:184-186`;
  - the `archived` branch of `cursorOfVersion` (`:304`);
  - `:315-321`, `346-366`, `388-425`, `1346-1366`.

**Renderer, whole files**
- `src/ui/archive/ArchiveView.tsx`
- `src/ui/archive/copy.ts`
- `src/archive/controller.ts`
- `src/state/archive-slice.ts`
- `src/state/adapters/archive.ts`
- `src/ui/chat/HistoryControls.tsx` (the button becomes the loading and failed rows)

**Renderer, parts**
- `src/app/views.ts:5` (`History` icon), `:12` (`"archive"` in `ViewId`), `:41-50`.
- `src/state/store.ts:12`, `36`, `75`.
- `src/boot.ts:2`, `8`, `222-241`, `477`, `508`.
- `src/global.d.ts:14-20`, `177-193`.

**i18n.** Remove from every catalog, then regenerate the keys file:
- `archive.*` (27 keys, `en.json:364-394`, plural variants per locale)
- `sidebar.views.archive`
- `shell.loading.archive`
- `chat.history.loadEarlier` (replaced by the loading row copy)

**Tests**
- **Delete whole files:**
  - `apps/desktop-renderer/tests/archive-controller.test.ts`
  - `archive-surface.test.tsx`
- **Remove the archive cases from:**
  - `apps/desktop/tests/transcript-ipc.test.ts` (`:15-17`, `57-87`, `180-335`)
  - `preload-auth.test.ts` (`:77-79`, `402`, `412`, `414`, `1530-1650`)
  - the bridge-key allowlists in `chat-panels.integration.test.ts:1814-1825`, `spend-meter.integration.test.ts:706-717` and `apps/desktop/scripts/electron-smoke.mjs:308-319`
  - `chat-panels.integration.test.ts:1240-1290` and the test at `:2725-2833`
  - `helpers/desktop-fixture.ts:443-457`
  - the core and daemon tests the audit lists: `transcript-store`, `conversation-store`, `coach-decision-transcript`, `wire-contract`, `operations`, `runtime-bundle`, `daemon-rpc-server`, `composition` and `coach-client`
- **E2E:**
  - drop the `listArchivedConversations` / `getArchivedTranscriptPage` / `deleteArchivedConversation` fake-daemon cases in the 21 specs the renderer audit lists;
  - rewrite `sidebar-pages.spec.ts:16`, `chat-core.spec.ts:54-80` (navigate to Calendar instead), `page-header-narrow.spec.ts:250`, `344-348` and `plan-creation-slice2.spec.ts:711-745`;
  - update the fixtures `fixtures/chat-desktop.ts:321-335` and `application-ui-states/fixture.ts:177-185`.
- **Windows parity:** replace `chat.history.past-list` (`:92`), `chat.history.past-viewer` (`:99`) and `chat.history.past-recovery` (`:106`) with timeline scenarios, then update the counts.
- **Tooling:** `tools/code-quality-baseline.json:454` (the `archive/controller.ts` entry).

### Kept (shared, not deleted)

- **The reset machinery stays for Telegram and the terminal app:**
  - `ConversationStore.resetConversation`, the reset intents and boundaries (`conversation-store.ts:349-409`);
  - `CoachAgent.resetSession` (`coach-agent.ts:2083-2114`);
  - the flush-pending markers;
  - Telegram `/start` (`packages/core/src/channels/telegram.ts:638-660`).
- **Compaction code is reused.** `compaction.ts`, `memory-flush.ts`, `token-utils.ts` and `history-limit.ts` serve the job and Telegram.
- **Chat infrastructure is unchanged.** The chat queue, decisions, attachments and the `"desktop"` constant (`apps/desktop-renderer/src/turn-state.ts:11`) stay.

---

## 6. Telemetry lockstep (ADR-0091)

Usage-event line numbers are on PR #1389's branch, which is not merged yet.

**Slice 1: desktop `conversation_started` goes**

On #1389's branch, `rpc-tap.ts` starts with `conversationEmpty = false` (`:29`). It sets it only from a `hasSession` result (`:52-53`) or after `resetSession` (`:55-56`). Slice 1 deletes both the session probe and New chat. Leaving the tap in place would make the event silently stop, so slice 1 removes it explicitly.

| Place | Change |
|---|---|
| `apps/desktop-renderer/src/usage-events/rpc-tap.ts:29`, `52-60` | Remove `conversationEmpty` and the `hasSession`, `resetSession` and `conversation_started` cases. `message_sent` stays. |
| `packages/coach-contract/src/usage-events.ts:130` | Remove `"conversation_started"` from the chat page's event list. Keep the event itself (`:71`), because Telegram sends it. |
| `apps/desktop-renderer/src/usage-events/types.ts:28`, `apps/desktop/src/main/usage-events-contract.ts:33` | Remove `conversation_started` from the desktop lists. |
| Tests | `usage-events-renderer.test.ts:236-245`; `apps/desktop/tests/desktop-usage-events.test.ts:315`; `apps/desktop/tests/e2e/usage-events-privacy.spec.ts:210` now expects only `message_sent`. |
| `guides/privacy.md:51` | Drop `conversation_started` from the Chat row, and rename the row "Coach". |
| `website/public/privacy.html:261` | "Desktop Chat" becomes "Desktop Coach". `conversation_started` stays on the row, marked "(versions before <slice-1 version>)". |

**Slice 2: the `archive` page goes**

| Place | Change |
|---|---|
| `apps/desktop-renderer/src/app/views.ts` | Remove `"archive"` from `ViewId` and from `VIEWS`. |
| `packages/coach-contract/src/usage-events.ts` | Remove `"archive"` from `USAGE_EVENT_PAGES` (`:26`) and `archive: { events: ["page_opened"] }` from the catalog (`:139`). |
| Event Catalog Guard | `apps/desktop-renderer/src/app/usage-event-pages.ts:8-10` (`SameUnion<ViewId, UsageEventPage>`) and `tests/usage-event-pages.test.ts`. No edit is needed: the build fails if `views.ts` and the catalog disagree. That failure is the guard. |
| Tests | `apps/desktop/tests/e2e/usage-events-privacy.spec.ts:126`, `230`, `250`, `315` open "Past chats"; they now open Calendar. |
| `guides/privacy.md` | Delete the "Past chats \| `page_opened`" row (`:52`). Add one sentence: the desktop conversation is stored in the app's local database, and Delete history removes it. |
| `website/public/privacy.html` (website repo) | Line 262: "Desktop Past chats" becomes "Desktop Past chats (versions before <slice-2 version>)". Lines 229–231: `sessions/` now covers the terminal app and Telegram only; the desktop conversation is in the local database, and legacy desktop chat files are deleted 30 days after the move. Line 374: individual pieces are deleted with Settings › Conversation & time › Delete history. |

**Later: the Worker and the website catch up**

`backend/workers/usage-events/worker.mjs` does not change with either slice:
- `DESKTOP_PAGES` (`:18`) keeps `"archive"`.
- `conversation_started` (`:54`) stays, because Telegram and older desktop versions send it.

90 days after the slice-2 release, one backend PR and one website PR land together:
- The backend PR removes `"archive"` from the Worker and from its mirror fixture `packages/core/tests/fixtures/usage-events-worker/worker.mjs:18`.
- The website PR deletes the "Desktop Past chats" row and the "versions before" note on `conversation_started`.

A local issue opened with slice 2 tracks this.

**Order of landing**
- **ADR-0091 is still in flight.** PRs #1384, #1389 and #1385 are open drafts, and website PRs #22, #23 and #24 are open. **Whichever change lands second makes the removal.**
  - If #1389 merges before slice 1, slice 1 removes the desktop `conversation_started`. If slice 1 merges first, #1389 drops it when it rebases.
  - The same rule applies to `archive` and slice 2. The `SameUnion` guard fails CI if `archive` is forgotten.
  - The `usage-events-privacy.spec.ts` expectation at `:210` catches a forgotten `conversation_started`.
- **The website goes first.** Each website change deploys before the desktop release that ships its slice. During the overlap the policy over-discloses (it still lists a page that newer apps no longer send), which is safe. The reverse order would under-disclose, which is not.
- **No event carries message text, Plan content, Activity data, keys or tokens.** The removed events carried none, and nothing is added.

---

## 7. Implementation plan

Each slice is one PR, opened as a draft. Each leaves `main` releasable. Each passes the full local CI plus the gates listed. Changes the athlete can see are checked against the boards with `verification/models/verify-design-parity/scripts/{render-boards,dom-sampler,audit-parity}.ts`. Each PR shows the board and a screenshot of the built app side by side and lists every difference.

### Slice 1: the desktop conversation never resets

- **Change:**
  - In the engine, chat id `desktop` skips freshness evaluation.
  - Remove `resetSession` from the renderer allow-list.
  - Remove New chat, its dialog, Settings › Danger and the desktop `/start`.
  - Rename the sidebar label from "Chat" to "Coach".
  - The slice-1 telemetry changes in section 6, with the website PR deployed first.
- **Unchanged:** Past chats stays. It still lists conversations archived before this release. Nothing new is archived.
- **Gates:**
  - Engine test: a `desktop` turn at 04:40 after a turn at 03:55 keeps the history, adds no "fresh session" prefix and writes no boundary. A `telegram:1` turn at the same times still resets.
  - The renderer and desktop test removals in section 5 pass.
  - Windows parity counts are updated.
  - New hidden-app E2E `chat-continues-past-daily-reset.spec.ts`: fake clock 03:55, send; advance to 04:40, send. Both turns are visible, Past chats does not gain an entry, and there is no notice text.
  - `sidebar-pages.spec.ts` asserts no "New chat" anywhere.
  - `usage-events-privacy.spec.ts` sees `message_sent` and no `conversation_started` for a first message (only once #1389 has merged).
  - Application UI states are resealed.
  - Parity is checked against the sidebar of board "Coach timeline, 1280 window".

### Slice 2: one timeline in SQLite, Past chats removed

- **Change:**
  - Kernel migration 047.
  - `SqliteConversationStore` for `desktop`.
  - The importer and verifier (section 3), with legacy files deleted 30 days after the move.
  - `getTimelinePage {anchor: latest | before(seq) | after(seq) | day(localDay), limit ≤ 50}` replaces `getTranscriptPage`.
  - `deleteConversationHistory` (section 4).
  - In the renderer: day and week dividers, the loading and failed rows, the start-of-conversation row, Jump to latest, and the projection-card order fix (§2.9).
  - Settings › Conversation & time › Delete history.
  - The section 5 deletions for this slice.
  - The slice-2 telemetry changes in section 6, with the website PR deployed first.
- **Gates:**
  - Kernel migration tests: append-only triggers (UPDATE refused; DELETE refused without an erasure row).
  - Importer golden tests on fixture homes with:
    - three conversations, with one explicit and one stale reset;
    - one Past chat deleted earlier;
    - interrupted turns;
    - decisions answered, skipped and abandoned (`new_conversation`);
    - attachments on turns in an old segment;
    - a `.flush-pending.*` marker;
    - a corrupt line;
    - Windows hashed file names.
  - The "every turn is moved once" check in §3 is asserted against the old `getTranscriptPage` and `getArchivedTranscriptPage` over each fixture, before those are deleted. This test is written first on `main` and kept as a fixture-based check.
  - Time to migrate a 64 MiB transcript is under 10 s on macOS and in the Windows VM.
  - Hidden-app E2E `coach-timeline-migrates-past-chats.spec.ts`: seed a home with three conversations and launch. All turns appear in date order under day and week dividers, there is no Past chats in the sidebar, an old attachment opens, and the coach's next reply keeps only the current segment in context (asserted on the stub provider's request).
  - Hidden-app E2E `coach-delete-history.spec.ts`:
    - Older than 90 days removes old entries, their attachment files, legacy files and the matching daily-note summary blocks.
    - Everything leaves an empty timeline and no legacy files.
  - Usage-event guard tests pass, and `usage-events-privacy.spec.ts` is updated.
  - Windows parity timeline scenarios pass.
  - Parity is checked on the boards "Coach timeline" (light, dark and 760), "Scrolled back", "Timeline parts" and "Delete history".

### Slice 3: search and jump to a date

- **Change:**
  - Migration 048 (FTS5), filled in the same transaction as each entry. A one-off backfill fills it for existing entries.
  - Startup check for FTS5 and SQLite 3.43 or later (`contentless_delete`), with the `LIKE` fallback.
  - `searchTimeline {query, limit ≤ 50, cursor}` and `listTimelineDays {month}`.
  - The header search bar (⌘F, Ctrl+F), matches marked in place, "n of m", and the jump-to-date popover.
  - The `conversation_search` model tool and the change to the recall rule.
- **Gates:**
  - Store tests for FTS: diacritics, deleted rows never returned, and results for `desktop` only.
  - FTS5 and SQLite-version check in the packaged app on macOS and in the Windows VM. The check records `sqlite_version()` in the slice-3 PR.
  - Hidden-app E2E `coach-search.spec.ts` (a match 3 months back loads, is marked and is reached with Enter) and `coach-jump-to-date.spec.ts` (days with entries have dots, and picking a day scrolls its divider to the top).
  - Engine test: `conversation_search` never returns an erased entry.
  - Parity is checked on the boards "Search" and "Jump to a date".

### Slice 4: background compaction and the 14-day training context

- **Change:**
  - The compaction job and episodes (§2.5–2.6).
  - The watermark in `coach_context_state` (§2.7).
  - Removal of the turn-time trim and `overwriteHistory` for `desktop`.
  - The `# Training context (last 14 days)` block replacing the athlete snapshot.
  - The ADR-0038 block 2 budget of ~8k.
  - The maintenance budget and spend-meter rows.
  - `CONVERSATION_RULES`.
- **Gates (engine tests with a stub provider):**
  1. A turn never waits for a slow summarizer: turn latency with a 60 s summarizer equals latency without one.
  2. A new athlete turn aborts the job, which reschedules and commits after the turn.
  3. A cut never splits a decision pair or a turn.
  4. Three failures commit a `digest` episode.
  5. Issue 467's repro (`packages/engine/tests/soft-threshold-flush.test.ts`), adapted to SQLite: a restart between flush and commit never re-flushes flushed entries.
  6. Prompt snapshot test: the exact order of §2.3, and block 2 byte-identical across two turns on the same local day with no sync.
  7. Budget test: the whole prompt is ≤ 50k at W = 200k with a 500-turn history.
  8. A synthetic 500-turn conversation stays under `T` after compaction, and no summary input contains an episode.
- **Hidden-app E2E** `coach-long-conversation.spec.ts` with the stub provider: 120 turns, then the athlete asks about turn 3. The provider request contains an episode for turn 3's range and a `conversation_search` tool call, and the UI shows nothing about compaction.
- **Optional manual check.** A replay of a 300-turn conversation against the operator's provider, recording cache-hit ratio and compaction cost. It runs only with the operator's go-ahead, because it spends their key.

---

## Research: what we copy and what we avoid

The full report, with 51 sources, is [docs/research/2026-12-04-long-horizon-chat.md](../research/2026-12-04-long-horizon-chat.md). It was checked on 2026-12-04, with OpenClaw at `c99635f`, Letta at `56ba9c25` and the OpenAI Agents SDK at `050b5b2`.

**Copied**

- **One append-only log, with compaction recorded as a row.**
  - OpenClaw keeps one session per direct chat. A `compaction` entry stores the summary, `firstKeptEntryId` and `tokensBefore`, and the full history stays on disk ([schema.md](https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/docs/reference/session-management-compaction/schema.md)).
  - OpenClaw's default reset mode is now `none`. Its early-2026 daily reset at 04:00 is the same mistake we are removing ([session.md](https://docs.openclaw.ai/concepts/session)).
  - It moved transcripts from JSONL to an append-only SQLite store ([store.md](https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/docs/reference/session-management-compaction/store.md)).
- **Compact after the reply, and let a new turn cancel it.** In OpenClaw the reply goes out first and maintenance runs later, and a foreground turn cancels it. On a summarizer timeout it commits without a summary instead of stalling ([compaction.md](https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/docs/reference/session-management-compaction/compaction.md)).
- **Background swap.** Anthropic's on-demand compaction recipe: record how many messages were sent, keep chatting, then replace exactly those messages ([compaction-background](https://platform.claude.com/docs/en/build-with-claude/compaction-background)). We do the same by `seq` range, with any provider.
- **Cuts keep tool pairs whole.** Compacting inside an open tool call is a 400 error ([compaction-on-demand](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand)). OpenClaw and Letta move the cut to avoid it.
- **Re-inject durable context from disk.** After compaction, Claude Code re-reads CLAUDE.md and auto memory ([context-window](https://code.claude.com/docs/en/context-window)). Our block 2 re-injects memory and the 14-day block, so the summarizer is told to leave them out.
- **A cache breakpoint after the stable system prompt.** Only what follows it is re-cached after compaction ([compaction-threshold](https://platform.claude.com/docs/en/build-with-claude/compaction-threshold); ADR-0038).
- **A searchable full history, plus small profile memory shown every turn.** Letta's `conversation_search` and core memory blocks ([base.py](https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/functions/function_sets/base.py)). MemGPT's recall storage keeps messages indefinitely ([arXiv:2310.08560](https://arxiv.org/abs/2310.08560) §2.2).
- **A cheap summarizer.** Letta writes summaries with a cheap model by default. Our compact role defaults to a cheap model: Haiku on Anthropic and the Claude CLI, a flash model on OpenRouter (`runtime-config.ts:191-195`).

**Avoided**

- **Daily or idle resets** (OpenClaw before 2026, and ours).
- **Compaction that blocks the turn.**
  - OpenClaw's pre-inference compaction hit a 360 s watchdog ([#205566](https://github.com/openclaw/openclaw/issues/205566)).
  - `/stop` during compaction dropped a message ([#201124](https://github.com/openclaw/openclaw/issues/201124)).
  - The OpenAI Agents SDK's compaction session holds up the run ([source](https://github.com/openai/openai-agents-python/blob/050b5b2a93da8cd3f320cc9c9fc6fc2eceae42a0/src/agents/memory/openai_responses_compaction_session.py)).
  - Our own trim compaction runs inside the turn and charges its budget (`coach-agent.ts:982-1031`).
- **Summaries of summaries.**
  - OpenClaw's `qualityDegraded` summaries drop older details.
  - MemGPT is recursive by design.
  - Claude Code issue [#108876](https://github.com/anthropics/claude-code/issues/108876) reports summaries piling up.
- **Losing the agent's own actions.** In Claude Code [#63601](https://github.com/anthropics/claude-code/issues/63601), the model blamed the user for its own edits after compaction. Our summaries must keep the coach's own Plan changes and commitments.
- **Provider-signed compaction blocks as the stored record.** They work on Anthropic only. We support OpenAI, OpenRouter and local models, so the summary text we store is our own.
- **Memory editing in the hot path, or by unvalidated overwrite.**
  - MemGPT reports weak function calling and early-stopping paging (§3.2).
  - OpenClaw [#203373](https://github.com/openclaw/openclaw/issues/203373) reports MEMORY.md truncated to 1 byte (unconfirmed cause).
  - Our flush keeps its existing shrink detector (`memory-flush.ts:242-257`).
- **Deleting transcripts by age by default.** Claude Code deletes transcripts after 30 days ([sessions](https://code.claude.com/docs/en/sessions)). A coaching relationship keeps its history until the athlete deletes it.
- **Vector search, for now.** Training data is structured and re-injected fresh each turn. Keyword FTS covers recall of what was said.

---

## Considered options

1. **Keep multiple conversations and only hide the buttons.** Rejected. The 04:00 reset would still cut the thread, and Chat would still stop at the last boundary.
2. **Keep the JSONL files, stop the resets and page across boundaries.** This is the cheapest option. Rejected because:
   - every page read loads the whole transcript (`transcript-store.ts:2270-2340`);
   - deleting a range means rewriting the file;
   - search needs an index;
   - the flush watermark has no durable home;
   - an endless thread makes all of these worse every day.
3. **Use provider-native compaction** (Anthropic `compact_20260112` or on-demand). Rejected: it is Anthropic-only, its blocks are signed, and it runs inside the request.
4. **Use a Letta-style agent that edits its own memory blocks every turn.** Rejected: it adds tool calls to every turn and has failure modes that are already documented. The existing flush and memory files stay.
5. **Merge Telegram and the desktop into one thread now.** Deferred. Both share memory today. Merging them changes Telegram's `/start` and its session file names (`packages/core/src/channels/telegram-sessions.ts:16-39`). That needs its own ADR.

## Consequences

**Good**
- The athlete has one relationship with no daily cliff.
- History is never silently hidden.
- Issue 467 is fixed for the desktop.
- New-chat races go away for good: uncertain resets, reset-blocked work and the session probe, plus their tests.
- Paging, search and deletion become indexed SQL instead of whole-file rewrites.

**Costs**
- A schema migration that touches every athlete's history. It is guarded by verification and by keeping the legacy files for 30 days.
- One cache rebuild per compaction.
- A background spend of at most 12 cheap-model calls a day, on the athlete's key.
- Block 2 grows to ~8k tokens.

**Divergence**
- The iPhone (ADR-0081) keeps New conversation and History. This ADR does not change it. Bringing the iPhone in line is a separate decision.

**Telegram and the terminal app are unchanged**
- They keep JSONL, `/start`, the daily reset and the in-RAM watermark.
- The reset code stays for them.

**Follow-ups this ADR creates**
- ADR-0094, "Proactive coach cards" (§2.9).
- A local issue to remove `archive` and the older-version notes from the Worker and the website 90 days after the slice-2 release (§6).
- A decision on Telegram and desktop sharing one thread.

## Choices the operator may want to change

These have defaults in this ADR. The operator can overrule any of them in review.

1. **Legacy desktop chat files are deleted 30 days after a verified move.** The alternative is to keep them until Delete history.
2. **Delete history offers 90 days, 1 year and Everything.** There is no per-day or per-message delete.
3. **The maintenance budget is 12 background model calls per local day.** After that, compaction writes plain digests.
4. **Telegram stays a separate thread** (option 5).
