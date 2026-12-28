# Architecture

## How it works

```
┌─────────────────────────────────────────────────────────┐
│                          You                            │
│                 Desktop app / Telegram                  │
└────────────────────────────┬────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────┐
│                    Enduragent coach                     │
│                                                         │
│  ┌──────────────┐  ┌─────────────┐  ┌───────────────┐   │
│  │ Coaching     │  │ Cycling     │  │ Memory        │   │
│  │ persona &    │  │ logic       │  │ goals, notes, │   │
│  │ domain skills│  │ zones, plans│  │ preferences   │   │
│  └──────────────┘  └─────────────┘  └───────────────┘   │
│                                                         │
│  ┌──────────────────────────────────────────────────┐   │
│  │                Intervals.icu API                 │   │
│  │ fitness · fatigue · form · rides · push workouts │   │
│  └──────────────────────────────────────────────────┘   │
└────────────────────────────┬────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────┐
│             LLM  (Claude / GPT / Gemini)                │
│      Interprets data + coaching knowledge → response    │
└─────────────────────────────────────────────────────────┘
```

1. **You send a message** — in the desktop app or Telegram ("Build me a 12-week gran fondo plan", "What should I ride today?")
2. **The coach reads your history** — goals, past conversations, injury notes, and preferences stored locally on your machine
3. **It pulls your real data** — current fitness, fatigue, form, recent rides, FTP, and zones from intervals.icu
4. **It runs cycling logic** — zone calculations, periodization models, feasibility checks, workout structure — all deterministic, no guessing
5. **An LLM puts it together** — Claude, GPT, or Gemini interprets everything and responds like a knowledgeable coach
6. **Workouts land on your calendar** — structured intervals pushed to intervals.icu, which syncs to Garmin, Wahoo, Hammerhead, COROS, Suunto, and Zwift

## What the agent can do

### Cycling logic (runs locally, no API calls)

- **Zone calculator** — 6 power zones from FTP (Z1 Recovery through Z6 VO2max)
- **Plan builder** — periodized training plan from athlete profile (linear, block, reverse linear, polarized, pyramidal models)
- **Feasibility check** — assesses whether FTP or W/kg targets are realistic
- **Sample weeks** — generates weekly workout templates by volume tier with hard session spacing

### intervals.icu integration

- Fetch athlete profile (FTP, weight, max HR, zones)
- Fetch recent activities (load, intensity, duration)
- Fetch wellness data (fitness, fatigue, form, HRV, resting HR, sleep)
- Push workouts to calendar → auto-syncs to Garmin, Wahoo, Hammerhead, COROS, Suunto, and Zwift

### Memory

File-based under `~/.enduragent/`:
- `memory/MEMORY.md` — long-term: goals, injury history, preferences
- `memory/2026-04-13.md` — daily conversation notes

The agent reads memory at the start of each conversation and writes to it when significant decisions are made (new goal, plan change, injury).

Conversations with the coach live in the local database under `~/.enduragent/store/`.

## Repository layout

A monorepo. Sport-agnostic infrastructure lives in `core`; each sport implements the Sport contract
it publishes; the desktop app and its Telegram bot are front ends over the same engine.

```
packages/
  core/                # Sport-agnostic infrastructure: agent loop, memory, secrets,
                       # channels, LLM, intervals.icu. Publishes the Sport contract.
  kernel/              # Portable compute, store and Reference kernel; I/O via injected ports
  kernel-node/         # Node host adapter for the kernel (node:sqlite / node:fs / WebCrypto)
  engine/              # Coaching engine boundary and sport contract
  coach/               # Node composition root for Reference-layer sync orchestration
  coach-contract/      # Engine/UI seam: CoachEngine interface, schemas, TurnEvent, exit codes
  coach-client/        # WebSocket client for the coaching contract
  coach-cli/           # Terminal surface
  sport-cycling/       # Cycling: soul, skills, tools, schemas
  sync-intervals-icu/  # Archive-first intervals.icu source for the Reference layer
  sync-file-import/    # File source (.fit / .tcx / .gpx) for the Reference layer
apps/
  desktop/             # Electron main process
  desktop-renderer/    # Desktop UI
skills/                # Markdown domain knowledge, loaded into the system prompt
SOUL.md                # Coaching persona
```

## Development

```bash
pnpm build   # build every package
pnpm check   # full workspace verification
pnpm test    # vitest
```

## Tech stack

| Dependency | Version | Purpose |
|-----------|---------|---------|
| [Vercel AI SDK](https://sdk.vercel.ai/) | 6.x | Model-agnostic LLM interface with tool calling |
| [intervals-icu-api](https://github.com/yerzhansa/intervals-icu-api) | local | TypeScript client for intervals.icu |
| [grammY](https://grammy.dev/) | 1.x | Telegram bot framework |
| [Zod](https://zod.dev/) | 4.x | Schema validation |
| [oxlint](https://oxc.rs/) | 1.x | Linter |
| [oxfmt](https://oxc.rs/) | 0.x | Formatter |
| [TypeScript](https://www.typescriptlang.org/) | 6.x | Type system |
| [Vitest](https://vitest.dev/) | 4.x | Testing |
