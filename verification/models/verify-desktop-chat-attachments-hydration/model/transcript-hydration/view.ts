// View for /statechart: Desktop Chat transcript hydration pagination and restart recovery.
type Vars = Record<string, unknown>;

export const title = "Desktop Chat timeline hydration, restart-required recovery, superseding loads, and loadEarlier handoff";

export const state = (v: Vars) => {
  if (v.syncLoadEarlierDropped === true) return "Synchronous loadEarlier() dropped (task still held)";
  if (v.concurrentHydrationRequests === true) return "Concurrent readPage() calls overlapped";
  if (v.restartLoopOrStaleTurns === true) return "restart-required looped or kept stale turns";
  if (v.publishedAfterDispose === true) return "Disposed hydrator published snapshot";
  if (v.publishedStalePage === true) return "Superseded readPage() published a stale page";
  if (v.disposed === true) return "Hydrator disposed";
  if (v.status === "failed") return "Hydration failed (Retry available)";
  if (v.status === "loading") {
    if (v.staleInFlight === true) return "Loading (a superseded readPage is still pending)";
    return v.restartRecoveryInFlight === true
      ? "Loading newest page after restart-required"
      : "Loading transcript page";
  }
  if (v.status === "ready") {
    return v.taskStillHeldDuringReadyHook === true
      ? "Ready (inside onChange before finally clears task)"
      : v.hasEarlier === true
        ? "Ready (older pages available)"
        : "Ready (all history loaded)";
  }
  return "Idle (not yet started)";
};

export const group = (v: Vars) => {
  if (v.disposed === true) return "disposed";
  if (v.status === "failed") return "failed";
  if (v.status === "loading") return "loading";
  if (v.status === "ready") return "ready";
  return "idle";
};

export const colors = {
  idle: "teal",
  loading: "blue",
  ready: "purple",
  failed: "orange",
  disposed: "tan",
};

const STEP: Record<string, string> = {
  StartInitialLoad: "hydrator.start() reads newest page",
  ConcurrentLoadAttempt: "concurrent loadEarlier()/retry() called while loading",
  ReadPageResolvesWithMore: "page resolves with earlier entries left and publishes ready",
  FinallyClearsTask: "pending.finally() microtask clears task handle",
  LoadEarlierFromReady: "scroll/UI invokes loadEarlier() on ready",
  ReadPageRestartRequired: "readPage returns restart-required (clears turns)",
  RestartRecoveryResolvesPage: "fresh recovery read returns newest page",
  RestartRecoverySecondRestart: "fresh recovery read returns restart-required again",
  DisposeHydrator: "hydrator.dispose() runs while loading",
  SupersedeLoad: "reload() or loadWindow() supersedes the readPage in flight",
  SupersededReadPageSettles: "superseded readPage settles",
};

export const step = (action: string) => STEP[action] ?? action;
