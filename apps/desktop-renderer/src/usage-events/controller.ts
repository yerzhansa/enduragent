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

export interface UsageEventsController extends UsageEventRecorder {
  readonly actions: UsageActions;
  start(): Promise<void>;
  dispose(): void;
}

export function createUsageEventsController(deps: {
  readonly bridge: UsageEventsBridge;
  readonly publish: (state: UsageSurfaceState) => void;
}): UsageEventsController {
  let state = USAGE_SURFACE_START;
  let disposed = false;
  let pending: Promise<void> = Promise.resolve();

  const publish = (next: Partial<UsageSurfaceState>): void => {
    if (disposed) return;
    state = { ...state, ...next };
    deps.publish(state);
  };

  const settle = (view: UsageEventsView | undefined): void => {
    publish({
      ...(view === undefined ? {} : { view }),
      busy: false,
    });
  };

  const change = (request: UsageEventsChange): void => {
    pending = pending.then(async () => {
      if (disposed) return;
      publish({ busy: true });
      const [outcome] = await Promise.allSettled([deps.bridge.changeUsageEvents(request)]);
      if (outcome?.status === "fulfilled") {
        settle(outcome.value);
        return;
      }
      const [reread] = await Promise.allSettled([deps.bridge.readUsageEvents()]);
      settle(reread?.status === "fulfilled" ? reread.value : undefined);
    });
  };

  const actions: UsageActions = {
    setSharing: (sharing) => change({ kind: "sharing", sharing }),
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
    dispose() {
      disposed = true;
    },
  };
}
