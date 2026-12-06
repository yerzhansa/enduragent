// Source facts, model specifications, rules, witnesses, and covered code anchors
// for npm CLI binary lifecycle, crash breadcrumbs, terminal REPL, sync scheduler,
// session-lock shutdown drain, memory flush durability, Codex OAuth multi-process
// refresh, and Intervals.icu credential health / rate-limit guards.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "cli-runtime" | "auth-network";

export type CliRuntimeFlag =
  | "CliCloseMarksCleanShutdown"
  | "ReplSerializesLines"
  | "SchedulerDelaysOnMissingState"
  | "SchedulerStartGuardsRunning"
  | "DrainLoopsUntilLocksSettle"
  | "RecoveryFlushMergesRamAndDisk"
  | "PreCompactionFlushBoundsCountToHistory"
  | "RecoverIntentPreservesFlushPending"
  | "CrashHandlerChecksLatch";

export type AuthNetworkFlag =
  | "ReauthChecksDiskSnapshot"
  | "ProbeGuardedAgainstNewer401"
  | "RateLimitBackoffMonotonic"
  | "RateLimitShortCircuitsWhenBlocked";

export type FlagName = CliRuntimeFlag | AuthNetworkFlag;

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
  // Known open finding on origin/main (documented, not hidden). Omitting `finding`
  // marks a cause as a regression, which fails check.ts with exit 1.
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

export const RUN_BINARY = "packages/core/src/run-binary.ts";
export const PROCESS_GUARD = "packages/core/src/process-guard.ts";
export const SCHEDULER = "packages/core/src/reference/sync/scheduler.ts";
export const REFERENCE_RUNTIME = "packages/core/src/reference/runtime.ts";
export const INTERVALS_RATE_LIMIT = "packages/core/src/intervals-rate-limit.ts";
export const INTERVALS_HEALTH = "packages/core/src/intervals-credential-health.ts";
export const AUTH_PROFILES = "packages/core/src/auth/profiles.ts";
export const SESSION_LOCK = "packages/engine/src/agent/session-lock.ts";
export const COACH_AGENT = "packages/engine/src/agent/coach-agent.ts";
export const CONVERSATION_STORE = "packages/core/src/agent/conversation-store.ts";
export const MEMORY_FLUSH = "packages/engine/src/agent/memory-flush.ts";
export const CHAT_MEMORY_FLUSHER = "packages/engine/src/agent/chat-memory-flusher.ts";

export const MODELS: readonly ModelSpec[] = [
  {
    name: "cli-runtime",
    dir: "cli-runtime",
    module: "CliReplSchedulerMemory",
    flags: [
      {
        name: "CliCloseMarksCleanShutdown",
        says: "run-binary.ts CLI shutdown (closeRuntime or rl.on('close')) calls markCleanShutdown to unlink last-run.json",
        read: (s) => {
          const closeRuntime = s.code(
            s.call(RUN_BINARY, "const closeRuntime = AsyncLocalStorage.bind("),
          );
          const cliBranch = s.code(s.block(RUN_BINARY, "else {\n    usageEvents.announceCli"));
          return (
            /\bmarkCleanShutdown\s*\(/.test(closeRuntime) ||
            /\bmarkCleanShutdown\s*\(/.test(cliBranch)
          );
        },
      },
      {
        name: "ReplSerializesLines",
        says: "run-binary.ts CLI REPL serializes incoming lines (for-await, rl.pause/resume, or explicit queue chaining)",
        read: (s) => {
          const cliBranch = s.code(s.block(RUN_BINARY, "else {\n    usageEvents.announceCli"));
          return (
            /\bfor\s+await\s*\(\s*const\s+\w+\s+of\s+rl\s*\)/.test(cliBranch) ||
            /\brl\.pause\s*\(/.test(cliBranch) ||
            /\b(?:lineQueue|lineChain|pendingLine|replQueue|handlingLine|processingLine)\b[\s\S]*?\.then\s*\(/.test(
              cliBranch,
            )
          );
        },
      },
      {
        name: "SchedulerDelaysOnMissingState",
        says: "scheduler.ts start() waits intervalMs (instead of 0 ms) when .scheduler.json is absent after a failed initial bootstrapReference sync",
        read: (s) => {
          const start = s.code(s.block(SCHEDULER, "start(): void {"));
          const boot = s.code(s.block(REFERENCE_RUNTIME, "export async function bootstrapReference("));
          return (
            (!/\bthis\.nextDelay\s*=\s*0\b/.test(start) && /\bthis\.deps\.intervalMs\b/.test(start)) ||
            /\bscheduler\.start\(\s*[^)\s]+/.test(boot)
          );
        },
      },
      {
        name: "SchedulerStartGuardsRunning",
        says: "scheduler.ts start() guards an in-flight tick latch (not just timerHandle !== null) so re-entrant start() cannot spawn a second timer loop",
        read: (s) => {
          const start = s.code(s.block(SCHEDULER, "start(): void {"));
          const schedNext = s.code(s.block(SCHEDULER, "private scheduleNext(): void {"));
          const hasRunningGuard =
            /\bif\s*\([^)]*this\.(?:started|running|inFlight|tickInFlight|active)\b[^)]*\)\s*return\b/.test(
              start,
            );
          const clearIdx = schedNext.indexOf("this.timerHandle = null");
          const awaitIdx = schedNext.indexOf("await this.deps.runSync");
          const keepsHandleDuringTick = clearIdx === -1 || (awaitIdx !== -1 && clearIdx > awaitIdx);
          return hasRunningGuard || keepsHandleDuringTick;
        },
      },
      {
        name: "DrainLoopsUntilLocksSettle",
        says: "session-lock.ts drainSessionLocks() loops until promises chained onto locks during awaiting also settle",
        read: (s) => {
          const body = s.code(s.block(SESSION_LOCK, "drainSessionLocks("));
          const inner = body.slice(body.indexOf("{"));
          return /\b(?:while|do)\s*\(/.test(inner) || /\bdrainSessionLocks\s*\(/.test(inner);
        },
      },
      {
        name: "RecoveryFlushMergesRamAndDisk",
        says: "chat-memory-flusher.ts recoverResetArchive() queueFlush passes disk unflushed.messages even when ramPending is non-empty",
        read: (s) => {
          const body = s.code(
            s.block(CHAT_MEMORY_FLUSHER, "if (unflushed !== null || ramPending.length > 0) {"),
          );
          return (
            !/\bramPending\.length\s*>\s*0\s*\?\s*\[\s*\]/.test(body) &&
            /\bunflushed\?\.messages\b/.test(body)
          );
        },
      },
      {
        name: "PreCompactionFlushBoundsCountToHistory",
        says: "chat-memory-flusher.ts flushNewMessages (called by coach-agent.ts pre-compaction) does not advance lastFlushMessageCount past persisted history.length before appendTurn succeeds",
        read: (s) => {
          const flushNew = s.code(s.block(CHAT_MEMORY_FLUSHER, "async flushNewMessages("));
          const preCompact = s.code(s.block(COACH_AGENT, "if (\n              shouldCompact({"));
          return (
            !/\bmarkFlushed\(\s*chatId\s*,\s*history\.length\s*\+\s*currentTurn\.length\s*\)/.test(
              flushNew,
            ) || !/\[\s*userTurnMessage\s*\]/.test(preCompact)
          );
        },
      },
      {
        name: "RecoverIntentPreservesFlushPending",
        says: "conversation-store.ts recoverIntent() preserves flushPending from resetConversation when finishing an interrupted reset",
        read: (s) => {
          const recover = s.code(s.block(CONVERSATION_STORE, "private recoverIntent("));
          const reset = s.code(s.block(CONVERSATION_STORE, "resetConversation("));
          return /\bflushPending\b/.test(recover) && /\bflushPending\b/.test(reset);
        },
      },
      {
        name: "CrashHandlerChecksLatch",
        says: "process-guard.ts installCrashHandlers() checks handlersInstalled and guards onDeath with if (crashing) return; crashing = true before logging and exit",
        read: (s) => {
          const body = s.code(s.block(PROCESS_GUARD, "export function installCrashHandlers("));
          const onceGuard = /\bif\s*\(\s*handlersInstalled\s*\)\s*return\b/.test(body);
          const latchIdx = body.search(
            /\bif\s*\(\s*crashing\s*\)\s*return\b[\s\S]*?\bcrashing\s*=\s*true\b/,
          );
          const logIdx = body.search(/\bwriteLastGaspLine\s*\(/);
          const exitIdx = body.search(/\bprocess\.exit\s*\(\s*1\s*\)/);
          return (
            onceGuard &&
            latchIdx !== -1 &&
            logIdx !== -1 &&
            exitIdx !== -1 &&
            latchIdx < logIdx &&
            logIdx < exitIdx
          );
        },
      },
    ],
    rules: [
      {
        name: "CleanCliExitClearsCrashBreadcrumb",
        says: "Exiting the CLI REPL cleanly (/quit, /exit, or EOF rl.close()) clears last-run.json so the next boot does not falsely log previous_run_unclean.",
        harm: "Every normal CLI exit leaves last-run.json with status='running', causing the next boot to log a false previous_run_unclean crash warning and masking real crashes.",
        breaksWhen: [
          {
            when: (f) => !f.CliCloseMarksCleanShutdown,
            fixedWith: { CliCloseMarksCleanShutdown: true },
            because:
              "run-binary.ts CLI rl.on('close') and closeRuntime never call markCleanShutdown({ dataDir: config.dataDir })",
          },
        ],
        breakWith: [{ CliCloseMarksCleanShutdown: false }],
        witness: "WitnessCleanCliReboot",
      },
      {
        name: "ReplSerializesInputLines",
        says: "While a CLI REPL line is executing (workout approval, engine.chat, or proposal confirm), a second input line never starts concurrently.",
        harm: "Pasted multi-line input or typing ahead during a turn triggers concurrent rl.on('line') handlers that race terminalWorkoutApproval, engine.chat, rl.question, and rl.prompt().",
        breaksWhen: [
          {
            when: (f) => !f.ReplSerializesLines,
            fixedWith: { ReplSerializesLines: true },
            because:
              "run-binary.ts CLI rl.on('line') runs an unserialized async callback without pausing readline or queuing lines",
          },
        ],
        breakWith: [{ ReplSerializesLines: false }],
        witness: "WitnessReplTwoLines",
      },
      {
        name: "SchedulerWaitsAfterFailedBootAndNoDuplicateLoops",
        says: "After a failed initial bootstrapReference sync, Scheduler waits intervalMs instead of firing at 0 ms, and calling start() during an in-flight tick never spawns a second concurrent timer loop.",
        harm: "Cold-start sync failure immediately retries at 0 ms (hammering intervals.icu), and a re-entrant start() while a tick has cleared timerHandle = null leaks a second recursive timer loop that stop() cannot cancel.",
        breaksWhen: [
          {
            when: (f) => !f.SchedulerDelaysOnMissingState,
            fixedWith: { SchedulerDelaysOnMissingState: true },
            because:
              "scheduler.ts start() sets this.nextDelay = 0 when .scheduler.json is absent after a failed initial sync",
          },
          {
            when: (f) => !f.SchedulerStartGuardsRunning,
            fixedWith: { SchedulerStartGuardsRunning: true },
            because:
              "scheduler.ts start() only checks this.timerHandle !== null while scheduleNext() sets timerHandle = null before awaiting runSync",
          },
        ],
        breakWith: [
          { SchedulerDelaysOnMissingState: false, SchedulerStartGuardsRunning: true },
          { SchedulerDelaysOnMissingState: true, SchedulerStartGuardsRunning: false },
        ],
        witness: "WitnessSchedulerFailedBootAndReentrant",
      },
      {
        name: "StaleResetNeverDropsUnflushedArchive",
        says: "When both in-RAM pendingFlushMessages and a .reset .flush-pending disk archive exist (or a reset intent is recovered after crash), neither is discarded without flushing, and a failed pre-compaction turn never over-advances lastFlushMessageCount past persisted history.",
        harm: "Long-term coaching memories from reset or compacted sessions are silently deleted without ever being flushed, and subsequent turns skip newly persisted messages.",
        breaksWhen: [
          {
            when: (f) => !f.RecoveryFlushMergesRamAndDisk,
            fixedWith: { RecoveryFlushMergesRamAndDisk: true },
            because:
              "chat-memory-flusher.ts recovery passes [] instead of unflushed.messages when ramPending.length > 0, then markDiskFlushed() deletes the unflushed disk archive marker",
          },
          {
            when: (f) => !f.PreCompactionFlushBoundsCountToHistory,
            fixedWith: { PreCompactionFlushBoundsCountToHistory: true },
            because:
              "chat-memory-flusher.ts flushNewMessages marks history.length + currentTurn.length flushed before appendTurn succeeds, over-advancing lastFlushMessageCount if the turn fails",
          },
          {
            when: (f) => !f.RecoverIntentPreservesFlushPending,
            fixedWith: { RecoverIntentPreservesFlushPending: true },
            because:
              "conversation-store.ts recoverIntent() calls finishReset(intent) without preserving flushPending from an interrupted explicit reset",
          },
        ],
        breakWith: [
          {
            RecoveryFlushMergesRamAndDisk: false,
            PreCompactionFlushBoundsCountToHistory: true,
            RecoverIntentPreservesFlushPending: true,
          },
          {
            RecoveryFlushMergesRamAndDisk: true,
            PreCompactionFlushBoundsCountToHistory: false,
            RecoverIntentPreservesFlushPending: true,
          },
          {
            RecoveryFlushMergesRamAndDisk: true,
            PreCompactionFlushBoundsCountToHistory: true,
            RecoverIntentPreservesFlushPending: false,
          },
        ],
        witness: "WitnessMemoryRecoveryAndPreCompaction",
      },
      {
        name: "ShutdownDrainsChainedSessionFlush",
        says: "drainSessionLocks() during CLI shutdown waits for any queueFlush chained onto locks by an in-flight turn before settling and calling process.exit(0).",
        harm: "Exiting during a turn snapshots only the active turn promise, lets process.exit(0) terminate the process while the chained memory flush is still running, and drops coaching memories.",
        breaksWhen: [
          {
            when: (f) => !f.DrainLoopsUntilLocksSettle,
            fixedWith: { DrainLoopsUntilLocksSettle: true },
            because:
              "session-lock.ts drainSessionLocks() executes a single Promise.all(locks.values()) snapshot and misses follow-up promises chained onto locks while awaiting",
          },
        ],
        breakWith: [{ DrainLoopsUntilLocksSettle: false }],
        witness: "WitnessShutdownWithChainedFlush",
      },
      {
        name: "CrashHandlerReentrancyLatch",
        says: "A throw or second fatal event inside uncaughtException/unhandledRejection never re-enters onDeath twice.",
        harm: "Re-entering onDeath loops last-gasp logging and breadcrumb writes indefinitely instead of exiting cleanly on the first fatal error.",
        breaksWhen: [
          {
            when: (f) => !f.CrashHandlerChecksLatch,
            fixedWith: { CrashHandlerChecksLatch: true },
            because:
              "process-guard.ts installCrashHandlers() no longer guards onDeath with if (crashing) return; crashing = true",
          },
        ],
        breakWith: [{ CrashHandlerChecksLatch: false }],
        witness: "WitnessCrashReentryAttempted",
      },
    ],
    steps: {
      BootCliSyncOk: "CLI boots, logBootLine writes breadcrumb='running', initial sync succeeds, Scheduler arms intervalMs",
      BootCliSyncFailed: "CLI boots, logBootLine writes breadcrumb='running', initial sync fails, Scheduler starts",
      SchedulerTickFires: "Scheduler timer fires, clears timerHandle = null, and awaits runSync",
      SchedulerReentrantStart: "scheduler.start() is invoked again while a tick is in flight",
      SchedulerTickFinishes: "In-flight scheduled runSync finishes",
      ReplLineStarts: "Athlete submits a line in CLI REPL (rl.on('line') -> engine.chat)",
      TurnQueuesFlush: "In-flight chat() turn calls queueFlush, chaining P2 onto session-lock behind P1",
      TurnFinishes: "In-flight chat() turn finishes and releases P1",
      QueuedFlushFinishes: "Chained queueFlush (P2) finishes",
      TrimFlushFailsDeferRam: "Pre-compaction trim flush fails; deferUnflushed stores messages in pendingFlushMessages",
      StaleResetArchivesDisk: "Stale session reset archives remaining messages to .reset .flush-pending on disk",
      RecoveryFlushRuns: "Next turn runs recovery flush over RAM pendingFlushMessages and disk archive",
      PreCompactionTurnFails: "Pre-compaction flush runs with [userTurnMessage], then the turn fails before appendTurn",
      ExplicitResetCrashesMidIntent: "Explicit resetSession fails pre-reset flush, writes reset intent, and crashes before finishReset",
      CliCloseStarts: "CLI exits via /quit or EOF (rl.on('close') -> closeRuntime -> engine.settle -> drainSessionLocks)",
      CliProcessExits: "closeRuntime drain settles and CLI calls process.exit(0)",
      UncaughtExceptionFires: "Uncaught exception/rejection triggers process-guard.ts onDeath",
      CrashHandlerReenters: "Nested error fires inside onDeath",
      CrashHandlerExits: "onDeath finishes and calls process.exit(1)",
      RebootCli: "Next CLI launch runs logBootLine and conversation-store.ts recoverIntent",
    },
  },
  {
    name: "auth-network",
    dir: "auth-network",
    module: "OAuthIntervalsGuards",
    flags: [
      {
        name: "ReauthChecksDiskSnapshot",
        says: "profiles.ts refreshWithReauthConfirmation() checks whether the reloaded on-disk snapshot already changed from initial before calling refreshCodexToken(onDisk.profile.refresh)",
        read: (s) => {
          const body = s.code(
            s.block(AUTH_PROFILES, "async function refreshWithReauthConfirmation("),
          );
          const reloadAt = body.indexOf("loadOAuthProfileSnapshot(");
          const retryAt = body.indexOf("refreshCodexToken(onDisk.profile.refresh");
          const between =
            reloadAt === -1 ? "" : body.slice(reloadAt, retryAt === -1 ? undefined : retryAt);
          return (
            reloadAt !== -1 &&
            /\bonDisk\.(?:stored\.revision|profile\.access|profile\.refresh)\s*!==\s*initial\.(?:stored\.revision|profile\.access|profile\.refresh)/.test(
              between,
            )
          );
        },
      },
      {
        name: "ProbeGuardedAgainstNewer401",
        says: "intervals-credential-health.ts applyProbe()/confirmForbidden() guards against clearing a newer 401 rejection",
        read: (s) => {
          const mark = s.code(s.block(INTERVALS_HEALTH, "function markRejected("));
          const apply = s.code(s.block(INTERVALS_HEALTH, "function applyProbe("));
          const confirm = s.code(s.block(INTERVALS_HEALTH, "function confirmForbidden("));
          const thenIdx = confirm.indexOf(".then(");
          const afterThen = thenIdx === -1 ? "" : confirm.slice(thenIdx);
          const guardsRejected =
            /rejectedCredentials\.has\s*\(\s*key\s*\)/.test(apply) ||
            /rejectedCredentials\.has\s*\(\s*key\s*\)/.test(afterThen);
          const hasEpoch =
            /\b(?:generation|epoch|version)\b/i.test(mark) &&
            (/\b(?:generation|epoch|version)\b/i.test(apply) ||
              /\b(?:generation|epoch|version)\b/i.test(confirm));
          return guardsRejected || hasEpoch;
        },
      },
      {
        name: "RateLimitBackoffMonotonic",
        says: "intervals-rate-limit.ts respectIntervalsRetryAfter() preserves any longer active blockedUntil window when a concurrent shorter 429 Retry-After arrives",
        read: (s) => {
          const body = s.code(
            s.block(INTERVALS_RATE_LIMIT, "export function respectIntervalsRetryAfter("),
          );
          const idx429 = body.indexOf("response.status === 429");
          const after429 = idx429 === -1 ? "" : body.slice(idx429);
          return (
            /Math\.max\s*\([\s\S]*?blockedUntil\.get\s*\(\s*key\s*\)/.test(after429) ||
            /blockedUntil\.get\s*\(\s*key\s*\)[\s\S]*?Math\.max/.test(after429) ||
            /blockedUntil\.get\s*\(\s*key\s*\)[\s\S]*?[<>]/.test(after429)
          );
        },
      },
      {
        name: "RateLimitShortCircuitsWhenBlocked",
        says: "intervals-rate-limit.ts respectIntervalsRetryAfter() returns synthetic heldResponse(429) before calling baseFetch while blockedUntil > now",
        read: (s) => {
          const body = s.code(
            s.block(INTERVALS_RATE_LIMIT, "export function respectIntervalsRetryAfter("),
          );
          const fetchIdx = body.indexOf("baseFetch(");
          const before = fetchIdx === -1 ? "" : body.slice(0, fetchIdx);
          return /\buntil\s*>\s*now\b/.test(before) && /\breturn\s+heldResponse\s*\(/.test(before);
        },
      },
    ],
    rules: [
      {
        name: "RefreshReauthUsesFreshDiskToken",
        says: "When Process 2 hits reauth because Process 1 already rotated the OAuth token on disk, refreshWithReauthConfirmation adopts the fresh disk token instead of re-rotating the freshly written refresh token.",
        harm: "Process 2 consumes Process 1's brand-new single-use refresh token, causing redundant token rotations and cascading RefreshTokenReusedError failures across concurrent CLI/Desktop/Telegram processes.",
        breaksWhen: [
          {
            when: (f) => !f.ReauthChecksDiskSnapshot,
            fixedWith: { ReauthChecksDiskSnapshot: true },
            because:
              "profiles.ts refreshWithReauthConfirmation() reloads onDisk after reauth but unconditionally calls refreshCodexToken(onDisk.profile.refresh) without checking whether onDisk already changed",
          },
        ],
        breakWith: [{ ReauthChecksDiskSnapshot: false }],
        witness: "WitnessP2ReauthAfterP1Save",
      },
      {
        name: "HealthProbeCannotClearNewer401",
        says: "An earlier 403 health probe resolving 2xx never clears a newer 401 credential rejection, and a concurrent shorter 429 Retry-After never shrinks an active longer backoff window.",
        harm: "A stale probe hides a real OAuth revocation (suppressing re-auth prompts for 10 minutes), and a shorter concurrent 429 overrides a longer Retry-After so requests resume hammering a rate-limited intervals.icu account early.",
        breaksWhen: [
          {
            when: (f) => !f.ProbeGuardedAgainstNewer401,
            fixedWith: { ProbeGuardedAgainstNewer401: true },
            because:
              "intervals-credential-health.ts applyProbe() unconditionally calls clearRejected(key) on 2xx without checking whether a newer 401 arrived after the probe started",
          },
          {
            when: (f) => !f.RateLimitBackoffMonotonic,
            fixedWith: { RateLimitBackoffMonotonic: true },
            because:
              "intervals-rate-limit.ts respectIntervalsRetryAfter() overwrites blockedUntil.set(key, ...) without taking Math.max against any longer active window",
          },
        ],
        breakWith: [
          { ProbeGuardedAgainstNewer401: false, RateLimitBackoffMonotonic: true },
          { ProbeGuardedAgainstNewer401: true, RateLimitBackoffMonotonic: false },
        ],
        witness: "WitnessProbeRaceAndConcurrent429",
      },
      {
        name: "RateLimitBlockShortCircuitsCalls",
        says: "While blockedUntil is active in respectIntervalsRetryAfter, subsequent requests fail fast with synthetic 429 without calling baseFetch.",
        harm: "Continuing to hit intervals.icu during an active Retry-After window extends rate-limit bans and wastes request budget.",
        breaksWhen: [
          {
            when: (f) => !f.RateLimitShortCircuitsWhenBlocked,
            fixedWith: { RateLimitShortCircuitsWhenBlocked: true },
            because:
              "intervals-rate-limit.ts respectIntervalsRetryAfter() no longer returns heldResponse() before baseFetch while until > now",
          },
        ],
        breakWith: [{ RateLimitShortCircuitsWhenBlocked: false }],
        witness: "WitnessBlockedCallObserved",
      },
    ],
    steps: {
      P1LoadsSnapshot: "Process 1 loads auth-profiles.json snapshot (token gen 1)",
      P2LoadsSnapshot: "Process 2 loads auth-profiles.json snapshot (token gen 1) before Process 1 saves",
      P1RefreshesToken: "Process 1 calls refreshCodexToken(R1) -> server rotates single-use token to gen 2",
      P1SavesToken: "Process 1 persists token gen 2 via compareAndSaveStoredProfile",
      P2HitsReauth: "Process 2 calls refreshCodexToken(R1) -> server returns reauth",
      P2ReloadsDiskAfterReauth: "Process 2 waits REFRESH_RETRY_DELAY_MS and reloads auth-profiles.json from disk",
      Intervals403StartsProbe: "403 response triggers confirmForbidden and starts athlete/0 probe",
      Intervals401MarksRejected: "Concurrent request receives 401 -> markRejected adds key to rejectedCredentials",
      HealthProbeResolves2xx: "Earlier 403 probe resolves with 2xx -> applyProbe(key, 'accepted')",
      RateLimitReqAEnters: "Request A passes open blockedUntil gate into baseFetch",
      RateLimitReqBEnters: "Request B concurrently passes open blockedUntil gate into baseFetch",
      RateLimitReqA429Long: "Request A receives 429 Retry-After: 60 s -> sets blockedUntil to long window",
      RateLimitReqB429Short: "Request B receives 429 Retry-After: 10 s -> updates blockedUntil",
      RateLimitSubsequentCall: "Subsequent request invokes wrapped fetch while blockedUntil is active",
    },
  },
];

// Every covered code block/call fingerprinted in references/coverage.json.
export const COVERED: readonly Covered[] = [
  // Model 1: cli-runtime
  {
    file: RUN_BINARY,
    kind: "call",
    needle: "installCrashHandlers({",
    models: "CliReplSchedulerMemory: BootCliSyncOk, BootCliSyncFailed, UncaughtExceptionFires",
  },
  {
    file: RUN_BINARY,
    kind: "call",
    needle: "logBootLine({",
    models: "CliReplSchedulerMemory: BootCliSyncOk, BootCliSyncFailed, RebootCli",
  },
  {
    file: RUN_BINARY,
    kind: "call",
    needle: "const closeRuntime = AsyncLocalStorage.bind(",
    models: "CliReplSchedulerMemory: CliCloseStarts, CliProcessExits",
  },
  {
    file: RUN_BINARY,
    kind: "block",
    needle: "else {\n    usageEvents.announceCli",
    models: "CliReplSchedulerMemory: CliCloseStarts, CliProcessExits, ReplLineStarts, TurnFinishes",
  },
  {
    file: PROCESS_GUARD,
    kind: "block",
    needle: "export function installCrashHandlers(",
    models: "CliReplSchedulerMemory: UncaughtExceptionFires, CrashHandlerReenters, CrashHandlerExits",
  },
  {
    file: PROCESS_GUARD,
    kind: "block",
    needle: "export function logBootLine(",
    models: "CliReplSchedulerMemory: BootCliSyncOk, BootCliSyncFailed, RebootCli",
  },
  {
    file: PROCESS_GUARD,
    kind: "block",
    needle: "export function markCleanShutdown(",
    models: "CliReplSchedulerMemory: CliProcessExits",
  },
  {
    file: SCHEDULER,
    kind: "block",
    needle: "start(): void {",
    models: "CliReplSchedulerMemory: BootCliSyncOk, BootCliSyncFailed, SchedulerReentrantStart",
  },
  {
    file: SCHEDULER,
    kind: "block",
    needle: "stop(): void {",
    models: "CliReplSchedulerMemory: CliCloseStarts",
  },
  {
    file: SCHEDULER,
    kind: "block",
    needle: "private scheduleNext(): void {",
    models: "CliReplSchedulerMemory: SchedulerTickFires, SchedulerTickFinishes",
  },
  {
    file: REFERENCE_RUNTIME,
    kind: "block",
    needle: "export async function bootstrapReference(",
    models: "CliReplSchedulerMemory: BootCliSyncOk, BootCliSyncFailed",
  },
  {
    file: SESSION_LOCK,
    kind: "block",
    needle: "export async function withSessionLock<T>(",
    models: "CliReplSchedulerMemory: ReplLineStarts, TurnQueuesFlush, TurnFinishes",
  },
  {
    file: SESSION_LOCK,
    kind: "block",
    needle: "drainSessionLocks(",
    models: "CliReplSchedulerMemory: CliCloseStarts, TurnFinishes, QueuedFlushFinishes",
  },
  {
    file: CHAT_MEMORY_FLUSHER,
    kind: "block",
    needle: "async flushNewMessages(",
    models: "CliReplSchedulerMemory: PreCompactionTurnFails",
  },
  {
    file: CHAT_MEMORY_FLUSHER,
    kind: "block",
    needle: "markTurnPersisted(chatId: string, turnId: string): void {",
    models: "CliReplSchedulerMemory: PreCompactionTurnFails",
  },
  {
    file: COACH_AGENT,
    kind: "call",
    needle: "this.flusher.markTurnPersisted(",
    models: "CliReplSchedulerMemory: PreCompactionTurnFails",
  },
  {
    file: COACH_AGENT,
    kind: "block",
    needle: "settle(chatId?: string): Promise<void> {",
    models: "CliReplSchedulerMemory: CliCloseStarts",
  },
  {
    file: CHAT_MEMORY_FLUSHER,
    kind: "block",
    needle: "  queueFlush(\n",
    models: "CliReplSchedulerMemory: TurnQueuesFlush, RecoveryFlushRuns, QueuedFlushFinishes",
  },
  {
    file: CHAT_MEMORY_FLUSHER,
    kind: "block",
    needle: "recoverResetArchive(\n",
    models: "CliReplSchedulerMemory: RecoveryFlushRuns",
  },
  {
    file: COACH_AGENT,
    kind: "call",
    needle: "this.flusher.recoverResetArchive(",
    models: "CliReplSchedulerMemory: RecoveryFlushRuns",
  },
  {
    file: MEMORY_FLUSH,
    kind: "block",
    needle: "export function archiveMessagesAfter(",
    models: "CliReplSchedulerMemory: RecoveryFlushRuns",
  },
  {
    file: COACH_AGENT,
    kind: "block",
    needle: "if (\n              shouldCompact({",
    models: "CliReplSchedulerMemory: PreCompactionTurnFails",
  },
  {
    file: COACH_AGENT,
    kind: "block",
    needle: "async resetSession(chatId: string)",
    models: "CliReplSchedulerMemory: ExplicitResetCrashesMidIntent",
  },
  {
    file: CONVERSATION_STORE,
    kind: "block",
    needle: "resetConversation(",
    models: "CliReplSchedulerMemory: StaleResetArchivesDisk, ExplicitResetCrashesMidIntent",
  },
  {
    file: CONVERSATION_STORE,
    kind: "block",
    needle: "private finishReset(",
    models: "CliReplSchedulerMemory: StaleResetArchivesDisk, RebootCli",
  },
  {
    file: CONVERSATION_STORE,
    kind: "block",
    needle: "private recoverIntent(",
    models: "CliReplSchedulerMemory: RebootCli",
  },
  // Model 2: auth-network
  {
    file: AUTH_PROFILES,
    kind: "block",
    needle: "async function refreshWithReauthConfirmation(",
    models: "OAuthIntervalsGuards: P1RefreshesToken, P2HitsReauth, P2ReloadsDiskAfterReauth",
  },
  {
    file: AUTH_PROFILES,
    kind: "block",
    needle: "export async function getFreshToken(",
    models: "OAuthIntervalsGuards: P1LoadsSnapshot, P2LoadsSnapshot",
  },
  {
    file: AUTH_PROFILES,
    kind: "block",
    needle: "async function getFreshTokenExclusive(",
    models: "OAuthIntervalsGuards: P1LoadsSnapshot, P1SavesToken, P2LoadsSnapshot",
  },
  {
    file: INTERVALS_HEALTH,
    kind: "block",
    needle: "function markRejected(",
    models: "OAuthIntervalsGuards: Intervals401MarksRejected",
  },
  {
    file: INTERVALS_HEALTH,
    kind: "block",
    needle: "function applyProbe(",
    models: "OAuthIntervalsGuards: HealthProbeResolves2xx",
  },
  {
    file: INTERVALS_HEALTH,
    kind: "block",
    needle: "function confirmForbidden(",
    models: "OAuthIntervalsGuards: Intervals403StartsProbe, HealthProbeResolves2xx",
  },
  {
    file: INTERVALS_HEALTH,
    kind: "block",
    needle: "export function trackIntervalsCredentialHealth(",
    models: "OAuthIntervalsGuards: Intervals403StartsProbe, Intervals401MarksRejected",
  },
  {
    file: INTERVALS_RATE_LIMIT,
    kind: "block",
    needle: "export function respectIntervalsRetryAfter(",
    models:
      "OAuthIntervalsGuards: RateLimitReqAEnters, RateLimitReqBEnters, RateLimitReqA429Long, RateLimitReqB429Short, RateLimitSubsequentCall",
  },
];
