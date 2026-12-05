// Source facts, model specifications, rules, witnesses, and covered code anchors
// for the Telegram bot runtime (polling lifecycle, work ledger generations,
// chatBuffers coalescing, update offsets, callbacks, /start, /sync, /update,
// and makeBotShutdown).
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "polling-lifecycle" | "dispatch-coalescing";

export type PollingLifecycleFlag =
  | "UpdateRequiresPrimaryOperator"
  | "UpdateFailureNotifiesAndRecovers"
  | "UpdateSuccessRunsCleanShutdown"
  | "PollingChecksResultOk"
  | "SealedGenerationRejectsBatchUpdates"
  | "StartAndSyncDispatchAsync"
  | "ShutdownRunsCleanupOnStopError"
  | "ReleaseKeepsCurrentGeneration"
  | "StopSerializesConcurrentCalls"
  | "DirectSendChecksSealed";

export type DispatchCoalescingFlag =
  | "FlushRunsInBufferScope"
  | "OffsetsRunBeforeSlashFlush"
  | "StartAndSyncDispatchAsync"
  | "WcCallbackCatchesAndNotifies"
  | "CgCallbackCatchesAndNotifies"
  | "WcCallbackGuardsDoubleTap"
  | "OffsetsBlockReplayInEpoch";

export type FlagName = PollingLifecycleFlag | DispatchCoalescingFlag;

export type FlagMap = Record<string, boolean>;

export interface Source {
  read(file: string): string;
  block(file: string, needle: string, nth?: number): string;
  call(file: string, needle: string, nth?: number): string;
  statement(file: string, needle: string, nth?: number): string;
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
  // Known open finding on sync commit (documented, not hidden). Omitting `finding`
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

export const TELEGRAM = "packages/core/src/channels/telegram.ts";
export const WORK_LEDGER = "packages/core/src/channels/telegram-work-ledger.ts";
export const UPDATE_OFFSETS = "packages/core/src/channels/telegram-update-offsets.ts";
export const COMMAND_USAGE = "packages/core/src/channels/telegram-command-usage.ts";
export const NPM_HOST = "packages/core/src/channels/npm-telegram-host.ts";
export const UPDATER = "packages/core/src/updater.ts";
export const RUN_BINARY = "packages/core/src/run-binary.ts";

function startAndSyncDispatchAsync(s: Source): boolean {
  const startCmd = s.code(s.call(TELEGRAM, 'bot.command("start",'));
  const syncCmd = s.code(s.call(TELEGRAM, 'bot.command("sync",'));
  const dispatches = (body: string) => /\b(?:dispatch|runTurn)\s*\(/.test(body);
  return dispatches(startCmd) && dispatches(syncCmd);
}

function dispatchBodyOf(handler: string): string {
  const idx = handler.indexOf("dispatch(");
  return idx === -1 ? "" : handler.slice(idx);
}

export const MODELS: readonly ModelSpec[] = [
  {
    name: "polling-lifecycle",
    dir: "polling-lifecycle",
    module: "TelegramPollingLifecycle",
    flags: [
      {
        name: "UpdateRequiresPrimaryOperator",
        says: 'telegram.ts bot.command("update") checks host.authorization.isPrimaryOperator before running self-update',
        read: (s) =>
          /\bisPrimaryOperator\s*\(/.test(s.code(s.call(TELEGRAM, 'bot.command("update",'))),
      },
      {
        name: "UpdateFailureNotifiesAndRecovers",
        says: 'telegram.ts /update install chain .catch notifies the athlete and either restarts polling or exits cleanly',
        read: (s) => {
          const chain = s.code(s.statement(TELEGRAM, "void stopPolling()"));
          const catchIdx = chain.indexOf(".catch(");
          if (catchIdx === -1) return false;
          const catchBody = chain.slice(catchIdx);
          const notifies = /\b(?:ctx\.reply|sendMessage)\s*\(/.test(catchBody);
          const recoversOrExits =
            /\b(?:startPolling|start\s*\(|bot\.start\s*\(|process\.exit\s*\(|shutdown)/.test(
              catchBody,
            );
          return notifies && recoversOrExits;
        },
      },
      {
        name: "UpdateSuccessRunsCleanShutdown",
        says: "/update self-update runs clean shutdown (closeRuntime / markCleanShutdown) before process.exit(0)",
        read: (s) => {
          const chain = s.code(s.statement(TELEGRAM, "void stopPolling()"));
          const host = s.code(s.block(NPM_HOST, "export function createNpmTelegramHost("));
          const selfUpd = s.code(s.block(UPDATER, "export function selfUpdate("));
          const chainCloses = /\b(?:closeRuntime|markCleanShutdown|shutdown|beforeExit|onBeforeExit)\b/.test(
            chain,
          );
          const hostCloses =
            /install:\s*async[\s\S]*?(?:closeRuntime|markCleanShutdown|shutdown|onBeforeExit)/.test(
              host,
            );
          const updaterSkipsRawExit = !/\bprocess\.exit\s*\(\s*0\s*\)/.test(selfUpd);
          return chainCloses || hostCloses || updaterSkipsRawExit;
        },
      },
      {
        name: "PollingChecksResultOk",
        says: "telegram.ts createSecuredBot getUpdates transformer checks result.ok before firing onPollingSuccess",
        read: (s) => {
          const secured = s.code(s.block(TELEGRAM, "function createSecuredBot("));
          return /method\s*!==\s*"getUpdates"[\s\S]*?\bresult\.ok\b[\s\S]*?onPollingSuccess/.test(
            secured,
          );
        },
      },
      {
        name: "SealedGenerationRejectsBatchUpdates",
        says: "telegram.ts middleware drops remaining grammY batch updates once the active generation is sealed before dispatchNewUpdates(offsets)",
        read: (s) => {
          const secured = s.code(s.block(TELEGRAM, "function createSecuredBot("));
          const botBody = s.code(s.block(TELEGRAM, "export function createTelegramBot("));
          const offsetsIdx = botBody.indexOf("dispatchNewUpdates(offsets");
          const preOffsets = offsetsIdx === -1 ? "" : botBody.slice(0, offsetsIdx);
          const trackUpdate = s.code(s.block(WORK_LEDGER, "trackUpdate<T>("));
          const hasSealGuard = (text: string) =>
            /(?:\.sealed\b|\bisSealed\s*\(|!\s*bot\.isRunning\s*\(\))/.test(text);
          const securedUseIdx = secured.indexOf("bot.use(");
          const securedMiddleware = securedUseIdx === -1 ? "" : secured.slice(securedUseIdx);
          return (
            hasSealGuard(securedMiddleware) ||
            /bot\.use\([\s\S]*?(?:\.sealed\b|\bisSealed\s*\(|!\s*bot\.isRunning\s*\(\))/.test(
              preOffsets,
            ) ||
            hasSealGuard(trackUpdate)
          );
        },
      },
      {
        name: "StartAndSyncDispatchAsync",
        says: 'telegram.ts bot.command("start") and bot.command("sync") offload slow work via dispatch() instead of awaiting inline',
        read: startAndSyncDispatchAsync,
      },
      {
        name: "ShutdownRunsCleanupOnStopError",
        says: "run-binary.ts makeBotShutdown still runs closePrepared (closeRuntime) and shutdownCatalog (modelCatalog.shutdown) if deps.stop() throws",
        read: (s) => {
          const body = s.code(s.block(RUN_BINARY, "export function makeBotShutdown("));
          const finallyIdx = body.lastIndexOf("finally");
          const finallyBody = finallyIdx === -1 ? "" : body.slice(finallyIdx);
          const cleanupInFinally =
            /\bclosePrepared\b/.test(finallyBody) && /\bshutdownCatalog\b/.test(finallyBody);
          const stopIdx = body.indexOf("deps.stop()");
          const closeIdx = body.indexOf("deps.closePrepared");
          const stopIsolated =
            stopIdx !== -1 &&
            closeIdx !== -1 &&
            stopIdx < closeIdx &&
            /\bcatch\b/.test(body.slice(stopIdx, closeIdx));
          return cleanupInFinally || stopIsolated;
        },
      },
      {
        name: "ReleaseKeepsCurrentGeneration",
        says: "telegram-work-ledger.ts capture().release() never deletes this.#current from this.#generations",
        read: (s) => {
          const body = s.code(s.block(WORK_LEDGER, "private capture("));
          return (
            /generation\s*!==\s*this\.#current/.test(body) ||
            /this\.#current\s*!==\s*generation/.test(body)
          );
        },
      },
      {
        name: "StopSerializesConcurrentCalls",
        says: "telegram.ts stopPolling() / ledger.stopCurrentGeneration() serializes concurrent stop() calls so a second call cannot mark scope.stopped = true while the first bot.stop() is still in flight",
        read: (s) => {
          const stopStmt = s.code(s.statement(TELEGRAM, "const stopPolling ="));
          const stopGen = s.code(s.block(WORK_LEDGER, "stopCurrentGeneration<T>("));
          const hasLatch =
            /\b(?:stopPromise|pendingStop|inFlightStop|activeStop|stoppingPromise|stopping)\b/.test(
              stopStmt,
            );
          const ledgerGuards =
            /\b(?:stopPromise|pendingStop|stopping|activeStop)\b/.test(stopGen) ||
            /if\s*\(\s*scope\.sealed\b/.test(stopGen);
          return hasLatch || ledgerGuards;
        },
      },
      {
        name: "DirectSendChecksSealed",
        says: "telegram-work-ledger.ts trackDirectSend() rejects sealed generations with TelegramDirectSendSealedError and telegram.ts sendMessage routes through it",
        read: (s) => {
          const direct = s.code(s.block(WORK_LEDGER, "trackDirectSend<T>("));
          const sendStmt = s.code(s.statement(TELEGRAM, "sendMessage:"));
          return (
            /if\s*\(\s*scope\.sealed\s*\)\s*return\s+Promise\.reject\(\s*new\s+TelegramDirectSendSealedError\(/.test(
              direct,
            ) && /\bledger\.trackDirectSend\s*\(/.test(sendStmt)
          );
        },
      },
    ],
    rules: [
      {
        name: "FailedSelfUpdateNeverStrandsBot",
        says: "/update requires isPrimaryOperator, notifies and recovers/exits cleanly if release.install fails after stopPolling(), and runs clean shutdown (closeRuntime/markCleanShutdown) before exiting on success.",
        harm: "Any allowlisted sender (or anyone in open policy) can trigger npm install -g; a failed install leaves the bot a dead silent zombie with polling stopped; a successful install exits via raw process.exit(0) without closeRuntime or markCleanShutdown.",
        breaksWhen: [
          {
            when: (f) => !f.UpdateRequiresPrimaryOperator,
            fixedWith: { UpdateRequiresPrimaryOperator: true },
            finding: "TG-1",
            because:
              'telegram.ts bot.command("update") does not check host.authorization.isPrimaryOperator',
          },
          {
            when: (f) => !f.UpdateFailureNotifiesAndRecovers,
            fixedWith: { UpdateFailureNotifiesAndRecovers: true },
            finding: "TG-1",
            because:
              "telegram.ts /update install .catch only logs self_update_failed without notifying the athlete, restarting polling, or exiting",
          },
          {
            when: (f) => !f.UpdateSuccessRunsCleanShutdown,
            fixedWith: { UpdateSuccessRunsCleanShutdown: true },
            finding: "TG-1",
            because:
              "updater.ts selfUpdate() calls process.exit(0) directly without closeRuntime() or markCleanShutdown()",
          },
        ],
        breakWith: [
          {
            UpdateRequiresPrimaryOperator: false,
            UpdateFailureNotifiesAndRecovers: true,
            UpdateSuccessRunsCleanShutdown: true,
          },
          {
            UpdateRequiresPrimaryOperator: true,
            UpdateFailureNotifiesAndRecovers: false,
            UpdateSuccessRunsCleanShutdown: true,
          },
          {
            UpdateRequiresPrimaryOperator: true,
            UpdateFailureNotifiesAndRecovers: true,
            UpdateSuccessRunsCleanShutdown: false,
          },
        ],
        witness: "WitnessSelfUpdateReached",
      },
      {
        name: "PollingSuccessRequiresOkResponse",
        says: "onPollingSuccess fires only when Telegram's getUpdates JSON envelope has ok === true, never on { ok: false } API errors (500, 429, 401, 409).",
        harm: "Telegram API error responses resolve through grammY's transformer stack before callApi throws GrammyError, falsely reporting polling health as OK while polling is failing.",
        breaksWhen: [
          {
            when: (f) => !f.PollingChecksResultOk,
            fixedWith: { PollingChecksResultOk: true },
            finding: "TG-2",
            because:
              "telegram.ts createSecuredBot calls opts.onPollingSuccess?.() after await previous('getUpdates', ...) without checking result.ok",
          },
        ],
        breakWith: [{ PollingChecksResultOk: false }],
        witness: "WitnessPollErrorObserved",
      },
      {
        name: "StoppedBotAdmitsNoRemainingBatchUpdates",
        says: "Once stop() seals polling in NPM mode, remaining updates in grammY's in-memory batch are never admitted or recorded in TelegramUpdateOffsetStore.",
        harm: "grammY handleUpdates continues looping over remaining in-memory updates after stop() seals polling, recording their update_ids in TelegramUpdateOffsetStore before shutdown kills their turns so Telegram re-deliveries on restart are permanently dropped.",
        breaksWhen: [
          {
            when: (f) => !f.SealedGenerationRejectsBatchUpdates,
            fixedWith: { SealedGenerationRejectsBatchUpdates: true },
            finding: "TG-4",
            because:
              "telegram.ts has no sealed-generation guard ahead of dispatchNewUpdates(offsets) to drop remaining in-memory batch updates after stop()",
          },
        ],
        breakWith: [{ SealedGenerationRejectsBatchUpdates: false }],
        witness: "WitnessBatchProcessedAfterSeal",
      },
      {
        name: "ShutdownBoundsInlineCommandsAndRunsCleanup",
        says: "/start and /sync never block shutdown ahead of the 10 s drain timeout, a failing deps.stop() still runs closeRuntime() and modelCatalog.shutdown(), and snapshot.release() never orphans #current from #generations.",
        harm: "Inline /start or /sync stalls shutdown ahead of the 10 s drain race; a throwing deps.stop() skips closeRuntime() and modelCatalog.shutdown(); and release() deletes #current from #generations, blinding subsequent captures.",
        breaksWhen: [
          {
            when: (f) => !f.StartAndSyncDispatchAsync,
            fixedWith: { StartAndSyncDispatchAsync: true },
            finding: "TG-5",
            because:
              'telegram.ts bot.command("start") and bot.command("sync") await resetSession/operations.sync inline instead of offloading via dispatch()',
          },
          {
            when: (f) => !f.ShutdownRunsCleanupOnStopError,
            fixedWith: { ShutdownRunsCleanupOnStopError: true },
            finding: "TG-5",
            because:
              "run-binary.ts makeBotShutdown places closePrepared and shutdownCatalog inside the same try block after deps.stop(), so a throwing deps.stop() skips both",
          },
          {
            when: (f) => !f.ReleaseKeepsCurrentGeneration,
            fixedWith: { ReleaseKeepsCurrentGeneration: true },
            finding: "TG-5",
            because:
              "telegram-work-ledger.ts capture().release() deletes any sealed+stopped+empty generation without checking generation !== this.#current",
          },
        ],
        breakWith: [
          {
            StartAndSyncDispatchAsync: false,
            ShutdownRunsCleanupOnStopError: true,
            ReleaseKeepsCurrentGeneration: true,
          },
          {
            StartAndSyncDispatchAsync: true,
            ShutdownRunsCleanupOnStopError: false,
            ReleaseKeepsCurrentGeneration: true,
          },
          {
            StartAndSyncDispatchAsync: true,
            ShutdownRunsCleanupOnStopError: true,
            ReleaseKeepsCurrentGeneration: false,
          },
        ],
        witness: "WitnessShutdownCompleted",
      },
      {
        name: "ConcurrentStopPreservesInFlightStop",
        says: "Concurrent stop() calls never mark scope.stopped = true while the first bot.stop() offset-ack request is still in flight.",
        harm: "A second stopPolling() sees bot.isRunning() === false in grammY, resolves immediately, and flips scope.stopped = true while the first bot.stop() is still in flight, letting captureDrain() proceed early.",
        breaksWhen: [
          {
            when: (f) => !f.StopSerializesConcurrentCalls,
            fixedWith: { StopSerializesConcurrentCalls: true },
            finding: "TG-6b",
            because:
              "telegram.ts stopPolling() does not share/serialize an in-flight stop promise across concurrent callers",
          },
        ],
        breakWith: [{ StopSerializesConcurrentCalls: false }],
        witness: "WitnessConcurrentStopObserved",
      },
      {
        name: "SealedGenerationBlocksDirectSend",
        says: "Once the active generation is sealed, trackDirectSend rejects new direct sends with TelegramDirectSendSealedError.",
        harm: "Allowing direct sendMessage calls after polling seals can leak outbound messages past captureDrain() or race with shutdown.",
        breaksWhen: [
          {
            when: (f) => !f.DirectSendChecksSealed,
            fixedWith: { DirectSendChecksSealed: true },
            because:
              "telegram-work-ledger.ts trackDirectSend() no longer rejects sealed generations with TelegramDirectSendSealedError",
          },
        ],
        breakWith: [{ DirectSendChecksSealed: false }],
        witness: "WitnessDirectSendWhileSealed",
      },
    ],
    steps: {
      StartPolling: "Telegram bot starts long-polling (ledger.startGeneration -> bot.start)",
      PollGetUpdatesOk: "getUpdates returns a multi-update batch with a remaining update in memory",
      PollGetUpdatesError: "getUpdates returns a Telegram API error ({ ok: false })",
      StartInlineCommand: "Athlete sends /start or /sync",
      FinishInlineCommand: "Inline /start or /sync finishes",
      BeginStopPolling: "stopPolling() seals #current and begins bot.stop()",
      ConcurrentStopPolling: "Second concurrent stopPolling() runs while first bot.stop() is in flight",
      FirstStopResolves: "First bot.stop() offset-ack request resolves",
      ProcessRemainingBatchUpdate:
        "grammY handleUpdates advances to the remaining in-memory batch update after seal",
      CaptureDrainRelease: "captureDrain().wait() finishes and calls snapshot.release()",
      RestartPolling: "startGeneration() opens generation 2 and restarts polling",
      AttemptDirectSend: "telegram.sendMessage() calls ledger.trackDirectSend()",
      TriggerUpdateNonPrimary: "Non-primary allowlisted sender runs /update",
      TriggerUpdatePrimary: "Primary operator runs /update (stopPolling -> captureDrain -> install)",
      UpdateInstallSucceeds: "selfUpdate npm install -g succeeds and exits",
      UpdateInstallFails: "selfUpdate npm install -g fails after stopPolling()",
      SignalShutdown: "SIGTERM/SIGINT invokes makeBotShutdown -> deps.stop()",
      ShutdownStopSucceeds: "deps.stop() resolves -> captureDrain -> cleanup -> exit(0)",
      ShutdownStopFails: "deps.stop() throws -> catch -> finally exit(0)",
    },
  },
  {
    name: "dispatch-coalescing",
    dir: "dispatch-coalescing",
    module: "TelegramDispatchCoalescing",
    flags: [
      {
        name: "FlushRunsInBufferScope",
        says: "telegram.ts flushBufferedChat runs runTurn/dispatch inside ledger.runInScope(buf.scope, ...)",
        read: (s) => {
          const body = s.code(s.block(TELEGRAM, "function flushBufferedChat("));
          return /\bledger\.runInScope\s*\(\s*buf\.scope\b|\bscope:\s*buf\.scope\b/.test(body);
        },
      },
      {
        name: "OffsetsRunBeforeSlashFlush",
        says: "telegram.ts registers dispatchNewUpdates(offsets, ...) before the slash-command flushBufferedChat middleware",
        read: (s) => {
          const body = s.code(s.block(TELEGRAM, "export function createTelegramBot("));
          const offsetsIdx = body.indexOf("dispatchNewUpdates(offsets");
          const flushIdx = body.indexOf("flushBufferedChat(ctx.chat.id)");
          return offsetsIdx !== -1 && flushIdx !== -1 && offsetsIdx < flushIdx;
        },
      },
      {
        name: "StartAndSyncDispatchAsync",
        says: 'telegram.ts bot.command("start") and bot.command("sync") offload slow work via dispatch() instead of blocking grammY handleUpdates',
        read: startAndSyncDispatchAsync,
      },
      {
        name: "WcCallbackCatchesAndNotifies",
        says: "telegram.ts wc: callback dispatch catches errors and notifies the athlete instead of failing silently",
        read: (s) => {
          const handler = s.code(s.call(TELEGRAM, 'bot.on("callback_query:data",', 2));
          const dispatched = dispatchBodyOf(handler);
          return /\bcatch\b[\s\S]*?\b(?:ctx\.reply|sendLongMessage)\s*\(/.test(dispatched);
        },
      },
      {
        name: "CgCallbackCatchesAndNotifies",
        says: "telegram.ts cg: callback dispatch catches errors and notifies the athlete instead of failing silently",
        read: (s) => {
          const handler = s.code(s.call(TELEGRAM, 'bot.on("callback_query:data",', 3));
          const dispatched = dispatchBodyOf(handler);
          return /\bcatch\b[\s\S]*?\b(?:ctx\.reply|sendLongMessage)\s*\(/.test(dispatched);
        },
      },
      {
        name: "WcCallbackGuardsDoubleTap",
        says: "telegram.ts wc: callback removes the inline keyboard or guards in-flight tokens before slow approvals.resolve inside dispatch()",
        read: (s) => {
          const handler = s.code(s.call(TELEGRAM, 'bot.on("callback_query:data",', 2));
          const dispatchIdx = handler.indexOf("dispatch(");
          const removeIdx = handler.indexOf("removeKeyboard(");
          const removesBeforeDispatch =
            removeIdx !== -1 && dispatchIdx !== -1 && removeIdx < dispatchIdx;
          const preDispatch = dispatchIdx === -1 ? "" : handler.slice(0, dispatchIdx);
          const hasInFlightGuard = /\b(?:inFlight|pending|active)\w*\.(?:has|add)\s*\(/.test(
            preDispatch,
          );
          return removesBeforeDispatch || hasInFlightGuard;
        },
      },
      {
        name: "OffsetsBlockReplayInEpoch",
        says: "telegram-update-offsets.ts shouldDispatch() rejects update_id <= lastUpdateId within UPDATE_ID_EPOCH_INACTIVITY_MS and dispatchNewUpdates() gates on it",
        read: (s) => {
          const should = s.code(s.block(UPDATE_OFFSETS, "shouldDispatch("));
          const mw = s.code(s.block(COMMAND_USAGE, "export function dispatchNewUpdates("));
          const hasHighWaterCheck =
            /updateId\s*<=\s*state\.lastUpdateId/.test(should) &&
            /UPDATE_ID_EPOCH_INACTIVITY_MS/.test(should) &&
            /return\s+false/.test(should) &&
            /this\.record\(state,\s*updateId/.test(should) &&
            /this\.save\(state\)/.test(should);
          const mwGates = /!\s*offsets\.shouldDispatch\(updateId\)\s*\)\s*return/.test(mw);
          return hasHighWaterCheck && mwGates;
        },
      },
    ],
    rules: [
      {
        name: "FlushedBufferStaysInOriginalGeneration",
        says: "flushBufferedChat runs dispatch inside ledger.runInScope(buf.scope, ...), so captureDrain() waits for buffered turns from a sealed generation instead of leaking them into the next generation and resolving early.",
        harm: "When generation 1 seals and generation 2 starts before a gen-1 chatBuffer flushes, flushBufferedChat tracks the turn on generation 2 (#current) instead of buf.scope (gen 1), so captureDrain().wait() resolves while the gen-1 turn is still running.",
        breaksWhen: [
          {
            when: (f) => !f.FlushRunsInBufferScope,
            fixedWith: { FlushRunsInBufferScope: true },
            finding: "TG-3",
            because:
              "telegram.ts flushBufferedChat() calls runTurn() without ledger.runInScope(buf.scope, ...), so flushed turns bind to ledger.#current instead of buf.scope",
          },
        ],
        breakWith: [{ FlushRunsInBufferScope: false }],
        witness: "WitnessGen1DrainResolved",
      },
      {
        name: "DuplicateSlashNeverFlushesActiveBuffer",
        says: "dispatchNewUpdates(offsets) runs before slash-command flushBufferedChat, so a deduplicated/replayed slash update never flushes an active coalescing buffer.",
        harm: "A replayed slash update with update_id <= lastUpdateId flushes the athlete's in-progress multi-message chatBuffer before dispatchNewUpdates drops the duplicate, splitting the athlete's message into two turns.",
        breaksWhen: [
          {
            when: (f) => !f.OffsetsRunBeforeSlashFlush,
            fixedWith: { OffsetsRunBeforeSlashFlush: true },
            finding: "TG-6",
            because:
              "telegram.ts registers the slash-command flushBufferedChat middleware before bot.use(dispatchNewUpdates(offsets, host.usage))",
          },
        ],
        breakWith: [{ OffsetsRunBeforeSlashFlush: false }],
        witness: "WitnessDuplicateSlashWithBuffer",
      },
      {
        name: "InlineCommandsNeverStallUpdateLoop",
        says: "/start and /sync offload slow resetSession and operations.sync work via dispatch() instead of blocking grammY's sequential handleUpdates loop.",
        harm: "While /start flushes memory or /sync talks to intervals.icu, grammY's sequential update loop stalls all subsequent messages and callbacks.",
        breaksWhen: [
          {
            when: (f) => !f.StartAndSyncDispatchAsync,
            fixedWith: { StartAndSyncDispatchAsync: true },
            finding: "TG-5b",
            because:
              'telegram.ts bot.command("start") and bot.command("sync") await slow work inline inside the grammY command handler',
          },
        ],
        breakWith: [{ StartAndSyncDispatchAsync: false }],
        witness: "WitnessInlineOrAsyncCommand",
      },
      {
        name: "CallbackFailureNotifiesAthlete",
        says: "wc: and cg: callbacks inside dispatch() notify the athlete on error instead of failing silently, and wc: guards against double-taps before slow execution.",
        harm: "Exceptions in approvals.resolve or confirmations.confirm/cancel are swallowed by dispatch()'s log-only catch so the athlete gets no reply, and wc: leaves its inline keyboard clickable during slow execution so double-taps fire duplicate dispatches.",
        breaksWhen: [
          {
            when: (f) => !f.WcCallbackCatchesAndNotifies,
            fixedWith: { WcCallbackCatchesAndNotifies: true },
            finding: "TG-7",
            because:
              "telegram.ts wc: callback dispatch has no catch block that notifies the athlete on failure",
          },
          {
            when: (f) => !f.CgCallbackCatchesAndNotifies,
            fixedWith: { CgCallbackCatchesAndNotifies: true },
            finding: "TG-7",
            because:
              "telegram.ts cg: callback dispatch has no catch block that notifies the athlete on failure",
          },
          {
            when: (f) => !f.WcCallbackGuardsDoubleTap,
            fixedWith: { WcCallbackGuardsDoubleTap: true },
            finding: "TG-7",
            because:
              "telegram.ts wc: callback calls removeKeyboard() only after slow approvals.resolve() with no pre-dispatch double-tap guard",
          },
        ],
        breakWith: [
          {
            WcCallbackCatchesAndNotifies: false,
            CgCallbackCatchesAndNotifies: true,
            WcCallbackGuardsDoubleTap: true,
          },
          {
            WcCallbackCatchesAndNotifies: true,
            CgCallbackCatchesAndNotifies: false,
            WcCallbackGuardsDoubleTap: true,
          },
          {
            WcCallbackCatchesAndNotifies: true,
            CgCallbackCatchesAndNotifies: true,
            WcCallbackGuardsDoubleTap: false,
          },
        ],
        witness: "WitnessCallbackFailed",
      },
      {
        name: "RecordedOffsetPreventsReplay",
        says: "An update whose update_id <= lastUpdateId (within the 7-day epoch window) is never dispatched twice.",
        harm: "Restarting mid-turn or receiving a re-delivered Telegram update would re-run the same message or /update command twice.",
        breaksWhen: [
          {
            when: (f) => !f.OffsetsBlockReplayInEpoch,
            fixedWith: { OffsetsBlockReplayInEpoch: true },
            because:
              "telegram-update-offsets.ts shouldDispatch() or dispatchNewUpdates() no longer rejects update_id <= lastUpdateId within UPDATE_ID_EPOCH_INACTIVITY_MS",
          },
        ],
        breakWith: [{ OffsetsBlockReplayInEpoch: false }],
        witness: "WitnessDuplicateUpdateChecked",
      },
    ],
    steps: {
      BufferTextMessage: "Athlete sends a text message; bufferChatMessage stores it under currentScope()",
      SealGen1: "stopPolling() seals generation 1",
      StartGen2: "Polling restarts into generation 2 (ledger.#current = gen 2)",
      CaptureDrainAndFlush: "captureDrain() captures sealed gen 1 and calls flushSnapshotBuffers -> flushBufferedChat",
      TimerFlushBuffer: "1.5 s CHAT_COALESCE_MS timer fires flushBufferedChat",
      DrainWaitResolves: "captureDrain().wait() sees gen 1 empty and resolves",
      Gen1TurnFinishes: "Turn tracked in gen 1 completes",
      Gen2TurnFinishes: "Turn tracked in gen 2 completes",
      ReceiveFreshSlash: "Fresh slash command arrives and flushes active coalescing buffer",
      ReceiveDuplicateSlash: "Duplicate/replayed slash update arrives (update_id <= lastUpdateId)",
      ReceiveDuplicateUpdate: "Duplicate/replayed update arrives within the 7-day epoch window",
      StartInlineCommand: "Athlete sends /start or /sync",
      SubsequentUpdateStalled: "A subsequent update stalls behind inline /start or /sync",
      FinishInlineCommand: "Inline /start or /sync completes",
      TapWcCallback: "Athlete taps a wc: workout approval button",
      DoubleTapWcCallback: "Athlete double-taps the still-live wc: button during approvals.resolve",
      WcCallbackSucceeds: "wc: approvals.resolve finishes and removes keyboard",
      WcCallbackFails: "wc: approvals.resolve throws inside dispatch()",
      TapCgCallback: "Athlete taps a cg: confirmation button",
      CgCallbackSucceeds: "cg: confirmation finishes and replies",
      CgCallbackFails: "cg: confirmations.confirm/cancel throws inside dispatch()",
    },
  },
];

export const COVERED: readonly Covered[] = [
  {
    file: TELEGRAM,
    kind: "block",
    needle: "function createSecuredBot(",
    models: "polling-lifecycle",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "const dispatch =",
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "const flushSnapshotBuffers =",
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "const waitForSnapshot =",
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "const captureDrain =",
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "statement",
    needle: "const stopPolling =",
    models: "polling-lifecycle",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "function runTurn(",
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "function flushBufferedChat(",
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "function bufferChatMessage(",
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: "bot.use(async (ctx, next) =>",
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: "bot.use(dispatchNewUpdates(",
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: 'bot.command("start",',
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: 'bot.command("sync",',
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: 'bot.command("update",',
    models: "polling-lifecycle",
  },
  {
    file: TELEGRAM,
    kind: "statement",
    needle: "void stopPolling()",
    models: "polling-lifecycle",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: 'bot.on("callback_query:data",',
    nth: 1,
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: 'bot.on("callback_query:data",',
    nth: 2,
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "call",
    needle: 'bot.on("callback_query:data",',
    nth: 3,
    models: "dispatch-coalescing",
  },
  {
    file: TELEGRAM,
    kind: "statement",
    needle: "sendMessage:",
    models: "polling-lifecycle",
  },
  {
    file: WORK_LEDGER,
    kind: "block",
    needle: "trackUpdate<T>(",
    models: "polling-lifecycle",
  },
  {
    file: WORK_LEDGER,
    kind: "block",
    needle: "trackDirectSend<T>(",
    models: "polling-lifecycle",
  },
  {
    file: WORK_LEDGER,
    kind: "block",
    needle: "startGeneration<T>(",
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: WORK_LEDGER,
    kind: "block",
    needle: "stopCurrentGeneration<T>(",
    models: "polling-lifecycle",
  },
  {
    file: WORK_LEDGER,
    kind: "block",
    needle: "captureSealedGenerations(",
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: WORK_LEDGER,
    kind: "block",
    needle: "private capture(",
    models: "polling-lifecycle",
  },
  {
    file: UPDATE_OFFSETS,
    kind: "block",
    needle: "shouldDispatch(",
    models: "dispatch-coalescing",
  },
  {
    file: UPDATE_OFFSETS,
    kind: "block",
    needle: "recordSelfUpdate(",
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: COMMAND_USAGE,
    kind: "block",
    needle: "export function dispatchNewUpdates(",
    models: "polling-lifecycle, dispatch-coalescing",
  },
  {
    file: NPM_HOST,
    kind: "block",
    needle: "export function createNpmTelegramHost(",
    models: "polling-lifecycle",
  },
  {
    file: UPDATER,
    kind: "block",
    needle: "export function selfUpdate(",
    models: "polling-lifecycle",
  },
  {
    file: RUN_BINARY,
    kind: "block",
    needle: "export function makeBotShutdown(",
    models: "polling-lifecycle",
  },
  {
    file: RUN_BINARY,
    kind: "block",
    needle: "if (config.telegram.botToken) {",
    models: "polling-lifecycle",
  },
];
