# One never-ending chat: how OpenClaw, Claude Code, Letta and others handle it

Research for the ADR on one chat per athlete, accessed 2026-12-04. Source code is pinned to OpenClaw `c99635f`, Letta `archive` branch `56ba9c25` and OpenAI Agents SDK `050b5b2`. `[n Lx]` means source n, line x. Anything a primary source does not confirm is marked **unverified**. Source wording is paraphrased throughout.

## 0. Where the brief's assumptions are out of date

- **OpenClaw no longer resets sessions by default.** The reset mode is now `none`: the session continues and compaction keeps it bounded [4 L26]. In early 2026 it reset daily at 04:00 [10 L106, L152].
- **OpenClaw transcripts moved from JSONL to SQLite.** They are now an append-only tree in a per-agent SQLite store; JSONL is legacy or archive only [5 L9-12, L43-54][10 L67].
- **Letta V1 is archived.** Letta Code now keeps memory in "MemFS", git-backed markdown files [34][35].
- **"Microcompaction" is not a documented Claude Code term.** The docs only mention clearing old tool results, counted as an expected cache rebuild [20]. The name and any thresholds are **unverified**.

## 1. OpenClaw

**How it works**
- **Sessions and log.** Direct messages map to `agent:<agentId>:main`. `/new` and `/reset` write a reset boundary; daily (`atHour` 4) and idle resets are opt-in [4 L15-28][11]. Entries form a tree (`id`, `parentId`). A `compaction` entry stores the summary, `firstKeptEntryId` and `tokensBefore`. The model sees the latest summary plus later messages, and the full history stays on disk [4 L76-92][2 L22].
- **Trigger.** Compaction starts at min(85% of window, window − reserve). The reserve is 20,000 tokens, capped at a quarter of the window. It also runs after a provider overflow error, then retries [1 L91-93][2 L47, L96].
- **Summary.**
  - At most 16,000 chars (`maxSummaryChars`). A manual `/compact` keeps the last 20,000 tokens verbatim (`keepRecentTokens`) [1 L345][2 L116].
  - The cut never splits a tool call from its result. The summary keeps a bounded copy of the latest human request, and identifiers stay exact under the `strict` policy [2 L39][1 L31, L383].
  - Summarizer input is capped at 160,000 chars (~40k tokens), with tool results cut to 2,000 chars [1 L23-25].
- **Memory flush.** A silent `NO_REPLY` turn on a private copy of the conversation [3 L28-33][6 L13-38].
  - It runs 4,000 tokens before compaction (`softThresholdTokens`), or once the transcript reaches 2 MiB.
  - It may only append to `memory/YYYY-MM-DD.md`; `MEMORY.md` is read-only during the flush.
  - It runs once per cycle, and a failure does not block compaction [3 L74].
- **Tool-result pruning** (`cache-ttl` mode; TTL 5 min, 1 h on Anthropic) [7]: skipped under ~30% context use; results over 4,000 chars keep their first and last 1,500; full clear at ≥50% use with ≥50,000 prunable chars; the last 3 assistant turns are never pruned. Direct Anthropic calls use the API's `clear_tool_uses_20250919` with `clear_at_least` = max(12,500 tokens, 5% of window).
- **Memory search.** Hybrid search over `MEMORY.md` and `memory/*.md`: vector 0.7 + BM25 0.3, MMR λ 0.7, 30-day half-life, 400-token chunks with 80 overlap, up to 6 results [9 L164-168, L289][8].

**Copy:**
- The append-only log with compaction as just another row; tool-pair-safe cuts; the pending request kept in the summary.
- Compaction after delivery: the reply goes out first, and a new foreground turn cancels the maintenance [2 L98-104].
- "Warm request" compaction: the session's cached prefix plus one summary instruction, about the cost of one cached turn [1 L192-212].
- On summarizer timeout, commit without a summary instead of stalling [1 L157].

**Avoid:** the blocking pre-inference path [2 L51]; daily or idle resets; model-written memory with broad file access; vector search for now (structured data is injected fresh each turn).

## 2. Claude Code and the Anthropic API

**Claude Code**
- **Trigger.** By default compaction runs at the model's context limit. On native 1M models the `auto` window is 400K, so compaction runs at ~367K; with a full 1M window it runs at ~967K [14]. The ~33K headroom is our own arithmetic. The window is set with `/autocompact` or `CLAUDE_CODE_AUTO_COMPACT_WINDOW` [14][18].
- **Idle and background compaction.** Idle compaction is on by default. It needs the 1h cache TTL, ≥200,000 tokens of context (minimum 100,000) and about an hour idle, and it runs before the cache expires [15]. The request-header docs also mention summaries written in the background ahead of a compaction [16].
- **What survives.**
  - The compaction prompt is not published. The docs say the summary keeps the user's requests and key code snippets, and that early detailed instructions can be lost [12].
  - CLAUDE.md and auto memory are re-read from disk.
  - Up to 5 recent files and the skill bodies (5K tokens each, 25K total) are re-injected [13].
  - `/compact <focus>` and a "Compact Instructions" section in CLAUDE.md steer the summary. `PreCompact`/`PostCompact` hooks exist, and `SessionStart` hooks matching `compact` re-add context [49][13].
- **On disk.** JSONL at `~/.claude/projects/<project>/<session-id>.jsonl`, in an internal format [17].
  - Compact boundaries are entries in that file: a changelog fix mentions sessions whose last entry is a compact boundary [50]. The SDK emits `compact_boundary {trigger, pre_tokens}` [19].
  - Pre-compaction history staying in the file is implied, not stated: `CLAUDE_CODE_TRANSCRIPT_LOCAL_GC` (only for `-p` and Agent SDK sessions) removes it above 5 MB [18].
  - Transcripts are deleted after 30 days (`cleanupPeriodDays`) [17].
- **Cache.** Compaction invalidates the cached conversation. The summary call reuses the cached prefix, so it is cheap while the cache is warm and expensive after it expires [16].

**Anthropic API (beta)**
- **Context editing** (`context-management-2025-06-27`) [26]:
  - `clear_tool_uses_20250919`: `trigger` 100,000 tokens, `keep` 3, `clear_at_least`, `exclude_tools`, `clear_tool_inputs:false`.
  - `clear_thinking_20251015`: keeps the last 1 turn of thinking by default.
  - Edits happen server-side, and the client keeps the complete history. Clearing invalidates the cache from that point on.
- **Threshold compaction** (beta `compact-2026-01-12`, edit `compact_20260112`) [22]:
  - Parameters: `trigger` 150,000 tokens (minimum 50,000), `pause_after_compaction`, and `instructions`, which replace the default prompt.
  - It runs inside the request that crosses the threshold.
  - Put a `cache_control` breakpoint at the end of the system prompt so only the summary is re-cached.
- **On-demand compaction** (`compact-2026-09-04`; overview in [21]) [23][24]:
  - It returns a signed block that must be sent back unchanged, and it cannot be combined with `context_management`.
  - Asking it to compact with an open tool call is a 400 error; cut points must keep each tool call with its result [25]. A failed summary is a 200 with empty content.
  - Background swap: record how many messages were sent, keep chatting on the full history, then replace exactly those messages with the summary [24].

**Copy:** idle compaction while the cache is warm; the background swap (provider-neutral); re-injecting durable context from disk; boundary markers in the log; a cache breakpoint after the stable system prompt.

**Avoid:** deleting transcripts by age or size; threshold compaction inside the athlete's request; signed Anthropic blocks as the stored record (OpenAI, OpenRouter and local models can't use them, so keep our own summary text in SQLite).

## 3. Letta / MemGPT

**How it works**
- **MemGPT paper.**
  - §2.1: the context holds read-only system instructions, a fixed-size "working context" that only functions can write, and a FIFO queue headed by a recursive summary.
  - §2.2 gives example values only: a warning at about 70% of the window, and a flush at 100% that evicts about 50% into recall storage, where messages are kept indefinitely. The new summary is built from the old summary plus the evicted messages.
  - Archival storage is a database searched by vector similarity [27].
- **Letta V1 code.**
  - Summarization triggers at 0.9× the window [28 L81-83].
  - It evicts ≥30% of messages, adding 10% at a time until the rest fits in 70% of the window. It cuts only at assistant messages and never evicts a pending approval. The summary is clipped at 50,000 chars, and a cheap model writes it by default [31 L116-188][30 L55-82].
  - The pre-eviction warning tells the agent to save memories and keep the alert from the user. It is off by default [28 L414-421][29 L98-103].
- **Tools.** `conversation_search`, `archival_memory_insert/search`, `core_memory_append/replace`, and the v2 `memory_insert/replace/rethink` [28 L115-143][32].
- **Block limits.** These conflict: V1 code uses 20,000 chars for persona and human and 100,000 generic [28 L433-435], while the docs' examples use 5,000 [37].
- **Sleep-time agents.** `enable_sleeptime` hands memory management to a background agent [33a L318]. The server creates that group with `sleeptime_agent_frequency=5`, so it runs every 5 turns [51 L784][33b L139-145].
- **Letta Code.** Root MemFS files load into the system prompt every turn. "Dreaming" subagents run after N steps or on compaction, without interrupting the active conversation [35][36].

**Copy:** a searchable full timeline (`conversation_search`); small capped profile blocks shown every turn; background consolidation triggered by compaction; a cheap summarizer.

**Avoid:** memory-editing tool calls in the hot path (the paper reports weak function calling, early-stopping paging, nested-lookup drop-off, §3.2 [27]); a recursive summary as the only long-term store.

## 4. Others

- **OpenAI Agents SDK** [38][39]:
  - Sessions prepend the full history by default, and `session_input_callback` can reshape it.
  - `OpenAIResponsesCompactionSession` compacts once there are ≥10 non-user items [39 L37-70]. The docs warn that auto-compaction holds up run completion and streaming.
  - **Avoid** count-based, synchronous compaction.
- **ChatGPT memory** [40]: editable saved memories plus a chat-history summary consulted when useful; internals **unverified**. **Copy** the explicit-facts/fuzzy-recall split.

## 5. Known failure modes

1. **Drift from summarizing summaries.** OpenClaw rewrites the previous summary together with new messages. When its quality audit fails, it stores a `qualityDegraded` summary that may drop older details, identifiers and pending requests [2 L129-130]. MemGPT's summary is recursive by design [27]. A Claude Code issue (#108876, open) reports summaries piling up [47].
2. **Instructions and the agent's own actions are lost.** In Claude Code issue #63601 (closed), compaction dropped Write/Edit history, so the model blamed the user for its own edits, while the JSONL still held the truth [45]. In #111985 (open), a CLAUDE.md language rule was ignored right after compaction [46].
3. **Compaction blocks or loses the turn.** In OpenClaw #205566 (open), compaction before the reply hit a 360 s watchdog [42]. In #201124 (open), `/stop` during compaction dropped the user's message [41]. There are thrashing reports: OpenClaw #149689 (open), 38 compactions in one turn [44]; Claude Code #108118 (open) [48].
4. **The memory flush writes junk.** OpenClaw #203373 (open, user report) says `MEMORY.md` was cut to 1 byte or rolled back to a stale copy. It blames a "short-term-promotion" write path, while the current flush prompt makes `MEMORY.md` read-only [6 L20-21]. The cause is unconfirmed, but the risk is real: memory was overwritten with no validation [43].
5. **Broken tool pairs and caches.** Compacting inside an open tool call is an API 400 error [23]; OpenClaw and Letta move the cut to avoid it [2 L39][31 L133]. Every compaction or tool clear invalidates the cached conversation, and without a breakpoint it also invalidates the system prompt cache [16][22][26].

## 6. What this means for the ADR

- **Storage and context.** One append-only SQLite timeline, never deleted; a summary is a row with `firstKeptMessageId` and `tokensBefore`. Context = stable system prompt + latest summary + verbatim tail + fresh training data placed after the cached prefix.
- **Timing.** Compact in the background after delivery or when idle, while the cache is warm; swap by message count; a new athlete turn cancels it; only overflow may block.
- **Content.** The summarizer skips re-injected data and keeps the coach's plan changes, commitments, preferences and open questions, with a quality check that falls back to the previous summary. Profile facts are athlete-visible and validated or append-only.

## Sources

1. OpenClaw `docs/concepts/compaction.md` @c99635f: https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/docs/concepts/compaction.md (rendered: https://docs.openclaw.ai/concepts/compaction)
2. https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/docs/reference/session-management-compaction/compaction.md
3. https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/docs/reference/session-management-compaction/housekeeping.md
4. https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/docs/reference/session-management-compaction/schema.md
5. https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/docs/reference/session-management-compaction/store.md
6. https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/extensions/memory-core/src/flush-plan.ts
7. https://docs.openclaw.ai/concepts/session-pruning
8. https://docs.openclaw.ai/concepts/memory ; https://docs.openclaw.ai/concepts/memory-search ; https://docs.openclaw.ai/reference/memory-config
9. https://github.com/openclaw/openclaw/blob/c99635f71b268945168eeddfbcc5f75b0f9a260b/src/agents/memory-search.ts
10. OpenClaw `docs/concepts/session.md`, early 2026 version (@223eee0a): https://github.com/openclaw/openclaw/blob/223eee0a20c4dad4e7764cb96fbe8ba05db04b5f/docs/concepts/session.md
11. https://docs.openclaw.ai/concepts/session
12. https://code.claude.com/docs/en/how-claude-code-works ("When context fills up")
13. https://code.claude.com/docs/en/context-window ("What survives compaction")
14. https://code.claude.com/docs/en/model-config ("Default auto-compact thresholds", "Compaction near 400K on a 1M model")
15. https://code.claude.com/docs/en/settings-reference#idlecompaction
16. https://code.claude.com/docs/en/prompt-caching ("Compacting the conversation"); the background-summary remark is in the `x-claude-code-compaction` header doc: https://code.claude.com/docs/en/llm-gateway-protocol
17. https://code.claude.com/docs/en/sessions ("Where transcripts are stored")
18. https://code.claude.com/docs/en/env-vars (`CLAUDE_CODE_TRANSCRIPT_LOCAL_GC`, `DISABLE_AUTO_COMPACT`, `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`)
19. https://code.claude.com/docs/en/agent-sdk/typescript (`SDKCompactBoundaryMessage`)
20. https://code.claude.com/docs/en/costs ("expected rebuild (compaction or tool-result clearing)")
21. https://platform.claude.com/docs/en/build-with-claude/compaction
22. https://platform.claude.com/docs/en/build-with-claude/compaction-threshold
23. https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand
24. https://platform.claude.com/docs/en/build-with-claude/compaction-background
25. https://platform.claude.com/docs/en/build-with-claude/compaction-keep-recent-turns
26. https://platform.claude.com/docs/en/build-with-claude/context-editing
27. Packer et al., "MemGPT: Towards LLMs as Operating Systems", arXiv:2310.08560v2, §2.1-2.2, §3.2: https://arxiv.org/abs/2310.08560
28. https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/constants.py
29. https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/settings.py
30. https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/summarizer/summarizer_config.py
31. https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/services/summarizer/summarizer_sliding_window.py
32. https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/functions/function_sets/base.py
33. (a) https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/schemas/agent.py ; (b) https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/groups/sleeptime_multi_agent_v4.py
34. https://github.com/letta-ai/letta (README: V1 archived, code moved to letta-ai/letta-code)
35. https://docs.letta.com/concepts/memfs
36. https://docs.letta.com/letta-code/memory
37. https://docs.letta.com/guides/agents/memory-blocks
38. https://openai.github.io/openai-agents-python/sessions/
39. https://github.com/openai/openai-agents-python/blob/050b5b2a93da8cd3f320cc9c9fc6fc2eceae42a0/src/agents/memory/openai_responses_compaction_session.py
40. https://help.openai.com/en/articles/8590148-memory-faq
41. https://github.com/openclaw/openclaw/issues/201124
42. https://github.com/openclaw/openclaw/issues/205566
43. https://github.com/openclaw/openclaw/issues/203373
44. https://github.com/openclaw/openclaw/issues/149689
45. https://github.com/anthropics/claude-code/issues/63601
46. https://github.com/anthropics/claude-code/issues/111985
47. https://github.com/anthropics/claude-code/issues/108876
48. https://github.com/anthropics/claude-code/issues/108118
49. https://code.claude.com/docs/en/hooks (`PreCompact`, `PostCompact`)
50. https://code.claude.com/docs/en/changelog (fix for resumed sessions whose last entry is a compact boundary)
51. https://github.com/letta-ai/letta/blob/56ba9c25552605eec89de8ed3dc6394b625c1993/letta/server/server.py
