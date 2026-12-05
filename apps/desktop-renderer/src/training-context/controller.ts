import { CoachClientDisconnectedError, CoachClientProtocolError } from "@enduragent/coach-client";
import {
  UNKNOWN_CYCLING_TRAINING_CONTEXT,
  UnitsPreferenceSchema,
  type CyclingTrainingContext,
  type Freshness,
  type UnitsPreference,
} from "@enduragent/coach-contract";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../coach-client";

export type TrainingContextStatus = "loading" | "ready" | "unavailable" | "refresh-unavailable";

export type UnitsPreferenceStatus = "loading" | "ready" | "saving" | "unavailable";

export interface UnitsPreferenceViewState {
  readonly status: UnitsPreferenceStatus;
  readonly value: UnitsPreference;
  readonly source: "cycling" | "athlete" | "default";
}

export interface TrainingContextMetadata {
  readonly lastUpdated: string;
  readonly lastSynced: string | null;
  readonly freshness: Freshness;
  readonly degraded: boolean;
}

export interface TrainingContextViewState {
  readonly status: TrainingContextStatus;
  readonly metadata: TrainingContextMetadata | null;
  readonly trainingContext: CyclingTrainingContext;
  readonly unitsPreference: UnitsPreferenceViewState;
}

export interface TrainingContextView {
  render(state: TrainingContextViewState): void;
}

type UnitsRead =
  | { readonly kind: "unread" }
  | { readonly kind: "reading"; readonly settled: Promise<UnitsRead> }
  | { readonly kind: "read" }
  | { readonly kind: "failed"; readonly reconnect: false }
  | {
      readonly kind: "failed";
      readonly reconnect: true;
      readonly failedClient: DesktopCoachClient | undefined;
    };

function unitsFailure(error: unknown, client: DesktopCoachClient | undefined): UnitsRead {
  return error instanceof CoachClientDisconnectedError || error instanceof CoachClientProtocolError
    ? { kind: "failed", reconnect: true, failedClient: client }
    : { kind: "failed", reconnect: false };
}

export interface TrainingContextController {
  start(): Promise<void>;
  refresh(): Promise<void>;
  setUnitsPreference(value: UnitsPreference): Promise<void>;
  dispose(): void;
}

export function createTrainingContextController(input: {
  readonly clients: DesktopCoachClientProvider;
  readonly view: TrainingContextView;
}): TrainingContextController {
  let disposed = false;
  let generation = 0;
  let stateRequest: Promise<void> | undefined;
  let queuedStateRequest: Promise<void> | undefined;
  let units: UnitsRead = { kind: "unread" };
  let unitsTail: Promise<unknown> = Promise.resolve();
  let hasState = false;
  let stateNeedsReconnect = false;
  let stateFailedClient: DesktopCoachClient | undefined;
  let state: TrainingContextViewState = {
    status: "loading",
    metadata: null,
    trainingContext: UNKNOWN_CYCLING_TRAINING_CONTEXT,
    unitsPreference: { status: "loading", value: "metric", source: "default" },
  };

  const render = (): void => {
    if (!disposed) input.view.render(state);
  };
  const update = (next: Partial<TrainingContextViewState>): void => {
    state = { ...state, ...next };
    render();
  };
  const updateUnits = (next: UnitsPreferenceViewState): void => {
    state = { ...state, unitsPreference: next };
    render();
  };

  const clientAfterFailure = (failedClient: DesktopCoachClient | undefined) =>
    input.clients.reconnect(failedClient);

  const fetchState = (): Promise<void> => {
    if (stateRequest !== undefined) return stateRequest;
    const selectedGeneration = ++generation;
    if (!hasState) update({ status: "loading" });
    let selectedClient: DesktopCoachClient | undefined;
    const pending = (
      stateNeedsReconnect ? clientAfterFailure(stateFailedClient) : input.clients.getClient()
    )
      .then((client) => {
        selectedClient = client;
        stateNeedsReconnect = false;
        stateFailedClient = undefined;
        return client.call("getAthleteState", {});
      })
      .then((athleteState) => {
        if (disposed || selectedGeneration !== generation) return;
        hasState = true;
        update({
          status: "ready",
          metadata: {
            lastUpdated: athleteState.lastUpdated,
            lastSynced: athleteState.lastSynced,
            freshness: athleteState.freshness,
            degraded: athleteState.degraded,
          },
          trainingContext: athleteState.trainingContext ?? UNKNOWN_CYCLING_TRAINING_CONTEXT,
        });
      })
      .catch((error: unknown) => {
        if (disposed || selectedGeneration !== generation) return;
        if (
          error instanceof CoachClientDisconnectedError ||
          error instanceof CoachClientProtocolError
        ) {
          stateNeedsReconnect = true;
          stateFailedClient = selectedClient;
        }
        update({ status: hasState ? "refresh-unavailable" : "unavailable" });
      })
      .finally(() => {
        if (stateRequest === pending) stateRequest = undefined;
      });
    stateRequest = pending;
    return pending;
  };

  const refreshState = (): Promise<void> => {
    if (stateRequest === undefined) return fetchState();
    if (queuedStateRequest !== undefined) return queuedStateRequest;
    const active = stateRequest;
    const queued = active
      .then(() => {
        if (disposed) return;
        queuedStateRequest = undefined;
        return fetchState();
      })
      .finally(() => {
        if (queuedStateRequest === queued) queuedStateRequest = undefined;
      });
    queuedStateRequest = queued;
    return queued;
  };

  const readUnits = (): Promise<UnitsRead> => {
    if (units.kind === "reading") return units.settled;
    updateUnits({ ...state.unitsPreference, status: "loading" });
    let selectedClient: DesktopCoachClient | undefined;
    const settled = (
      units.kind === "failed" && units.reconnect
        ? clientAfterFailure(units.failedClient)
        : input.clients.getClient()
    )
      .then((client) => {
        selectedClient = client;
        return client.call("getUnitsPreference", {});
      })
      .then((result) => {
        if (disposed) return units;
        units = { kind: "read" };
        updateUnits({ status: "ready", value: result.value, source: result.source });
        return units;
      })
      .catch((error: unknown) => {
        if (disposed) return units;
        units = unitsFailure(error, selectedClient);
        updateUnits({ ...state.unitsPreference, status: "unavailable" });
        return units;
      });
    units = { kind: "reading", settled };
    return settled;
  };

  const stopFollowingConnections = input.clients.onConnectionOpen(() => {
    if (disposed || stateRequest !== undefined || queuedStateRequest !== undefined) return;
    if (state.status === "refresh-unavailable") void fetchState();
  });

  render();
  return {
    async start() {
      await Promise.all([fetchState(), readUnits()]);
    },
    refresh() {
      if (units.kind === "failed") void readUnits();
      return refreshState();
    },
    setUnitsPreference(value) {
      const parsed = UnitsPreferenceSchema.parse(value);
      const task = unitsTail.then(async () => {
        if (disposed) return;
        if (units.kind !== "read") {
          const read = await readUnits();
          if (disposed || read.kind !== "read" || state.unitsPreference.value === parsed) return;
        }
        const previous = state.unitsPreference;
        updateUnits({ ...previous, status: "saving" });
        let client: DesktopCoachClient | undefined;
        try {
          client = await input.clients.getClient();
          const result = await client.call("setUnitsPreference", { value: parsed });
          if (disposed) return;
          updateUnits({ status: "ready", value: result.value, source: result.source });
        } catch (error) {
          if (disposed) return;
          units = unitsFailure(error, client);
          updateUnits({ ...previous, status: "unavailable" });
        }
      });
      unitsTail = Promise.allSettled([task]);
      return task;
    },
    dispose() {
      disposed = true;
      generation += 1;
      stopFollowingConnections();
    },
  };
}
