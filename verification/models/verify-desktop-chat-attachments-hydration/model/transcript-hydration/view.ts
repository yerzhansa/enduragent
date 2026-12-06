// View for /statechart: Desktop Chat timeline hydration, generation superseding, and the quiet poll.
type Vars = Record<string, unknown>;

export const title =
  "Desktop Chat timeline hydration, restart-required recovery, superseded reads, and the loadNewer poll";

export const state = (v: Vars) => {
  if (v.syncLoadEarlierDropped === true) return "Synchronous loadEarlier() dropped (task still held)";
  if (v.earlierLostToPoll === true) return "loadEarlier() lost to a quiet loadNewer() poll";
  if (v.concurrentHydrationRequests === true) return "Concurrent readPage() calls overlapped";
  if (v.publishedSupersededRead === true) return "Superseded read published over the new window";
  if (v.restartLoopOrStaleTurns === true) return "restart-required looped or kept stale turns";
  if (v.publishedAfterDispose === true) return "Disposed hydrator published snapshot";
  if (v.disposed === true) return "Hydrator disposed";
  if (v.status === "failed") return "Hydration failed (Retry available)";
  if (v.status === "loading") {
    if (v.restartRecoveryInFlight === true) return "Loading newest page after restart-required";
    return v.supersededInFlight === true
      ? "Loading new window (older read still in flight)"
      : "Loading timeline page";
  }
  if (v.status === "ready") {
    if (v.quietTask === true) {
      if (v.earlierAbsorbed === true) return "Ready, poll holds task (loadEarlier() returned the poll)";
      if (v.earlierWaiting === true) return "Ready, poll holds task (loadEarlier() waiting)";
      return "Ready, quiet loadNewer() poll in flight";
    }
    if (v.taskStillHeldDuringReadyHook === true) return "Ready (inside onChange before finally clears task)";
    return v.hasEarlier === true ? "Ready (older pages available)" : "Ready (all history loaded)";
  }
  return "Idle (not yet started)";
};

export const group = (v: Vars) => {
  if (v.disposed === true) return "disposed";
  if (v.status === "failed") return "failed";
  if (v.status === "loading") return "loading";
  if (v.status === "ready") return v.quietTask === true ? "polling" : "ready";
  return "idle";
};

export const colors = {
  idle: "teal",
  loading: "blue",
  ready: "purple",
  polling: "pink",
  failed: "orange",
  disposed: "tan",
};

const STEP: Record<string, string> = {
  StartInitialLoad: "hydrator.start() reads the latest page",
  ConcurrentLoadAttempt: "concurrent loadEarlier()/retry() called while loading",
  ReadPageResolvesWithMore: "page resolves and applyPage() publishes ready",
  FinallyClearsTask: "pending.finally() microtask clears task handle",
  LoadEarlierFromReady: "scroll/UI invokes loadEarlier() on ready",
  ReadPageRestartRequired: "readPage returns restart-required (publishes change: clear)",
  RestartRecoveryResolvesPage: "latest-anchor recovery read returns a page",
  RestartRecoverySecondRestart: "latest-anchor recovery read returns restart-required again",
  DisposeHydrator: "hydrator.dispose() runs while loading",
  ReloadSupersedesRead: "reload()/loadWindow() bumps generation and starts a new read",
  SupersededReadResolves: "older-generation read settles",
  StartBackgroundPoll: "loadNewer() (Coach page, timer, card answer or training sync) takes task quietly",
  LoadEarlierDuringPoll: "athlete loadEarlier() while the poll holds task",
  PollSettlesQuietly: "poll finds nothing new and publishes nothing",
  PollPublishesNewEntries: "poll finds new entries and publishes append",
};

export const step = (action: string) => STEP[action] ?? action;
