// View for /statechart: Telegram chatBuffers coalescing, drain scope, offset dedupe, and callbacks.
type Vars = Record<string, unknown>;

const STAGE: Record<string, string> = {
  "gen1-open": "Gen 1 polling open",
  "gen1-sealed": "Gen 1 sealed",
  "gen2-open": "Gen 2 polling open (gen 1 sealed)",
};

const DRAIN: Record<string, string> = {
  idle: "Idle",
  waiting: "Waiting for gen 1 drain",
  resolved: "Gen 1 drain resolved",
};

const CALLBACK: Record<string, string> = {
  none: "Idle",
  wc: "wc: workout approval running",
  cg: "cg: confirmation gate running",
};

export const title =
  "Telegram chatBuffers coalescing, drain scope, offset dedupe, inline commands, and callbacks";

export const state = (v: Vars) => ({
  Generation: STAGE[String(v.genStage)] ?? String(v.genStage),
  Buffer:
    v.bufState === "buffered" ? `Buffered text (scope = gen ${String(v.bufGen)})` : "Empty",
  "Active turns": `gen1=${v.turnGen1 ? "busy" : "idle"}, gen2=${v.turnGen2 ? "busy" : "idle"}${v.gen1TurnRunning ? " (gen-1 turn still running)" : ""}`,
  "Gen-1 drain": DRAIN[String(v.drainState)] ?? String(v.drainState),
  Offsets: `lastUpdateId = ${String(v.lastUpdateId)}`,
  "Loop / callback": `${v.updateLoopBlocked ? "Update loop BLOCKED" : "Update loop free"}; ${CALLBACK[String(v.cbInFlight)] ?? String(v.cbInFlight)}${v.wcKeyboardLive ? " (wc keyboard live)" : ""}`,
  "Last event": String(v.lastEvent),
});

const STEP: Record<string, string> = {
  BufferTextMessage: "athlete sends a text message, buffered in chatBuffers under the active generation",
  SealGen1: "stopPolling() seals generation 1",
  StartGen2: "polling restarts in generation 2 while gen-1 buffer is still pending",
  CaptureDrainAndFlush: "captureDrain() captures sealed gen 1 and flushes gen-1 chatBuffers",
  TimerFlushBuffer: "1.5 s CHAT_COALESCE_MS timer flushes the buffered message",
  DrainWaitResolves: "captureDrain().wait() sees gen 1 empty and resolves",
  Gen1TurnFinishes: "the turn tracked in gen 1 finishes",
  Gen2TurnFinishes: "the turn tracked in gen 2 finishes",
  ReceiveFreshSlash: "a fresh slash command arrives and flushes the active coalescing buffer",
  ReceiveDuplicateSlash: "a duplicate/replayed slash update arrives (update_id <= lastUpdateId)",
  ReceiveDuplicateUpdate: "a duplicate/replayed update arrives within the 7-day epoch window",
  StartInlineCommand: "athlete sends /start or /sync",
  SubsequentUpdateStalled: "a subsequent update stalls behind the inline /start or /sync handler",
  FinishInlineCommand: "the inline /start or /sync handler finishes",
  TapWcCallback: "athlete taps a wc: workout approval button",
  DoubleTapWcCallback: "athlete double-taps the still-live wc: button while resolve is running",
  WcCallbackSucceeds: "wc: approvals.resolve finishes and replies",
  WcCallbackFails: "wc: approvals.resolve throws inside dispatch()",
  TapCgCallback: "athlete taps a cg: confirmation button",
  CgCallbackSucceeds: "cg: confirmation finishes and replies",
  CgCallbackFails: "cg: confirmation throws inside dispatch()",
};

export const step = (action: string) => STEP[action] ?? action;
