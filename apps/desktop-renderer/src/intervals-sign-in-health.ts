import {
  GetRuntimeConfigRpcResultSchema,
  type RuntimeConfigSnapshot,
} from "@enduragent/coach-contract";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "./coach-client";
import type { IntervalsCredentialMutationResult } from "./onboarding/bridge";
import type { TrainingSyncCoordinator, TrainingSyncState } from "./training-sync";

export const NOT_IN_USE_RECHECK_MS = 30_000;
const SIGN_IN_RECHECK_MS = 60_000;

export interface IntervalsSignInHealthStore {
  getState(): { setIntervalsSignInRejected(rejected: boolean, checked: boolean): void };
}

export interface IntervalsSignInHealth {
  readonly clients: DesktopCoachClientProvider;
  follow(
    coordinator: Pick<TrainingSyncCoordinator, "subscribe" | "request">,
    focusTarget: Pick<Window, "addEventListener" | "removeEventListener">,
  ): () => void;
  refresh(): Promise<void>;
  signedIn(
    result: Promise<IntervalsCredentialMutationResult>,
  ): Promise<IntervalsCredentialMutationResult>;
}

export function intervalsSignInRejected(snapshot: RuntimeConfigSnapshot): boolean {
  return snapshot.intervals.credential_rejected === true;
}

function intervalsSignInChecked(snapshot: RuntimeConfigSnapshot): boolean {
  return snapshot.intervals.credential_checked === true;
}

function signInNotInUse(state: TrainingSyncState): boolean {
  return state.status === "failed" && state.kind === "not-in-use";
}

function syncInProgress(state: TrainingSyncState): boolean {
  return state.status === "queued" || state.status === "running";
}

function recheckEveryMs(state: TrainingSyncState): number | undefined {
  if (signInNotInUse(state)) return NOT_IN_USE_RECHECK_MS;
  return syncInProgress(state) ? undefined : SIGN_IN_RECHECK_MS;
}

export function createIntervalsSignInHealth(
  provider: DesktopCoachClientProvider,
  store: IntervalsSignInHealthStore,
): IntervalsSignInHealth {
  const wrappers = new WeakMap<DesktopCoachClient, DesktopCoachClient>();
  const originals = new WeakMap<DesktopCoachClient, DesktopCoachClient>();
  let revision = 0;
  let signedInOnConnection = false;

  const publish = (rejected: boolean, checked: boolean): void => {
    store.getState().setIntervalsSignInRejected(rejected, checked || signedInOnConnection);
  };

  const snapshotListeners = new Set<(snapshot: RuntimeConfigSnapshot) => void>();

  const observe = (response: Promise<unknown>): void => {
    const observed = ++revision;
    void Promise.allSettled([response]).then(([outcome]) => {
      if (outcome?.status !== "fulfilled") return;
      const snapshot = GetRuntimeConfigRpcResultSchema.safeParse(outcome.value);
      if (!snapshot.success) return;
      for (const listener of snapshotListeners) listener(snapshot.data);
      if (observed === revision) {
        publish(intervalsSignInRejected(snapshot.data), intervalsSignInChecked(snapshot.data));
      }
    });
  };

  const watch = (client: DesktopCoachClient): DesktopCoachClient => {
    const existing = wrappers.get(client);
    if (existing !== undefined) return existing;
    const wrapper: DesktopCoachClient = {
      handshake: client.handshake,
      call(method, request, options) {
        const response =
          options === undefined
            ? client.call(method, request)
            : client.call(method, request, options);
        if (method === "getRuntimeConfig") observe(response);
        return response;
      },
    };
    wrappers.set(client, wrapper);
    originals.set(wrapper, client);
    return wrapper;
  };

  const clients: DesktopCoachClientProvider = {
    getClient: () => provider.getClient().then(watch),
    reconnect: (failedClient) =>
      provider
        .reconnect(
          failedClient === undefined ? undefined : (originals.get(failedClient) ?? failedClient),
        )
        .then(watch),
    onConnectionOpen: (listener) => provider.onConnectionOpen(listener),
    close: () => provider.close(),
  };

  const refresh = async (): Promise<void> => {
    await Promise.allSettled([
      clients.getClient().then((client) => client.call("getRuntimeConfig", {})),
    ]);
  };
  provider.onConnectionOpen(() => {
    signedInOnConnection = false;
    void refresh();
  });

  return {
    clients,
    refresh,
    follow(coordinator, focusTarget) {
      let notInUse = false;
      let requestedForKey = false;
      let lastSyncFailed = false;
      let signInWasRefused = false;
      let recheck:
        | { readonly every: number; readonly timer: ReturnType<typeof setInterval> }
        | undefined;
      const stopRecheck = (): void => {
        if (recheck !== undefined) clearInterval(recheck.timer);
        recheck = undefined;
      };
      const recheckEvery = (every: number | undefined): void => {
        if (recheck?.every === every) return;
        stopRecheck();
        if (every === undefined) return;
        recheck = { every, timer: setInterval(() => void refresh(), every) };
      };
      const replacesRefusedSignIn = (snapshot: RuntimeConfigSnapshot): boolean => {
        const refused = intervalsSignInRejected(snapshot);
        if (!refused && !snapshot.intervals.credential_configured) return false;
        const replaces = signInWasRefused && !refused;
        signInWasRefused = refused;
        return replaces;
      };
      const onSnapshot = (snapshot: RuntimeConfigSnapshot): void => {
        const replaced = replacesRefusedSignIn(snapshot);
        if (!notInUse) {
          if (replaced && lastSyncFailed) void coordinator.request();
          return;
        }
        if (!snapshot.intervals.credential_configured) {
          requestedForKey = false;
          return;
        }
        if (requestedForKey) return;
        requestedForKey = true;
        void coordinator.request();
      };
      snapshotListeners.add(onSnapshot);
      const unsubscribe = coordinator.subscribe((state) => {
        notInUse = signInNotInUse(state);
        lastSyncFailed = state.status === "failed";
        if (!notInUse && !syncInProgress(state)) requestedForKey = false;
        recheckEvery(recheckEveryMs(state));
        if (state.status === "succeeded" || state.status === "failed") void refresh();
      });
      const onFocus = (): void => {
        void refresh();
      };
      focusTarget.addEventListener("focus", onFocus);
      void refresh();
      return () => {
        unsubscribe();
        stopRecheck();
        snapshotListeners.delete(onSnapshot);
        focusTarget.removeEventListener("focus", onFocus);
      };
    },
    signedIn(result) {
      return result.then((value) => {
        if (value.outcome === "applied") {
          revision += 1;
          signedInOnConnection = true;
          publish(false, true);
        }
        return value;
      });
    },
  };
}
