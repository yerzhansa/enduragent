import {
  CoachClientCallAbortedError,
  CoachClientCallNotAdmittedError,
  CoachClientCallTimeoutError,
  CoachClientDisconnectedError,
  CoachClientHandshakeError,
  CoachClientProtocolError,
  CoachClientTransportUnavailableError,
  CoachRpcRemoteError,
  type CoachClientTerminalEnvelope,
} from "@enduragent/coach-client";
import type {
  ActivityRestriction,
  CoachOperationProgressNotificationEnvelope,
  SyncRpcResult,
} from "@enduragent/coach-contract";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "./coach-client";
import { syncRunFinished, type SyncTrigger } from "./training-context/sync-runs";

interface TrainingSyncRestrictionWindow {
  readonly total: number;
  readonly visible: number;
  readonly restrictions: readonly ActivityRestriction[];
  readonly other: number;
}

export interface TrainingSyncDroppedActivities {
  readonly overall: TrainingSyncRestrictionWindow;
  readonly recent7Days: TrainingSyncRestrictionWindow;
}

export type TrainingSyncState =
  | { readonly status: "idle" }
  | { readonly status: "queued"; readonly operation: number }
  | { readonly status: "running"; readonly operation: number }
  | {
      readonly status: "succeeded";
      readonly operation: number;
      readonly kind: "published" | "no-change";
      readonly droppedActivities: TrainingSyncDroppedActivities;
    }
  | {
      readonly status: "failed";
      readonly operation: number;
      readonly kind: "partial" | "operation" | "indeterminate" | "not-in-use" | "protocol";
      readonly retryable: boolean;
    };

export type TrainingSyncStateListener = (state: TrainingSyncState) => void;

export interface TrainingSyncCoordinator {
  getState(): TrainingSyncState;
  lastFailedAtMs(): number | null;
  subscribe(listener: TrainingSyncStateListener): () => void;
  request(options?: { readonly quiet?: boolean; readonly trigger?: SyncTrigger }): Promise<void>;
  dispose(): void;
}

type QuietRun =
  | { readonly status: "none" }
  | { readonly status: "started"; readonly operation: number; readonly before: TrainingSyncState }
  | { readonly status: "interrupted" };

const REASK_WAITS_MS = [0, 5_000, 30_000, 120_000];
const REASK_EVERY_MS = 300_000;

const ADMISSION_CLOSED_CODE = -32_005;

const SETS_FAILED_AT: Readonly<
  Record<Extract<TrainingSyncState, { readonly status: "failed" }>["kind"], boolean>
> = {
  operation: true,
  partial: true,
  "not-in-use": true,
  indeterminate: false,
  protocol: false,
};

function isIndeterminateFailure(error: unknown): boolean {
  return (
    error instanceof CoachClientDisconnectedError ||
    error instanceof CoachClientCallTimeoutError ||
    error instanceof CoachClientCallAbortedError ||
    error instanceof CoachClientHandshakeError ||
    error instanceof CoachClientTransportUnavailableError
  );
}

function isSameRestrictionWindow(
  left: TrainingSyncRestrictionWindow,
  right: TrainingSyncRestrictionWindow,
): boolean {
  return (
    left.total === right.total &&
    left.visible === right.visible &&
    left.other === right.other &&
    left.restrictions.length === right.restrictions.length &&
    left.restrictions.every((entry, index) => {
      const other = right.restrictions[index];
      return (
        other !== undefined &&
        entry.reason === other.reason &&
        entry.source === other.source &&
        entry.count === other.count
      );
    })
  );
}

function isSameTrainingSyncState(left: TrainingSyncState, right: TrainingSyncState): boolean {
  switch (left.status) {
    case "idle":
      return right.status === "idle";
    case "queued":
    case "running":
      return right.status === left.status && right.operation === left.operation;
    case "succeeded":
      return (
        right.status === "succeeded" &&
        right.operation === left.operation &&
        right.kind === left.kind &&
        isSameRestrictionWindow(right.droppedActivities.overall, left.droppedActivities.overall) &&
        isSameRestrictionWindow(
          right.droppedActivities.recent7Days,
          left.droppedActivities.recent7Days,
        )
      );
    case "failed":
      return (
        right.status === "failed" &&
        right.operation === left.operation &&
        right.kind === left.kind &&
        right.retryable === left.retryable
      );
  }
}

export function createTrainingSyncCoordinator(input: {
  readonly clients: DesktopCoachClientProvider;
  readonly refreshTrainingContext: () => Promise<void>;
  readonly intervalsSignInSaved?: () => boolean;
}): TrainingSyncCoordinator {
  let state: TrainingSyncState = { status: "idle" };
  let failedAtMs: number | null = null;
  let operation = 0;
  let epoch = 0;
  let inFlight: Promise<void> | undefined;
  let disposed = false;
  let needsReconnect = false;
  let failedClient: DesktopCoachClient | undefined;
  let reasks = 0;
  let pendingReask: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<TrainingSyncStateListener>();
  let quietRun: QuietRun = { status: "none" };
  let trigger: SyncTrigger = "auto";
  let reportedOperation = 0;

  const report = (settled: TrainingSyncState): void => {
    if (settled.status !== "succeeded" && settled.status !== "failed") return;
    if (settled.operation === reportedOperation) return;
    if (settled.status === "failed" && settled.kind === "indeterminate") return;
    reportedOperation = settled.operation;
    syncRunFinished({ trigger, synced: settled.status === "succeeded" });
  };

  const current = (selectedEpoch: number): boolean => !disposed && selectedEpoch === epoch;
  const publish = (requested: TrainingSyncState): void => {
    if (disposed) return;
    report(requested);
    const run = quietRun;
    const hidden =
      requested.status === "failed" &&
      requested.kind !== "protocol" &&
      run.status === "started" &&
      run.operation === requested.operation;
    if (hidden && requested.kind === "indeterminate") quietRun = { status: "interrupted" };
    const next = hidden ? run.before : requested;
    if (isSameTrainingSyncState(state, next)) return;
    state = next;
    if (next.status === "succeeded") failedAtMs = null;
    if (next === requested && next.status === "failed" && SETS_FAILED_AT[next.kind]) {
      failedAtMs = Date.now();
    }
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {
        console.error("desktop-training-sync-listener-failed");
      }
    }
  };
  const publishProtocol = (selectedEpoch: number, selectedOperation: number): void => {
    if (!current(selectedEpoch)) return;
    publish({
      status: "failed",
      operation: selectedOperation,
      kind: "protocol",
      retryable: false,
    });
  };

  const clientAfterFailure = (
    previous: DesktopCoachClient | undefined,
  ): Promise<DesktopCoachClient> =>
    previous === undefined ? input.clients.getClient() : input.clients.reconnect(previous);

  const begin = (reasking: boolean, quiet = false): Promise<void> => {
    const selectedEpoch = ++epoch;
    const selectedOperation = ++operation;
    quietRun = quiet
      ? { status: "started", operation: selectedOperation, before: state }
      : { status: "none" };
    publish({ status: "queued", operation: selectedOperation });

    let selectedClient: DesktopCoachClient | undefined;
    let admitted = false;
    let progress = 0;
    let requestId: string | number | undefined;
    let terminal: CoachClientTerminalEnvelope | undefined;
    let terminalValid = false;
    let callSettled = false;
    let protocolFault = false;

    const failProtocol = (): void => {
      if (!current(selectedEpoch)) return;
      protocolFault = true;
      if (callSettled || terminal !== undefined) {
        publishProtocol(selectedEpoch, selectedOperation);
      }
    };

    const onNotificationEnvelope = (envelope: CoachOperationProgressNotificationEnvelope): void => {
      if (!current(selectedEpoch)) return;
      if (callSettled || terminal !== undefined) {
        failProtocol();
        return;
      }
      if (
        envelope.jsonrpc !== "2.0" ||
        envelope.method !== "coach.operationProgress" ||
        envelope.params.requestMethod !== "sync"
      ) {
        failProtocol();
        return;
      }
      const event = envelope.params.event;
      if (progress === 0) {
        if (event.phase !== "started" || event.completed !== 0 || event.total !== 1) {
          failProtocol();
          return;
        }
        requestId = envelope.params.requestId;
        progress = 1;
        publish({ status: "running", operation: selectedOperation });
        return;
      }
      if (
        progress !== 1 ||
        envelope.params.requestId !== requestId ||
        event.phase !== "completed" ||
        event.completed !== 1 ||
        event.total !== 1
      ) {
        failProtocol();
        return;
      }
      progress = 2;
    };

    const onTerminalEnvelope = (envelope: CoachClientTerminalEnvelope): void => {
      if (!current(selectedEpoch)) return;
      if (callSettled || terminal !== undefined) {
        failProtocol();
        return;
      }
      terminal = envelope;
      const successTerminal = "result" in envelope && !("error" in envelope);
      const errorTerminal = "error" in envelope && !("result" in envelope);
      terminalValid =
        !protocolFault &&
        envelope.jsonrpc === "2.0" &&
        (("error" in envelope && progress === 0 && envelope.error.code === ADMISSION_CLOSED_CODE) ||
          (envelope.id === requestId &&
            ((successTerminal && progress === 2) || (errorTerminal && progress === 1))));
      if (!terminalValid) failProtocol();
    };

    const task = (async () => {
      let result: SyncRpcResult | undefined;
      let failure: unknown;
      try {
        selectedClient = needsReconnect
          ? await clientAfterFailure(failedClient)
          : await input.clients.getClient();
        if (!current(selectedEpoch)) return;
        needsReconnect = false;
        failedClient = undefined;
        const call = selectedClient.call(
          "sync",
          {},
          {
            onNotificationEnvelope,
            onTerminalEnvelope,
          },
        );
        admitted = true;
        result = await call;
      } catch (error) {
        failure = error;
      }
      if (!current(selectedEpoch)) return;
      callSettled = true;

      if (protocolFault || failure instanceof CoachClientProtocolError) {
        publishProtocol(selectedEpoch, selectedOperation);
        return;
      }
      if (failure instanceof CoachClientCallNotAdmittedError) {
        needsReconnect = false;
        failedClient = undefined;
        publish({
          status: "failed",
          operation: selectedOperation,
          kind: "operation",
          retryable: true,
        });
        return;
      }
      if (terminal === undefined) {
        if (failure !== undefined && !admitted) {
          const connectionLost = isIndeterminateFailure(failure);
          if (connectionLost) {
            needsReconnect = true;
            failedClient = selectedClient;
          }
          publish({
            status: "failed",
            operation: selectedOperation,
            kind: reasking && connectionLost ? "indeterminate" : "operation",
            retryable: true,
          });
          return;
        }
        if (failure !== undefined && isIndeterminateFailure(failure)) {
          needsReconnect = true;
          failedClient = selectedClient;
          publish({
            status: "failed",
            operation: selectedOperation,
            kind: "indeterminate",
            retryable: true,
          });
          return;
        }
        publishProtocol(selectedEpoch, selectedOperation);
        return;
      }
      if (!terminalValid) {
        publishProtocol(selectedEpoch, selectedOperation);
        return;
      }

      const successTerminal = "result" in terminal;
      if (
        (successTerminal && failure !== undefined) ||
        (!successTerminal && !(failure instanceof CoachRpcRemoteError))
      ) {
        publishProtocol(selectedEpoch, selectedOperation);
        return;
      }
      if (progress === 0) {
        publish({
          status: "failed",
          operation: selectedOperation,
          kind: reasking ? "indeterminate" : "operation",
          retryable: true,
        });
        return;
      }

      try {
        await input.refreshTrainingContext();
      } catch {
        console.error("desktop-training-sync-refresh-failed");
      }
      if (!current(selectedEpoch)) return;
      if (protocolFault) {
        publishProtocol(selectedEpoch, selectedOperation);
        return;
      }
      if (!successTerminal) {
        publish({
          status: "failed",
          operation: selectedOperation,
          kind: "operation",
          retryable: true,
        });
        return;
      }
      const signInSaved = input.intervalsSignInSaved?.() === true;
      if (
        result?.backfill === "pending-verification" ||
        (result?.backfill === "skipped-no-credential" && !signInSaved)
      ) {
        reportedOperation = selectedOperation;
      }
      if (result === undefined) {
        publishProtocol(selectedEpoch, selectedOperation);
      } else if (result.backfill === "pending-verification") {
        publish({
          status: "failed",
          operation: selectedOperation,
          kind: "operation",
          retryable: true,
        });
      } else if (result.backfill === "skipped-no-credential" && signInSaved) {
        publish({
          status: "failed",
          operation: selectedOperation,
          kind: "not-in-use",
          retryable: true,
        });
      } else if (result.published && result.referenceSucceeded) {
        publish({
          status: "succeeded",
          operation: selectedOperation,
          kind: "published",
          droppedActivities: result.droppedActivities,
        });
      } else if (!result.published && result.referenceSucceeded) {
        publish({
          status: "succeeded",
          operation: selectedOperation,
          kind: "no-change",
          droppedActivities: result.droppedActivities,
        });
      } else if (result.published) {
        publish({
          status: "failed",
          operation: selectedOperation,
          kind: "partial",
          retryable: true,
        });
      } else {
        publish({
          status: "failed",
          operation: selectedOperation,
          kind: "operation",
          retryable: true,
        });
      }
    })();

    inFlight = task;
    const settle = (): void => {
      if (inFlight === task) inFlight = undefined;
    };
    void task.then(settle, settle);
    return task;
  };

  const interrupted = (): boolean =>
    !disposed &&
    inFlight === undefined &&
    ((state.status === "failed" && state.kind === "indeterminate") ||
      quietRun.status === "interrupted");

  const cancelReask = (): void => {
    clearTimeout(pendingReask);
    pendingReask = undefined;
  };

  const reask = (): void => {
    pendingReask = undefined;
    if (!interrupted()) return;
    reasks += 1;
    void begin(true, quietRun.status === "interrupted");
  };

  const request: TrainingSyncCoordinator["request"] = (options) => {
    if (disposed || (state.status === "failed" && state.kind === "protocol")) {
      return Promise.resolve();
    }
    if (inFlight !== undefined) {
      if (options?.quiet !== true) quietRun = { status: "none" };
      return inFlight;
    }
    cancelReask();
    reasks = 0;
    trigger = options?.trigger ?? "auto";
    return begin(false, options?.quiet === true);
  };

  const stopFollowingConnections = input.clients.onConnectionOpen(() => {
    if (pendingReask !== undefined || !interrupted()) return;
    const wait = REASK_WAITS_MS.at(reasks) ?? REASK_EVERY_MS;
    if (wait === 0) reask();
    else pendingReask = setTimeout(reask, wait);
  });

  return {
    getState: () => state,
    lastFailedAtMs: () => failedAtMs,
    subscribe(listener) {
      const unsubscribe = (): boolean => listeners.delete(listener);
      if (disposed) return unsubscribe;
      listeners.add(listener);
      try {
        listener(state);
      } catch {
        console.error("desktop-training-sync-listener-failed");
      }
      return unsubscribe;
    },
    request,
    dispose() {
      if (disposed) return;
      disposed = true;
      epoch += 1;
      inFlight = undefined;
      needsReconnect = false;
      failedClient = undefined;
      listeners.clear();
      cancelReask();
      stopFollowingConnections();
    },
  };
}
