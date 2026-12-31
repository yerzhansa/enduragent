// Source facts, model specifications, rules, witnesses, and covered code anchors
// for the desktop Coach timeline in SQLite (ADR-0093): its writers, Delete
// history, and the memory flush watermark.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "timeline-writers" | "flush-watermark";

export type WritersFlag =
  | "CardAnswerWaitsForMove"
  | "CardPostWaitsForMove"
  | "CardResolveWaitsForMove"
  | "CardSourcesStartAfterMove"
  | "OperationsPublishedAfterStartupMove"
  | "ImportFinishesErasureFirst"
  | "LeftoverLegacyFilesMeanUnfinishedErasure"
  | "PauseHoldsCardWrites"
  | "PauseWaitsForRunningCardWrites"
  | "PauseStopsCompaction"
  | "PauseWaitsForRunningCompaction"
  | "ResolveNeedsPostedCard"
  | "ErasureBoundedBySeq"
  | "FailedEraseKeepsWritersPaused"
  | "EraseKeepsCardsWithReceipts";

export type WatermarkFlag =
  | "FailedFlushAfterWriteAdvancesWatermark"
  | "FlushFailureWithoutWriteKeepsWatermark"
  | "ExhaustedBudgetKeepsWatermark"
  | "SaveWithTooFewCallsWaits"
  | "FlushWindowStartsAtWatermark"
  | "EachPartHasItsOwnFlush"
  | "OldestPartFlushesFirst"
  | "FirstWriteMovesWatermarkToPartEnd"
  | "StoppedPartHoldsNewerParts"
  | "FurtherFlushKeepsSummaryCalls"
  | "LaterJobKeepsSummaryCalls"
  | "BrokenOffFlushIsRemembered"
  | "OnlyOlderPartsAreRemembered"
  | "OlderPartMemoryNamesItsStretch"
  | "NewDayForgetsOlderPart"
  | "NewCoachForgetsOlderPart"
  | "FlushWindowSkipsLegacyFlushed"
  | "DesktopTurnsSkipInRamFlusher"
  | "WatermarkMovesAtFirstWrite"
  | "EraseKeepsUnflushedWindow"
  | "LegacyFlushedAnchoredOnLiveEntry";

export type FlagName = WritersFlag | WatermarkFlag;
export type FlagMap = Record<string, boolean>;

export interface Source {
  read(file: string): string;
  block(file: string, needle: string, nth?: number): string;
  call(file: string, needle: string): string;
  statement(file: string, needle: string): string;
  code(text: string): string;
}

export interface FlagFact {
  readonly name: FlagName;
  readonly says: string;
  readonly read: (source: Source) => boolean;
}

export interface BreakCause {
  readonly when: (flags: FlagMap) => boolean;
  readonly fixedWith: Partial<Record<FlagName, boolean>>;
  readonly finding?: string;
  readonly because: string;
}

export interface RuleFact {
  readonly name: string;
  readonly says: string;
  readonly harm: string;
  readonly breaksWhen: readonly BreakCause[];
  readonly breakWith: readonly Partial<Record<FlagName, boolean>>[];
  readonly witness: string;
}

export interface Covered {
  readonly file: string;
  readonly kind: "block" | "call" | "statement";
  readonly needle: string;
  readonly nth?: number;
  readonly models: string;
}

export interface ModelSpec {
  readonly name: ModelName;
  readonly dir: string;
  readonly module: string;
  readonly flags: readonly FlagFact[];
  readonly rules: readonly RuleFact[];
  readonly steps: Readonly<Record<string, string>>;
}

const WIRING = "packages/coach/src/coach-timeline/wiring.ts";
const DELETE = "packages/coach/src/coach-timeline/delete-history.ts";
const IMPORTER = "packages/coach/src/coach-timeline/importer.ts";
const IMPORT_PLAN = "packages/coach/src/coach-timeline/import-plan.ts";
const CARDS = "packages/coach/src/coach-timeline/cards.ts";
const STORE = "packages/coach/src/coach-timeline/sqlite-conversation-store.ts";
const CONTEXT_PORT = "packages/coach/src/coach-timeline/context-port.ts";
const ROUTER = "packages/coach/src/coach-timeline/conversation-router.ts";
const REPOSITORY = "packages/kernel/src/coach-timeline/repository.ts";
const SQLITE = "packages/kernel-node/src/sqlite/database.ts";
const SCHEDULER = "packages/engine/src/agent/compaction-scheduler.ts";
const JOB = "packages/engine/src/agent/compaction-job.ts";
const SUMMARY = "packages/engine/src/agent/episode-summary.ts";
const MEMORY_FLUSH = "packages/engine/src/agent/memory-flush.ts";
const FLUSHER = "packages/engine/src/agent/chat-memory-flusher.ts";
const AGENT = "packages/engine/src/agent/coach-agent.ts";
const COMPOSITION = "packages/coach/src/composition.ts";
const PROACTIVE = "packages/coach/src/proactive-cards/wiring.ts";
const PLAN_CALENDAR = "packages/coach/src/plan-calendar-operations.ts";
const SESSION_LOCK = "packages/engine/src/agent/session-lock.ts";
const CONTINUOUS = "packages/engine/src/agent/continuous-conversation.ts";
const MEMORY_TOOLS = "packages/engine/src/sport/memory-tools.ts";
const SYNC_PROBLEM = "packages/coach/src/proactive-cards/sync-problem.ts";
const RIDE_DEBRIEF = "packages/coach/src/proactive-cards/ride-debrief.ts";
const REVIEW = "packages/coach/src/plan-calendar-review.ts";

const WRITE_ONCE_MOVED = "const writeOnceMoved = <T>(";
const LOCK_PAUSING = "const lockPausingWriters = <T>(";
const RESUME_WRITERS = "const resumeWriters = (pauses: number) =>";
const CUT = "async function cutBeforeSplitPairs(";
const FLUSH_BEFORE_WRITE = "const beforeWrite = async (): Promise<void> =>";
const ERASE = "async erase(erasure: CoachTimelineErasure)";
const LEGACY_FLUSHED = "async readLegacyFlushedThroughSeq() {";

const writeOnceMovedChecksMove = (s: Source): boolean =>
  /isMigrated\s*\(\s*await\s+migrationState\s*\(\s*\)\s*\)\s*\?\s*work\s*\(\s*\)\s*:\s*otherwise/.test(
    s.code(s.statement(WIRING, WRITE_ONCE_MOVED)),
  );

const cardsObject = (s: Source): string => s.code(s.block(WIRING, "const cards: CoachCards = {"));

const lockPausing = (s: Source): string => s.code(s.statement(WIRING, LOCK_PAUSING));

const insideSessionLock = (s: Source): string => {
  const fn = lockPausing(s);
  const at = fn.indexOf("withSessionLock(");
  return at === -1 ? "" : fn.slice(at);
};

const cardsOpCallsWriteOnceMoved = (s: Source, op: "post" | "resolve"): boolean =>
  writeOnceMovedChecksMove(s) &&
  new RegExp(`\\b${op}\\s*:\\s*\\([^)]*\\)\\s*=>\\s*writeOnceMoved\\s*\\(`).test(cardsObject(s));

const afterLock = (s: Source): string => {
  const fn = lockPausing(s);
  const at = fn.search(/\}\s*\)\s*\.finally\s*\(/);
  return at === -1 ? "" : fn.slice(at);
};

const resumeWritersReleasesBoth = (s: Source): boolean => {
  const resume = s.code(s.statement(WIRING, RESUME_WRITERS));
  return (
    /compaction\.turnEnded\s*\(\s*\)/.test(resume) && /cardWrites\.release\s*\(\s*\)/.test(resume)
  );
};

const FLUSH_EACH_PART = "async function flushEachPart(";
const SUMMARIZE_EPISODE = "export async function summarizeEpisode(";
const SUMMARY_MAX_CALLS = "export const EPISODE_SUMMARY_MAX_CALLS =";

const SAVED_PART =
  /const\s+saved\s*=\s*result\s*===\s*"flushed"\s*\|\|\s*result\s*===\s*"broken-off"\s*;/;
const ATTACH = "attach(runner: CompactionRunner): void {";
const SCHEDULER_RUN = "private async run(";
const CALLS_TODAY = "private callsToday(): DayOfCalls {";

const flushEachPart = (s: Source): string => s.code(s.block(JOB, FLUSH_EACH_PART));

const schedulerRun = (s: Source): string => s.code(s.block(SCHEDULER, SCHEDULER_RUN));

const flushThrough = (s: Source): string => s.code(s.block(JOB, "async function flushThrough("));

const flushCatch = (s: Source): string => {
  const fn = flushThrough(s);
  const at = fn.search(/\}\s*catch\s*\(/);
  return at === -1 ? "" : fn.slice(at);
};

const flushTry = (s: Source): string => {
  const fn = flushThrough(s);
  const at = fn.search(/\}\s*catch\s*\(/);
  return at === -1 ? fn : fn.slice(0, at);
};

const beforeWriteReachesTools = (s: Source): boolean => {
  const tools = s.code(s.block(MEMORY_FLUSH, "const flushTools = {"));
  const passedOn = s.code(s.statement(MEMORY_FLUSH, FLUSH_BEFORE_WRITE));
  const sectionTool = s.code(s.block(MEMORY_FLUSH, "function createFlushMemoryWriteTool("));
  const ledgerTool = s.code(s.block(MEMORY_TOOLS, "export function createLedgerAppendTool("));
  const options = s.code(s.statement(CONTINUOUS, "flush: async (messages, options) =>"));
  const forwarded = s.code(s.call(JOB, "input.flush("));
  return (
    /\bbeforeWrite\s*(,|\}|:\s*beforeWrite\b)/.test(forwarded) &&
    /runMemoryFlush\s*\(\s*\{[^}]*\.\.\.options/.test(options) &&
    /=>\s*params\.beforeWrite\?\.\(\s*\)/.test(passedOn) &&
    /memory_write\s*:[\s\S]*\bbeforeWrite\s*,[\s\S]*ledger_append\s*:[\s\S]*\bbeforeWrite\s*,/.test(
      tools,
    ) &&
    /await\s+beforeWrite\s*\(\s*\)\s*;\s*memory\.writeSection\s*\(/.test(sectionTool) &&
    /await\s+beforeAppend\?\.\s*\(\s*\)\s*;\s*const\s+recorded\s*=\s*memory\.appendEvent\s*\(/.test(
      ledgerTool,
    )
  );
};

export const COVERED: readonly Covered[] = [
  {
    file: WIRING,
    kind: "block",
    needle: "function createWriteHold() {",
    models: "timeline-writers",
  },
  { file: WIRING, kind: "statement", needle: WRITE_ONCE_MOVED, models: "timeline-writers" },
  {
    file: WIRING,
    kind: "block",
    needle: "const cards: CoachCards = {",
    models: "timeline-writers",
  },
  { file: WIRING, kind: "statement", needle: RESUME_WRITERS, models: "timeline-writers" },
  { file: WIRING, kind: "statement", needle: LOCK_PAUSING, models: "timeline-writers" },
  {
    file: WIRING,
    kind: "block",
    needle: "const runImport = async () => {",
    models: "timeline-writers",
  },
  { file: WIRING, kind: "block", needle: "async start() {", models: "timeline-writers" },
  {
    file: WIRING,
    kind: "block",
    needle: "async function stop(): Promise<void> {",
    models: "flush-watermark",
  },
  { file: DELETE, kind: "block", needle: CUT, models: "timeline-writers" },
  {
    file: DELETE,
    kind: "block",
    needle: "async function completeErasure(",
    models: "timeline-writers",
  },
  {
    file: DELETE,
    kind: "block",
    needle: "export async function deleteConversationHistory(",
    models: "timeline-writers",
  },
  {
    file: DELETE,
    kind: "block",
    needle: "async function unfinishedErasure(",
    models: "timeline-writers",
  },
  {
    file: DELETE,
    kind: "block",
    needle: "export async function finishUnfinishedErasure(",
    models: "timeline-writers",
  },
  {
    file: IMPORTER,
    kind: "block",
    needle: "export async function importCoachTimeline(",
    models: "timeline-writers, flush-watermark",
  },
  {
    file: IMPORT_PLAN,
    kind: "statement",
    needle: "const flushedThroughIndex =",
    models: "flush-watermark",
  },
  {
    file: CARDS,
    kind: "block",
    needle: "async resolve(cardId, resolution) {",
    models: "timeline-writers",
  },
  { file: CARDS, kind: "block", needle: "async answer(request) {", models: "timeline-writers" },
  { file: STORE, kind: "block", needle: "private async insert(", models: "timeline-writers" },
  { file: REPOSITORY, kind: "block", needle: "async recordErasure(", models: "timeline-writers" },
  { file: REPOSITORY, kind: "block", needle: ERASE, models: "timeline-writers, flush-watermark" },
  {
    file: REPOSITORY,
    kind: "block",
    needle: "async advanceFlushWatermark(",
    models: "flush-watermark",
  },
  { file: SQLITE, kind: "block", needle: "async transaction(fn) {", models: "timeline-writers" },
  {
    file: SCHEDULER,
    kind: "block",
    needle: "turnStarted(): void {",
    models: "timeline-writers, flush-watermark",
  },
  {
    file: SCHEDULER,
    kind: "block",
    needle: "private fire(): void {",
    models: "timeline-writers, flush-watermark",
  },
  {
    file: SCHEDULER,
    kind: "block",
    needle: "settled(): Promise<void> {",
    models: "timeline-writers",
  },
  { file: SCHEDULER, kind: "block", needle: ATTACH, models: "flush-watermark" },
  { file: SCHEDULER, kind: "block", needle: SCHEDULER_RUN, models: "flush-watermark" },
  { file: SCHEDULER, kind: "block", needle: CALLS_TODAY, models: "flush-watermark" },
  { file: JOB, kind: "block", needle: "async function flushThrough(", models: "flush-watermark" },
  { file: JOB, kind: "block", needle: FLUSH_EACH_PART, models: "flush-watermark" },
  { file: SUMMARY, kind: "statement", needle: SUMMARY_MAX_CALLS, models: "flush-watermark" },
  { file: SUMMARY, kind: "block", needle: SUMMARIZE_EPISODE, models: "flush-watermark" },
  {
    file: JOB,
    kind: "block",
    needle: "export async function runCompactionJob(",
    models: "flush-watermark",
  },
  {
    file: MEMORY_FLUSH,
    kind: "block",
    needle: "function createFlushMemoryWriteTool(",
    models: "flush-watermark",
  },
  { file: MEMORY_FLUSH, kind: "statement", needle: FLUSH_BEFORE_WRITE, models: "flush-watermark" },
  { file: CONTEXT_PORT, kind: "block", needle: "async read(options) {", models: "flush-watermark" },
  { file: REPOSITORY, kind: "block", needle: LEGACY_FLUSHED, models: "flush-watermark" },
  {
    file: CONTEXT_PORT,
    kind: "block",
    needle: "async readFlushWindow(afterSeq, throughSeq) {",
    models: "flush-watermark",
  },
  {
    file: ROUTER,
    kind: "statement",
    needle: "loadUnflushedResetArchive: (chatId) =>",
    models: "flush-watermark",
  },
  { file: AGENT, kind: "statement", needle: "let flushHandled =", models: "flush-watermark" },
  {
    file: FLUSHER,
    kind: "block",
    needle: "export class ChatMemoryFlusher",
    models: "flush-watermark",
  },
  { file: COMPOSITION, kind: "statement", needle: "onMigrated: () =>", models: "timeline-writers" },
  {
    file: COMPOSITION,
    kind: "statement",
    needle: "await timeline.start()",
    models: "timeline-writers",
  },
  { file: PROACTIVE, kind: "block", needle: "start() {", models: "timeline-writers" },
  { file: WIRING, kind: "block", needle: "function isMigrated(", models: "timeline-writers" },
  {
    file: IMPORTER,
    kind: "block",
    needle: "export function migrationStateOf(",
    models: "timeline-writers",
  },
  {
    file: IMPORTER,
    kind: "block",
    needle: "async function writePlan(",
    models: "timeline-writers, flush-watermark",
  },
  {
    file: REPOSITORY,
    kind: "block",
    needle: "async readPendingErasure() {",
    models: "timeline-writers",
  },
  {
    file: SESSION_LOCK,
    kind: "block",
    needle: "export async function withSessionLock<T>(",
    models: "timeline-writers",
  },
  {
    file: SESSION_LOCK,
    kind: "block",
    needle: "export function isSessionLockHeld(",
    models: "timeline-writers",
  },
  {
    file: PLAN_CALENDAR,
    kind: "statement",
    needle: "createRideDebriefs({",
    models: "timeline-writers",
  },
  { file: MEMORY_FLUSH, kind: "block", needle: "const flushTools = {", models: "flush-watermark" },
  {
    file: CONTINUOUS,
    kind: "statement",
    needle: "flush: async (messages, options) =>",
    models: "flush-watermark",
  },
  { file: JOB, kind: "block", needle: "async function chargedFlush(", models: "flush-watermark" },
  {
    file: MEMORY_TOOLS,
    kind: "block",
    needle: "export function createLedgerAppendTool(",
    models: "flush-watermark",
  },
  { file: PROACTIVE, kind: "statement", needle: "const queue = (", models: "timeline-writers" },
  {
    file: SYNC_PROBLEM,
    kind: "block",
    needle: "export function createSyncProblems(",
    models: "timeline-writers",
  },
  {
    file: RIDE_DEBRIEF,
    kind: "block",
    needle: "export function createRideDebriefs(",
    models: "timeline-writers",
  },
  { file: REVIEW, kind: "call", needle: ".verdictKept?.(", models: "timeline-writers" },
];

export const MODELS: readonly ModelSpec[] = [
  {
    name: "timeline-writers",
    dir: "timeline-writers",
    module: "CoachTimelineWriters",
    flags: [
      {
        name: "CardAnswerWaitsForMove",
        says: "wiring.ts cards.answer goes through writeOnceMoved, which runs the work only when isMigrated(await migrationState())",
        read: (s) =>
          writeOnceMovedChecksMove(s) &&
          /answer\s*:\s*\(request\)\s*=>\s*writeOnceMoved\s*\(/.test(cardsObject(s)),
      },
      {
        name: "CardPostWaitsForMove",
        says: "wiring.ts cards.post goes through writeOnceMoved, which runs the work only when isMigrated(await migrationState())",
        read: (s) => cardsOpCallsWriteOnceMoved(s, "post"),
      },
      {
        name: "CardResolveWaitsForMove",
        says: "wiring.ts cards.resolve goes through writeOnceMoved, which runs the work only when isMigrated(await migrationState())",
        read: (s) => cardsOpCallsWriteOnceMoved(s, "resolve"),
      },
      {
        name: "CardSourcesStartAfterMove",
        says: "composition.ts starts proactive card sources only from onMigrated, and wiring.ts runImport calls onMigrated only when isMigrated(state)",
        read: (s) => {
          const composition = s.code(s.read(COMPOSITION));
          const runImport = s.code(s.block(WIRING, "const runImport = async () => {"));
          return (
            /onMigrated\s*:\s*\(\)\s*=>\s*proactive\.start\s*\(\s*\)/.test(composition) &&
            (composition.match(/proactive\.start\s*\(/g) ?? []).length === 1 &&
            /if\s*\(\s*isMigrated\s*\(\s*state\s*\)\s*\)\s*input\.onMigrated/.test(runImport)
          );
        },
      },
      {
        name: "OperationsPublishedAfterStartupMove",
        says: "composition.ts awaits timeline.start() before it builds the RPC operations that carry live turns, Delete history and Try again",
        read: (s) => {
          const composition = s.code(s.read(COMPOSITION));
          const started = composition.indexOf("await timeline.start()");
          const published = composition.indexOf("...timeline.operations");
          return started !== -1 && published !== -1 && started < published;
        },
      },
      {
        name: "ImportFinishesErasureFirst",
        says: "wiring.ts runImport awaits finishUnfinishedErasure(erasure) as its own statement (a throw stops the import) inside lockPausingWriters before importCoachTimeline",
        read: (s) => {
          const fn = s.code(s.block(WIRING, "const runImport = async () => {"));
          const lock = fn.indexOf("lockPausingWriters(");
          const finish = fn.search(/await\s+finishUnfinishedErasure\s*\(\s*erasure\s*\)\s*;/);
          const move = fn.indexOf("importCoachTimeline(");
          return (
            lock !== -1 && finish > lock && move > finish && !/\bcatch\b/.test(fn.slice(lock, move))
          );
        },
      },
      {
        name: "LeftoverLegacyFilesMeanUnfinishedErasure",
        says: "delete-history.ts unfinishedErasure() falls back to readLatestErasure() while listLegacyDesktopFiles() still finds files",
        read: (s) => {
          const fn = s.code(s.block(DELETE, "async function unfinishedErasure("));
          return (
            /readPendingErasure\s*\(/.test(fn) &&
            /listLegacyDesktopFiles\s*\([^)]*\)\.all\.length\s*===\s*0\s*\)\s*return\s+undefined/.test(
              fn,
            ) &&
            /return\s+deps\.repository\.readLatestErasure\s*\(/.test(fn)
          );
        },
      },
      {
        name: "PauseHoldsCardWrites",
        says: "wiring.ts lockPausingWriters calls cardWrites.hold(), and createWriteHold's write() waits while holds > 0 and refuses a write still held when the hold closes",
        read: (s) => {
          const hold = s.code(s.block(WIRING, "function createWriteHold() {"));
          return (
            /cardWrites\.hold\s*\(\s*\)/.test(lockPausing(s)) &&
            /while\s*\(\s*holds\s*>\s*0\s*&&\s*!closed\s*\)\s*await\s+resumed\s*;\s*if\s*\(\s*holds\s*>\s*0\s*\)\s*return\s+refused/.test(
              hold,
            )
          );
        },
      },
      {
        name: "PauseWaitsForRunningCardWrites",
        says: "wiring.ts lockPausingWriters awaits cardWrites.settled() inside the session lock before its work, and write() tracks running work",
        read: (s) => {
          const hold = s.code(s.block(WIRING, "function createWriteHold() {"));
          return (
            /await\s+Promise\.all\s*\(\s*\[[^\]]*cardWrites\.settled\s*\(\s*\)/.test(
              insideSessionLock(s),
            ) && /writing\.add\s*\(\s*pending\s*\)/.test(hold)
          );
        },
      },
      {
        name: "PauseStopsCompaction",
        says: "wiring.ts lockPausingWriters calls compaction.turnStarted(), which aborts a running job and stops fire() while turns > 0",
        read: (s) => {
          const started = s.code(s.block(SCHEDULER, "turnStarted(): void {"));
          const fire = s.code(s.block(SCHEDULER, "private fire(): void {"));
          return (
            /compaction\.turnStarted\s*\(\s*\)/.test(lockPausing(s)) &&
            /this\.running\?\.controller\.abort\s*\(\s*\)/.test(started) &&
            /this\.turns\s*>\s*0\s*\)\s*return/.test(fire)
          );
        },
      },
      {
        name: "PauseWaitsForRunningCompaction",
        says: "wiring.ts lockPausingWriters awaits compaction.settled() inside the session lock before its work",
        read: (s) =>
          /await\s+Promise\.all\s*\(\s*\[[^\]]*compaction\.settled\s*\(\s*\)/.test(
            insideSessionLock(s),
          ),
      },
      {
        name: "ResolveNeedsPostedCard",
        says: "cards.ts resolve() returns when readCardEntry(cardId) is undefined, and answer(ride-as-planned) refuses with unknown-card",
        read: (s) => {
          const resolve = s.code(s.block(CARDS, "async resolve(cardId, resolution) {"));
          const answer = s.code(s.block(CARDS, "async answer(request) {"));
          return (
            /const\s+entry\s*=\s*await\s+conversation\.readCardEntry\s*\(\s*cardId\s*\)\s*;\s*if\s*\(\s*entry\s*===\s*undefined\b[^\n]*\)\s*return\s*;/.test(
              resolve,
            ) && /if\s*\(\s*entry\s*===\s*undefined\s*\)\s*return\s+UNKNOWN_CARD/.test(answer)
          );
        },
      },
      {
        name: "ErasureBoundedBySeq",
        says: "repository.ts erase() deletes entries and episodes only under range and bounds, which require seq <= erasure.throughSeq (the newest seq when the erasure row was written)",
        read: (s) => {
          const fn = s.code(s.block(REPOSITORY, ERASE));
          return (
            /const\s+range\s*=\s*"entry\.seq\s*<=\s*\?\s+AND\s+entry\.occurred_at_ms\s*<\s*\?"/.test(
              fn,
            ) &&
            /const\s+bounds\s*=\s*\[\s*erasure\.throughSeq\s*,\s*erasure\.beforeMs\s*\]/.test(fn) &&
            /store\.run\s*\(\s*`DELETE FROM coach_timeline_entry AS entry WHERE \$\{range\}`\s*,\s*bounds\s*\)/.test(
              fn,
            ) &&
            /const\s+overlapping\s*=\s*`[^`]*WHERE \$\{range\} AND/.test(fn) &&
            /store\.run\s*\(\s*`DELETE FROM coach_context_episode WHERE \$\{overlapping\}`\s*,\s*bounds\s*\)/.test(
              fn,
            ) &&
            (fn.match(/DELETE FROM/g) ?? []).length === 2
          );
        },
      },
      {
        name: "FailedEraseKeepsWritersPaused",
        says: "wiring.ts lockPausingWriters checks unfinishedErasure(erasure) in the finally inside the session lock, so an erase step that throws is still checked, and its .finally keeps the pause (and retries) while an erasure is unfinished",
        read: (s) => {
          const lock = insideSessionLock(s);
          const release = afterLock(s);
          return (
            release !== "" &&
            /finally\s*\{\s*erasing\s*=\s*await\s+unfinishedErasure\s*\(\s*erasure\s*\)/.test(
              lock.slice(0, lock.length - release.length),
            ) &&
            /\.finally\s*\(\s*\(\)\s*=>\s*\{\s*if\s*\(\s*erasing\s*\)\s*\{[^}]*\breturn\s*;\s*\}\s*resumeWriters\s*\(/.test(
              release,
            ) &&
            !/cardWrites\.release\s*\(|compaction\.turnEnded\s*\(/.test(release) &&
            resumeWritersReleasesBoth(s)
          );
        },
      },
      {
        name: "EraseKeepsCardsWithReceipts",
        says: "delete-history.ts eraseHistory cuts through cutBeforeSplitPairs, which moves an older-than cut-off back to the card of any card-resolved receipt it keeps",
        read: (s) => {
          const cut = s.code(s.block(DELETE, CUT));
          const erase = s.code(s.block(DELETE, "async function eraseHistory("));
          const remove = s.code(
            s.block(DELETE, "export async function deleteConversationHistory("),
          );
          return (
            /readEntriesFrom\s*\(\s*1\s*,\s*\[\s*"card-resolved"\s*\]\s*\)/.test(cut) &&
            /kept\s*\(\s*receipts\s*\)\.map\s*\(\s*cardIdOf\s*\)/.test(cut) &&
            /cut\s*=\s*Math\.min\s*\(/.test(cut) &&
            /const\s+beforeMs\s*=\s*await\s+cutBeforeSplitPairs\s*\(/.test(erase) &&
            /eraseHistory\s*\(\s*deps\s*,\s*scope\s*\)/.test(remove)
          );
        },
      },
    ],
    rules: [
      {
        name: "CardsNeverStartContextBeforeMove",
        says: "No proactive card, card receipt or compact Not now receipt writes the first coach_context_state row before the move into SQLite is done.",
        harm: "A card written first starts the model context, so a later import treats the legacy history as display-only and the coach never sees it.",
        breaksWhen: [
          {
            when: (f) => !f.CardAnswerWaitsForMove,
            fixedWith: { CardAnswerWaitsForMove: true },
            because: "cards.answer no longer waits for a finished move (writeOnceMoved).",
          },
          {
            when: (f) => !f.CardPostWaitsForMove,
            fixedWith: { CardPostWaitsForMove: true },
            because:
              "cards.post no longer waits for a finished move, and the plan-calendar RPCs post ride debriefs right after a failed move.",
          },
          {
            when: (f) =>
              !f.CardResolveWaitsForMove &&
              !f.CardSourcesStartAfterMove &&
              !f.ResolveNeedsPostedCard,
            fixedWith: { CardResolveWaitsForMove: true },
            because:
              "cards.resolve no longer waits for a finished move, card sources start before it, and resolve no longer needs a posted card.",
          },
        ],
        breakWith: [
          { CardAnswerWaitsForMove: false },
          { CardPostWaitsForMove: false },
          {
            CardResolveWaitsForMove: false,
            CardSourcesStartAfterMove: false,
            ResolveNeedsPostedCard: false,
          },
        ],
        witness: "WitnessCardRefusedBeforeMove",
      },
      {
        name: "LiveTurnsWaitForStartupMove",
        says: "No live turn writes the first coach_context_state row before the first startup move attempt ends.",
        harm: "A turn sent while the first move is still running makes the import skip model lines, so the coach loses the old conversation.",
        breaksWhen: [
          {
            when: (f) => !f.OperationsPublishedAfterStartupMove,
            fixedWith: { OperationsPublishedAfterStartupMove: true },
            because: "composition.ts publishes the RPC operations before await timeline.start().",
          },
        ],
        breakWith: [{ OperationsPublishedAfterStartupMove: false }],
        witness: "WitnessLiveTurnAfterFailedMove",
      },
      {
        name: "ErasureFinishesBeforeImport",
        says: "An unfinished Delete history (pending erasure row, or legacy files left after the latest erasure) finishes before any import at startup or on Try again.",
        harm: "The import moves back into the timeline the history the athlete asked to delete.",
        breaksWhen: [
          {
            when: (f) => !f.ImportFinishesErasureFirst,
            fixedWith: { ImportFinishesErasureFirst: true },
            because:
              "runImport no longer finishes an unfinished erasure before importCoachTimeline, or goes on to import after that finish throws.",
          },
          {
            when: (f) => !f.LeftoverLegacyFilesMeanUnfinishedErasure,
            fixedWith: { LeftoverLegacyFilesMeanUnfinishedErasure: true },
            because:
              "unfinishedErasure no longer treats leftover legacy files as an unfinished erasure.",
          },
        ],
        breakWith: [
          { ImportFinishesErasureFirst: false },
          { LeftoverLegacyFilesMeanUnfinishedErasure: false },
        ],
        witness: "WitnessErasureFinishedBeforeImport",
      },
      {
        name: "ErasureFinishesBeforeCardWrite",
        says: "While a recorded Delete history has not finished, no card or receipt is written.",
        harm: "A card lands in the middle of an erase, between the erasure row and the delete, and a later finish of that erase can split it from its receipt.",
        breaksWhen: [
          {
            when: (f) => !f.FailedEraseKeepsWritersPaused,
            fixedWith: { FailedEraseKeepsWritersPaused: true },
            because:
              "lockPausingWriters' .finally releases card writes even when an erase step threw after recordErasure, so writes land while the erasure is unfinished (TL-1).",
          },
          {
            when: (f) => !f.PauseHoldsCardWrites || !f.PauseWaitsForRunningCardWrites,
            fixedWith: { PauseHoldsCardWrites: true, PauseWaitsForRunningCardWrites: true },
            because:
              "lockPausingWriters no longer holds new card writes or waits for running ones.",
          },
        ],
        breakWith: [
          { FailedEraseKeepsWritersPaused: false },
          { PauseHoldsCardWrites: false },
          { PauseWaitsForRunningCardWrites: false },
        ],
        witness: "WitnessCardWriteAfterErasure",
      },
      {
        name: "NoOrphanReceipt",
        says: "Delete history never leaves a card-resolved receipt whose card entry is gone.",
        harm: "The receipt keeps its model lines, so the coach still reads the athlete's answer, while the chat never shows it, because receipts render only through their card.",
        breaksWhen: [
          {
            when: (f) => !f.EraseKeepsCardsWithReceipts,
            fixedWith: { EraseKeepsCardsWithReceipts: true },
            because:
              "the older-than cut-off no longer moves back to the card of a kept card-resolved receipt, so the card is erased and its receipt kept (TL-2).",
          },
          {
            when: (f) => !f.FailedEraseKeepsWritersPaused,
            fixedWith: { FailedEraseKeepsWritersPaused: true },
            because:
              "a failed Delete everything releases card writes, so a resolve writes a receipt past through_seq and a restart erases the card but keeps the receipt (TL-1).",
          },
          {
            when: (f) =>
              !f.ResolveNeedsPostedCard ||
              !f.PauseHoldsCardWrites ||
              !f.PauseWaitsForRunningCardWrites,
            fixedWith: {
              ResolveNeedsPostedCard: true,
              PauseHoldsCardWrites: true,
              PauseWaitsForRunningCardWrites: true,
            },
            because:
              "resolve no longer needs a posted card, or Delete history no longer pauses card writes.",
          },
        ],
        breakWith: [
          { EraseKeepsCardsWithReceipts: false },
          { FailedEraseKeepsWritersPaused: false },
          { ResolveNeedsPostedCard: false },
          { PauseHoldsCardWrites: false },
          { PauseWaitsForRunningCardWrites: false },
        ],
        witness: "WitnessCardErasedWithReceipt",
      },
      {
        name: "CompactionPausedWhileErasing",
        says: "Background compaction never flushes or summarizes entries that an unfinished Delete history covers.",
        harm: "The memory flush copies text the athlete asked to delete into memory, and an episode summary keeps it in context.",
        breaksWhen: [
          {
            when: (f) => !f.FailedEraseKeepsWritersPaused,
            fixedWith: { FailedEraseKeepsWritersPaused: true },
            because:
              "a failed erase calls compaction.turnEnded() in lockPausingWriters' .finally, so the next scheduled job runs over the entries still waiting to be erased (TL-1).",
          },
          {
            when: (f) => !f.PauseStopsCompaction || !f.PauseWaitsForRunningCompaction,
            fixedWith: { PauseStopsCompaction: true, PauseWaitsForRunningCompaction: true },
            because: "lockPausingWriters no longer stops compaction or waits for the running job.",
          },
        ],
        breakWith: [
          { FailedEraseKeepsWritersPaused: false },
          { PauseStopsCompaction: false },
          { PauseWaitsForRunningCompaction: false },
        ],
        witness: "WitnessDeleteDuringCompaction",
      },
      {
        name: "ErasureKeepsLaterEntries",
        says: "An erasure, finished now or after a restart, never deletes an entry written after its erasure row.",
        harm: "Finishing an old Delete history after a restart silently deletes newer messages and cards.",
        breaksWhen: [
          {
            when: (f) => !f.ErasureBoundedBySeq,
            fixedWith: { ErasureBoundedBySeq: true },
            because: "repository.erase no longer bounds the delete by through_seq.",
          },
        ],
        breakWith: [{ ErasureBoundedBySeq: false }],
        witness: "WitnessLaterEntryKept",
      },
    ],
    steps: {
      Initial: "The daemon starts with legacy desktop chat files or none",
      DayPasses: "A day passes, so what exists is older than a narrower Delete cut-off",
      Restart: "The daemon dies and starts again; locks, holds and running work are lost",
      StartupMoveBegins: "start() calls runImport, which pauses card writes and compaction",
      TryAgain: "The athlete taps Try again after a failed move (retryConversationMigration)",
      ImportTakesLock: "runImport takes the session lock",
      ImportWritersSettled:
        "runImport waits for running card writes and compaction, then checks for an unfinished erasure",
      ImportErasesFiles: "finishUnfinishedErasure runs the cleanups and deletes the legacy files",
      ImportCommitsErase: "finishUnfinishedErasure commits repository.erase",
      ImportEraseThrows: "A cleanup or file removal in finishUnfinishedErasure throws",
      ImportMoves: "importCoachTimeline commits the move (done, failed, or nothing to move)",
      ImportReleases:
        "runImport releases the pause; onMigrated starts card sources when the move is done",
      DeleteRequested:
        "The athlete confirms Delete history; lockPausingWriters pauses card writes and compaction",
      DeleteTakesLock: "Delete history takes the session lock",
      DeleteRecordsErasure:
        "Delete history waits for running writers, then records the erasure row (through_seq)",
      DeleteErasesFiles: "completeErasure runs the cleanups and deletes the legacy files",
      DeleteEraseThrows: "A cleanup, rmSync or the chat queue removal throws; the RPC rejects",
      DeleteCommitsErase: "repository.erase commits and the pause ends",
      TurnStarts: "The athlete sends a message; the turn aborts compaction",
      TurnTakesLock: "The turn takes the session lock",
      TurnCommits: "The turn commits its entry (the first entry also writes coach_context_state)",
      CardWriteAsked:
        "A card source posts or resolves a card, or the athlete answers one (Ride as planned, Not now)",
      CardWriteEnters: "The card write passes the write hold",
      CardChecksMove: "writeOnceMoved checks that the move is done",
      CardChecksPosted: "resolve or answer checks that the card entry exists",
      CardInserts:
        "The card or receipt entry commits (the first entry also writes coach_context_state)",
      CompactionFires: "A compaction job starts",
      CompactionFlushes: "The job's memory flush writes",
      CompactionCommits: "The job commits its episode",
      CompactionStopsOnAbort: "The job stops on its abort signal",
    },
  },
  {
    name: "flush-watermark",
    dir: "flush-watermark",
    module: "FlushWatermark",
    flags: [
      {
        name: "FailedFlushAfterWriteAdvancesWatermark",
        says: "compaction-job.ts flushThrough's catch advances the watermark to the cut when the flush wrote anything; memory_write and ledger_append set wrote before they write, through the beforeWrite that chargedFlush, continuous-conversation and runMemoryFlush pass on",
        read: (s) =>
          /if\s*\(\s*wrote\s*\)\s*await\s+port\.advanceFlushWatermark\s*\(\s*cut\s*\)/.test(
            flushCatch(s),
          ) &&
          /chargedFlush\s*\(\s*input\s*,\s*messages\s*,\s*maxSteps\s*,\s*\(\)\s*=>\s*\{\s*wrote\s*=\s*true\s*;/.test(
            flushTry(s),
          ) &&
          beforeWriteReachesTools(s),
      },
      {
        name: "FlushFailureWithoutWriteKeepsWatermark",
        says: "compaction-job.ts flushThrough's catch advances the watermark only under if (wrote)",
        read: (s) => {
          const handler = flushCatch(s);
          const advances = (handler.match(/advanceFlushWatermark\s*\(/g) ?? []).length;
          const guarded = (
            handler.match(/if\s*\(\s*wrote\s*\)\s*await\s+port\.advanceFlushWatermark\s*\(/g) ?? []
          ).length;
          return advances === guarded;
        },
      },
      {
        name: "ExhaustedBudgetKeepsWatermark",
        says: "compaction-job.ts flushThrough returns without advancing when no maintenance model call is left today",
        read: (s) => {
          const body = flushTry(s);
          const stop = body.search(
            /if\s*\(\s*(maxSteps\s*===\s*0|run\.modelCallsLeft\s*\(\s*\)\s*<\s*maxSteps(\s*\+\s*callsToKeep)?)\s*\)\s*return\s+"stopped"\s*;/,
          );
          const advance = body.indexOf("advanceFlushWatermark(");
          return stop !== -1 && advance > stop;
        },
      },
      {
        name: "SaveWithTooFewCallsWaits",
        says: "compaction-job.ts flushThrough starts no flush when fewer maintenance model calls are left today than the steps of a whole flush (FLUSH_MAX_STEPS)",
        read: (s) =>
          /const\s+maxSteps\s*=\s*FLUSH_MAX_STEPS\s*;\s*if\s*\(\s*run\.modelCallsLeft\s*\(\s*\)\s*<\s*maxSteps(\s*\+\s*callsToKeep)?\s*\)\s*return\s+"stopped"\s*;\s*await\s+chargedFlush\s*\(/.test(
            flushTry(s),
          ),
      },
      {
        name: "FlushWindowStartsAtWatermark",
        says: "runCompactionJob gives flushEachPart the snapshot, flushEachPart starts from its flushedThroughSeq, and flushThrough reads readFlushWindow(flushedThroughSeq, cut)",
        read: (s) => {
          const job = s.code(s.block(JOB, "export async function runCompactionJob("));
          return (
            /flushEachPart\s*\(\s*input\s*,\s*snapshot\s*,\s*range\s*\)/.test(job) &&
            /\{\s*episodes\s*,\s*flushedThroughSeq\s*\}\s*:\s*ConversationContextSnapshot/.test(
              flushEachPart(s),
            ) &&
            /let\s+from\s*=\s*flushedThroughSeq\s*;/.test(flushEachPart(s)) &&
            /flushThrough\s*\(\s*input\s*,\s*from\s*,/.test(flushEachPart(s)) &&
            /port\.readFlushWindow\s*\(\s*flushedThroughSeq\s*,\s*cut\s*\)/.test(flushThrough(s))
          );
        },
      },
      {
        name: "EachPartHasItsOwnFlush",
        says: "compaction-job.ts flushEachPart calls flushThrough once for the end of each episode above the watermark and once for the new range, and each call starts where the one before ended",
        read: (s) =>
          /for\s*\(\s*const\s+cut\s+of\s+\[\s*\.\.\.episodes\.map\(\s*\(\{\s*lastSeq\s*\}\)\s*=>\s*lastSeq\s*\)\s*,\s*range\.lastSeq\s*\][^{]*\{\s*if\s*\(\s*cut\s*<=\s*from\s*\)\s*continue\s*;[\s\S]*flushThrough\s*\(\s*input\s*,\s*from\s*,\s*cut\s*,[\s\S]*\bfrom\s*=\s*cut\s*;\s*\}/.test(
            flushEachPart(s),
          ),
      },
      {
        name: "OldestPartFlushesFirst",
        says: "context-port.ts read returns the newest episodes with the oldest first, and flushEachPart takes them in that order with the new range last",
        read: (s) =>
          /readNewestEpisodes\s*\([^)]*\)\s*\)\s*\.reverse\s*\(\s*\)/.test(
            s.code(s.block(CONTEXT_PORT, "async read(options) {")),
          ) &&
          /for\s*\(\s*const\s+cut\s+of\s+\[\s*\.\.\.episodes\.map\([^\]]*,\s*range\.lastSeq\s*\]\s*\)\s*\{/.test(
            flushEachPart(s),
          ),
      },
      {
        name: "FirstWriteMovesWatermarkToPartEnd",
        says: "compaction-job.ts flushThrough's beforeWrite advances the watermark to the cut that flushEachPart gave it, which is the end of that part",
        read: (s) =>
          /\badvancing\s*\?\?=\s*port\.advanceFlushWatermark\s*\(\s*cut\s*\)/.test(flushTry(s)) &&
          /flushThrough\s*\(\s*input\s*,\s*from\s*,\s*cut\s*,/.test(flushEachPart(s)),
      },
      {
        name: "StoppedPartHoldsNewerParts",
        says: 'compaction-job.ts flushThrough returns "stopped" when the part has to wait, and "broken-off" or "stopped" when its flush throws, and flushEachPart then flushes no newer part',
        read: (s) =>
          /return\s+(wrote\s*\?\s*"broken-off"\s*:\s*)?"stopped"\s*;\s*\}\s*\}\s*$/.test(
            flushCatch(s),
          ) &&
          /const\s+result\s*=\s*await\s+flushThrough\s*\([^)]*\)\s*;[^{}]*if\s*\(\s*result\s*===\s*"stopped"\s*\|\|\s*result\s*===\s*"broken-off"\s*\|\|\s*run\.signal\.aborted\s*\)\s*return\s*;[^{}]*\bfrom\s*=\s*cut\s*;/.test(
            flushEachPart(s),
          ),
      },
      {
        name: "FurtherFlushKeepsSummaryCalls",
        says: "after a flush that ran, compaction-job.ts flushEachPart asks flushThrough to leave EPISODE_SUMMARY_MAX_CALLS calls, and episode-summary.ts summarizeEpisode never makes more than that",
        read: (s) =>
          /run\.modelCallsLeft\s*\(\s*\)\s*<\s*maxSteps\s*\+\s*callsToKeep\s*\)\s*return\s+"stopped"/.test(
            flushTry(s),
          ) &&
          /return\s+messages\.length\s*>\s*0\s*\?\s*"flushed"\s*:\s*"no-messages"\s*;/.test(
            flushTry(s),
          ) &&
          /flushThrough\s*\(\s*input\s*,\s*from\s*,\s*cut\s*,\s*callsToKeep\s*\)/.test(
            flushEachPart(s),
          ) &&
          SAVED_PART.test(flushEachPart(s)) &&
          /if\s*\(\s*saved\s*\)\s*callsToKeep\s*=\s*EPISODE_SUMMARY_MAX_CALLS\s*;/.test(
            flushEachPart(s),
          ) &&
          /if\s*\(\s*call\s*===\s*EPISODE_SUMMARY_MAX_CALLS\s*\)\s*\{\s*throw\s/.test(
            s.code(s.block(SUMMARY, SUMMARIZE_EPISODE)),
          ),
      },
      {
        name: "LaterJobKeepsSummaryCalls",
        says: "compaction-job.ts flushEachPart remembers for the range's firstSeq that it saved an older part, and starts with EPISODE_SUMMARY_MAX_CALLS calls to keep when compaction-scheduler.ts still has that",
        read: (s) =>
          /let\s+callsToKeep\s*=\s*run\.hasSavedOlderPart\s*\(\s*range\.firstSeq\s*\)\s*\?\s*EPISODE_SUMMARY_MAX_CALLS\s*:\s*0\s*;/.test(
            flushEachPart(s),
          ) &&
          /if\s*\(\s*saved\b[^)]*\)\s*run\.rememberOlderPart\s*\(/.test(flushEachPart(s)) &&
          /rememberOlderPart\s*:\s*\(\s*firstSeq\s*\)\s*=>\s*\{\s*this\.calls\s*=\s*\{\s*\.\.\.this\.callsToday\s*\(\s*\)\s*,\s*savedOlderPartFor\s*:\s*firstSeq\s*\}\s*;\s*\}/.test(
            schedulerRun(s),
          ),
      },
      {
        name: "BrokenOffFlushIsRemembered",
        says: 'compaction-job.ts flushThrough returns "broken-off" when a flush throws after its first write, and flushEachPart remembers such a part, and one whose flush ended in an aborted job, before it stops',
        read: (s) =>
          /return\s+wrote\s*\?\s*"broken-off"\s*:\s*"stopped"\s*;\s*\}\s*\}\s*$/.test(
            flushCatch(s),
          ) &&
          SAVED_PART.test(flushEachPart(s)) &&
          /const\s+saved\s*=[^;]*;\s*if\s*\(\s*saved\b[^)]*\)\s*run\.rememberOlderPart\s*\([^)]*\)\s*;\s*if\s*\(\s*result\s*===\s*"stopped"/.test(
            flushEachPart(s),
          ),
      },
      {
        name: "OnlyOlderPartsAreRemembered",
        says: "compaction-job.ts flushEachPart remembers a part only when it ends before the range that this job summarizes",
        read: (s) =>
          /if\s*\(\s*saved\s*&&\s*cut\s*<\s*range\.firstSeq\s*\)\s*run\.rememberOlderPart\s*\(/.test(
            flushEachPart(s),
          ),
      },
      {
        name: "OlderPartMemoryNamesItsStretch",
        says: "compaction-job.ts gives the firstSeq of its range to rememberOlderPart, and compaction-scheduler.ts hasSavedOlderPart answers only for that firstSeq",
        read: (s) =>
          /run\.rememberOlderPart\s*\(\s*range\.firstSeq\s*\)/.test(flushEachPart(s)) &&
          /hasSavedOlderPart\s*:\s*\(\s*firstSeq\s*\)\s*=>\s*this\.callsToday\s*\(\s*\)\.savedOlderPartFor\s*===\s*firstSeq\s*,/.test(
            schedulerRun(s),
          ),
      },
      {
        name: "NewDayForgetsOlderPart",
        says: "compaction-scheduler.ts callsToday replaces the whole record of the day when the local day changed",
        read: (s) =>
          /if\s*\(\s*this\.calls\.day\s*!==\s*day\s*\)\s*this\.calls\s*=\s*\{\s*day\s*,\s*count\s*:[^,{}]*\}\s*;/.test(
            s.code(s.block(SCHEDULER, CALLS_TODAY)),
          ),
      },
      {
        name: "NewCoachForgetsOlderPart",
        says: "compaction-scheduler.ts attach clears what it remembers when a new coach attaches its runner",
        read: (s) =>
          /this\.calls\s*=\s*\{\s*\.\.\.this\.calls\s*,\s*savedOlderPartFor\s*:\s*undefined\s*\}\s*;/.test(
            s.code(s.block(SCHEDULER, ATTACH)),
          ),
      },
      {
        name: "FlushWindowSkipsLegacyFlushed",
        says: "context-port.ts readFlushWindow drops migrated entries up to the seq that repository.readLegacyFlushedThroughSeq returns",
        read: (s) => {
          const window = s.code(
            s.block(CONTEXT_PORT, "async readFlushWindow(afterSeq, throughSeq) {"),
          );
          return (
            /const\s+flushedByLegacyChat\s*=\s*await\s+repository\.readLegacyFlushedThroughSeq\s*\(\s*\)/.test(
              window,
            ) &&
            /entry\.source\s*!==\s*"migrated"\s*\|\|\s*entry\.seq\s*>\s*flushedByLegacyChat/.test(
              window,
            )
          );
        },
      },
      {
        name: "DesktopTurnsSkipInRamFlusher",
        says: "coach-agent.ts starts flushHandled = conversation !== undefined, so a desktop turn never runs the in-RAM ChatMemoryFlusher",
        read: (s) =>
          /let\s+flushHandled\s*=\s*conversation\s*!==\s*undefined/.test(
            s.code(s.statement(AGENT, "let flushHandled =")),
          ),
      },
      {
        name: "WatermarkMovesAtFirstWrite",
        says: "compaction-job.ts passes chargedFlush a beforeWrite that advances the watermark, continuous-conversation and runMemoryFlush pass it on, and memory_write and ledger_append await it before they write",
        read: (s) => {
          const body = flushTry(s);
          const at = body.indexOf("chargedFlush(");
          return (
            at !== -1 &&
            /^chargedFlush\s*\(\s*input\s*,\s*messages\s*,\s*maxSteps\s*,\s*\(\)\s*=>\s*\{[^}]*\badvancing\s*\?\?=\s*port\.advanceFlushWatermark\s*\(\s*[\w.]+\s*\)[\s\S]*?\breturn\s+advancing\s*;\s*\}\s*\)/.test(
              body.slice(at),
            ) &&
            beforeWriteReachesTools(s)
          );
        },
      },
      {
        name: "EraseKeepsUnflushedWindow",
        says: "repository.ts erase() raises flushed_through_seq only to just below the first kept entry in (flushed_through_seq, origin_seq) that a flush reads",
        read: (s) => {
          const fn = s.code(s.block(REPOSITORY, ERASE));
          return (
            /MIN\(seq\)[^"]*WHERE\s+seq\s*>\s*\?\s+AND\s+seq\s*<\s*\?\s+AND\s+\(model_json IS NOT NULL OR kind IN \('turn', 'turn-interrupted'\)\)/.test(
              fn,
            ) &&
            /\[\s*current\.flushedThroughSeq\s*,\s*originSeq\s*\]/.test(fn) &&
            /const\s+flushableThroughSeq\s*=\s*firstUnflushed\s*===\s*undefined\s*\|\|\s*firstUnflushed\.seq\s*===\s*null\s*\?\s*originSeq\s*-\s*1\s*:\s*integer\s*\(\s*firstUnflushed\s*,\s*"seq"\s*\)\s*-\s*1\s*;/.test(
              fn,
            ) &&
            /flushedThroughSeq\s*:\s*Math\.max\s*\(\s*current\.flushedThroughSeq\s*,\s*flushableThroughSeq\s*\)/.test(
              fn,
            )
          );
        },
      },
      {
        name: "LegacyFlushedAnchoredOnLiveEntry",
        says: "repository.ts readLegacyFlushedThroughSeq() returns the newest migrated legacy-boundary above the first live entry, so Delete history moving origin_seq does not move it",
        read: (s) => {
          const fn = s.code(s.block(REPOSITORY, LEGACY_FLUSHED));
          return (
            /"SELECT MAX\(seq\) AS seq FROM coach_timeline_entry WHERE kind = 'legacy-boundary' AND source = 'migrated' AND seq > \(SELECT MIN\(seq\) FROM coach_timeline_entry WHERE source = 'live'\)"/.test(
              fn,
            ) &&
            /return\s+row\s*===\s*undefined\s*\|\|\s*row\.seq\s*===\s*null\s*\?\s*0\s*:\s*integer\s*\(\s*row\s*,\s*"seq"\s*\)\s*;/.test(
              fn,
            )
          );
        },
      },
    ],
    rules: [
      {
        name: "NoDoubleFlush",
        says: "No flush writes memory for an entry that an earlier flush already wrote for, unless that write was lost to a daemon kill.",
        harm: "Memory sections are rewritten from the same turns, and dated ledger lines can be appended twice.",
        breaksWhen: [
          {
            when: (f) =>
              (!f.FailedFlushAfterWriteAdvancesWatermark && !f.WatermarkMovesAtFirstWrite) ||
              !f.FlushWindowSkipsLegacyFlushed ||
              !f.DesktopTurnsSkipInRamFlusher,
            fixedWith: {
              FailedFlushAfterWriteAdvancesWatermark: true,
              FlushWindowSkipsLegacyFlushed: true,
              DesktopTurnsSkipInRamFlusher: true,
            },
            because:
              "a flush that wrote and then threw keeps the watermark, the window includes legacy-flushed history, or desktop turns flush in RAM.",
          },
          {
            when: (f) =>
              f.EraseKeepsUnflushedWindow &&
              f.FlushWindowSkipsLegacyFlushed &&
              !f.LegacyFlushedAnchoredOnLiveEntry,
            fixedWith: { LegacyFlushedAnchoredOnLiveEntry: true },
            because:
              "the legacy-flushed filter is anchored on origin_seq, so after a Try again behind an interrupted first turn, Delete history moves origin_seq past the legacy boundaries while that turn holds the watermark, and the next flush reads history the legacy chat flushed (TL-4).",
          },
        ],
        breakWith: [
          { FailedFlushAfterWriteAdvancesWatermark: false, WatermarkMovesAtFirstWrite: false },
          { FlushWindowSkipsLegacyFlushed: false },
          { DesktopTurnsSkipInRamFlusher: false },
          { LegacyFlushedAnchoredOnLiveEntry: false },
        ],
        witness: "WitnessLegacyFlushedSkipped",
      },
      {
        name: "NoDoubleFlushAcrossRestart",
        says: "A daemon kill during a flush never makes the next flush write memory again for the turns that flush already wrote for.",
        harm: "After a crash or force quit mid-flush, the window is flushed again, and its dated ledger lines can be appended twice.",
        breaksWhen: [
          {
            when: (f) => !f.WatermarkMovesAtFirstWrite,
            fixedWith: { WatermarkMovesAtFirstWrite: true },
            because:
              "the memory_write or ledger_append tools write before flushThrough advances flushed_through_seq, so a kill in between leaves the watermark behind (TL-3).",
          },
          {
            when: (f) =>
              f.EraseKeepsUnflushedWindow &&
              f.FlushWindowSkipsLegacyFlushed &&
              !f.LegacyFlushedAnchoredOnLiveEntry,
            fixedWith: { LegacyFlushedAnchoredOnLiveEntry: true },
            because:
              "the legacy-flushed filter is anchored on origin_seq, so once Delete history moves origin_seq past a Try again's legacy boundaries, the history the legacy chat flushed is neither below the watermark nor filtered, and the flush after a restart reads it (TL-4).",
          },
        ],
        breakWith: [
          { WatermarkMovesAtFirstWrite: false },
          { LegacyFlushedAnchoredOnLiveEntry: false },
        ],
        witness: "WitnessFlushAfterRestart",
      },
      {
        name: "NoSkippedTurn",
        says: "flushed_through_seq never passes an entry that still needs a flush before a flush with calls for all its steps has read it.",
        harm: "Facts from those turns never reach memory, and once compaction summarizes them the coach keeps only the summary.",
        breaksWhen: [
          {
            when: (f) => !f.EraseKeepsUnflushedWindow,
            fixedWith: { EraseKeepsUnflushedWindow: true },
            because:
              "repository.erase raises flushed_through_seq past a surviving flush-pending segment below origin_seq, so even a Delete history that erases nothing skips it (TL-4).",
          },
          {
            when: (f) =>
              !f.FlushFailureWithoutWriteKeepsWatermark ||
              !f.ExhaustedBudgetKeepsWatermark ||
              !f.FlushWindowStartsAtWatermark,
            fixedWith: {
              FlushFailureWithoutWriteKeepsWatermark: true,
              ExhaustedBudgetKeepsWatermark: true,
              FlushWindowStartsAtWatermark: true,
            },
            because:
              "a failed or skipped flush advances the watermark, or the flush window starts after the watermark.",
          },
          {
            when: (f) => !f.SaveWithTooFewCallsWaits,
            fixedWith: { SaveWithTooFewCallsWaits: true },
            because:
              "a flush that starts with fewer calls than its steps stops at the last one with facts still unsaved, and the watermark moves to the cut as if it had saved them all.",
          },
          {
            when: (f) =>
              !f.OldestPartFlushesFirst ||
              !f.FirstWriteMovesWatermarkToPartEnd ||
              !f.StoppedPartHoldsNewerParts,
            fixedWith: {
              OldestPartFlushesFirst: true,
              FirstWriteMovesWatermarkToPartEnd: true,
              StoppedPartHoldsNewerParts: true,
            },
            because:
              "with several parts waiting, a newer part is flushed while an older one still waits, or the first write moves the watermark past parts that no flush has read.",
          },
        ],
        breakWith: [
          { EraseKeepsUnflushedWindow: false },
          { FlushFailureWithoutWriteKeepsWatermark: false },
          { ExhaustedBudgetKeepsWatermark: false },
          { SaveWithTooFewCallsWaits: false },
          { FlushWindowStartsAtWatermark: false },
          { OldestPartFlushesFirst: false },
          { FirstWriteMovesWatermarkToPartEnd: false },
          { StoppedPartHoldsNewerParts: false },
        ],
        witness: "WitnessPendingSegmentFlushed",
      },
      {
        name: "NoFlushSharedByParts",
        says: "No flush reads entries of two parts of the chat while an episode still shows the border between them.",
        harm: "Two parts share the steps of one flush, so facts of the newer part are lost when the AI saves them one by one.",
        breaksWhen: [
          {
            when: (f) => !f.EachPartHasItsOwnFlush,
            fixedWith: { EachPartHasItsOwnFlush: true },
            because: "one flush reads every part above the watermark, up to the new cut.",
          },
        ],
        breakWith: [{ EachPartHasItsOwnFlush: false }],
        witness: "WitnessSecondPartFlushed",
      },
      {
        name: "SummaryKeepsItsCalls",
        says: "A job that flushed after an older part of the same stretch was flushed, by this job or by an earlier one of the same day, coach and daemon run, still has every maintenance call that its summary can use.",
        harm: "Catching up uses the calls of the summary, so the coach keeps a digest without AI instead of a summary.",
        breaksWhen: [
          {
            when: (f) => !f.FurtherFlushKeepsSummaryCalls,
            fixedWith: { FurtherFlushKeepsSummaryCalls: true },
            because: "a further flush starts with calls for its own steps only.",
          },
          {
            when: (f) => !f.LaterJobKeepsSummaryCalls || !f.BrokenOffFlushIsRemembered,
            fixedWith: { LaterJobKeepsSummaryCalls: true, BrokenOffFlushIsRemembered: true },
            because:
              "a job that follows a failed or aborted one does not know that an older part was flushed today, so its first flush starts with calls for its own steps only.",
          },
        ],
        breakWith: [
          { FurtherFlushKeepsSummaryCalls: false },
          { LaterJobKeepsSummaryCalls: false },
          { BrokenOffFlushIsRemembered: false },
        ],
        witness: "WitnessSummaryAfterCatchUpInAnEarlierJob",
      },
      {
        name: "NoFlushHeldBackWithoutCatchUp",
        says: "The first flush of a job waits with calls for all its steps left only when an earlier job of the same day, coach and daemon run flushed an older part of the same stretch.",
        harm: "New facts reach the notes a day later than they need to, also in a chat where no part ever waited.",
        breaksWhen: [
          {
            when: (f) => !f.OnlyOlderPartsAreRemembered,
            fixedWith: { OnlyOlderPartsAreRemembered: true },
            because: "the flush of the newest part counts as catching up.",
          },
          {
            when: (f) =>
              !f.OlderPartMemoryNamesItsStretch ||
              !f.NewDayForgetsOlderPart ||
              !f.NewCoachForgetsOlderPart,
            fixedWith: {
              OlderPartMemoryNamesItsStretch: true,
              NewDayForgetsOlderPart: true,
              NewCoachForgetsOlderPart: true,
            },
            because:
              "what the scheduler remembers outlives its stretch, its day or its coach, and holds back a flush that has its calls.",
          },
        ],
        breakWith: [
          { OnlyOlderPartsAreRemembered: false },
          { OlderPartMemoryNamesItsStretch: false },
          { NewDayForgetsOlderPart: false },
          { NewCoachForgetsOlderPart: false },
        ],
        witness: "WitnessFirstFlushWaitsAfterCatchUp",
      },
    ],
    steps: {
      Initial:
        "The timeline right after the move: first try with a flush-pending segment, or Try again after a live turn, with or without model text",
      NewDay: "A new day starts, and all maintenance calls are back",
      CoachChanges: "The athlete changes the coach or the AI, and a new runner attaches",
      Restart: "The daemon is killed and starts again (a normal quit aborts the job first)",
      JobStarts: "A compaction job reads the context state and chooses its range",
      PartStarts:
        "The job reads the flush window of the next part, and its flush starts, has to wait, or has nothing to read",
      FlushWrites: "The memory flush's first memory_write or ledger_append lands",
      FlushReturns:
        "runMemoryFlush returns and flushThrough advances the watermark to the end of the part",
      FlushThrows: "runMemoryFlush throws (provider error, or the abort from a new message)",
      JobEnds: "The job summarizes and commits the episode, or stops",
      TurnStarts: "The athlete sends a message; the turn aborts the job",
      TurnFlushesInRam: "The turn runs the in-RAM soft-threshold flush",
      TurnCommits: "The turn commits its entry, with model text or stopped before any reply",
      DeleteHistory: "Delete history commits repository.erase",
    },
  },
];
