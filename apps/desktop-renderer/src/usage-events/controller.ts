import {
  USAGE_SURFACE_START,
  type UsageActions,
  type UsageSurfaceState,
} from "../state/usage-slice";
import type {
  RendererUsageEvent,
  UsageEventRecorder,
  UsageEventsBridge,
  UsageEventsChange,
  UsageEventsView,
} from "./types";

export const USAGE_UNDO_MS = 8_000;

export interface UsageEventsController extends UsageEventRecorder {
  readonly actions: UsageActions;
  start(): Promise<void>;
  setupFinished(): void;
  dispose(): void;
}

export function createUsageEventsController(deps: {
  readonly bridge: UsageEventsBridge;
  readonly publish: (state: UsageSurfaceState) => void;
  readonly later: (run: () => void, ms: number) => () => void;
}): UsageEventsController {
  let state = USAGE_SURFACE_START;
  let cancelUndo: (() => void) | undefined;
  let disposed = false;
  let pending: Promise<void> = Promise.resolve();

  const publish = (next: Partial<UsageSurfaceState>): void => {
    if (disposed) return;
    state = { ...state, ...next };
    deps.publish(state);
  };

  const stopUndo = (): void => {
    cancelUndo?.();
    cancelUndo = undefined;
  };

  const startUndo = (): Partial<UsageSurfaceState> => {
    stopUndo();
    cancelUndo = deps.later(() => {
      cancelUndo = undefined;
      publish({ undoVisible: false });
    }, USAGE_UNDO_MS);
    return { undoVisible: true };
  };

  const change = (
    request: UsageEventsChange,
    after?: (view: UsageEventsView) => Partial<UsageSurfaceState>,
  ): void => {
    pending = pending.then(async () => {
      if (disposed) return;
      publish({ busy: true });
      const [outcome] = await Promise.allSettled([deps.bridge.changeUsageEvents(request)]);
      if (outcome?.status !== "fulfilled") {
        const [reread] = await Promise.allSettled([deps.bridge.readUsageEvents()]);
        publish(
          reread?.status === "fulfilled" ? { view: reread.value, busy: false } : { busy: false },
        );
        return;
      }
      const view = outcome.value;
      if (view.sharing) stopUndo();
      publish({
        view,
        busy: false,
        ...(view.sharing ? { undoVisible: false } : {}),
        ...after?.(view),
      });
    });
  };

  const actions: UsageActions = {
    acknowledge: () => change({ kind: "acknowledge" }),
    turnOffFromNotice: () =>
      change({ kind: "sharing", sharing: false, acknowledge: true }, (view) =>
        view.sharing ? {} : startUndo(),
      ),
    undoTurnOff: () => {
      stopUndo();
      publish({ undoVisible: false });
      change({ kind: "sharing", sharing: true, acknowledge: true });
    },
    setSetupSharing: (sharing) => change({ kind: "sharing", sharing, acknowledge: false }),
    setSharing: (sharing) => change({ kind: "sharing", sharing, acknowledge: true }),
    noticeShown: () => change({ kind: "notice-shown" }),
  };

  return {
    actions,
    async start() {
      const [outcome] = await Promise.allSettled([deps.bridge.readUsageEvents()]);
      if (outcome?.status === "fulfilled") publish({ view: outcome.value });
    },
    record(event: RendererUsageEvent) {
      if (disposed) return;
      void Promise.allSettled([deps.bridge.recordUsageEvent(event)]);
    },
    setupFinished() {
      const view = state.view;
      if (view === null || !view.canSend || view.noticeAcknowledged) return;
      publish({ view: { ...view, noticePending: false, noticeAcknowledged: true } });
      actions.acknowledge();
    },
    dispose() {
      disposed = true;
      stopUndo();
    },
  };
}
