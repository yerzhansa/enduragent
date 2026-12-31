export interface DesktopUpdateDownloadProgress {
  readonly percent: number;
  readonly transferredBytes: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
}

export type InstallCall = "silent" | "window";

export type DesktopUpdateState =
  | { readonly status: "disabled" | "store-managed" | "idle" | "checking" | "current" }
  | {
      readonly status: "available";
      readonly version?: string;
      readonly notice?: "not-started" | "download-failed" | "not-installed";
    }
  | {
      readonly status: "asking-store" | "asking-permission" | "asking-restart";
      readonly version?: string;
    }
  | {
      readonly status: "downloading";
      readonly version?: string;
      readonly progress?: DesktopUpdateDownloadProgress;
      readonly afterClick?: true;
    }
  | { readonly status: "preparing"; readonly version: string }
  | {
      readonly status: "downloaded";
      readonly version?: string;
      readonly notice?: "not-started" | "not-installed";
      readonly store?: true;
    }
  | { readonly status: "installing"; readonly version: string }
  | {
      readonly status: "installing";
      readonly version?: string;
      readonly installCall: InstallCall;
    }
  | { readonly status: "restart-required"; readonly stage: "check" | "download" }
  | { readonly status: "failed"; readonly stage: "check" | "download" | "install" };

type DesktopUpdateAction = "check" | "download" | "restart";
type DesktopUpdateRequest = "checking" | "requesting-download" | "restarting";

export type DesktopUpdatePendingAction = "none" | "hydrating" | DesktopUpdateRequest;

export interface DesktopUpdateBridge {
  getUpdateState(): Promise<DesktopUpdateState>;
  checkForUpdates(): Promise<DesktopUpdateState>;
  downloadUpdate?(): Promise<DesktopUpdateState>;
  restartToUpdate(): Promise<DesktopUpdateState>;
  onUpdateState(listener: (state: DesktopUpdateState) => void): () => void;
}

export interface DesktopUpdateView {
  bind(handler: () => void): void;
  render(
    state: DesktopUpdateState,
    options?: { readonly pendingAction?: DesktopUpdatePendingAction },
  ): void;
  dispose(): void;
}

type RendererUpdatePhase =
  | { readonly kind: "hydrating"; readonly state: DesktopUpdateState }
  | { readonly kind: "ready"; readonly state: DesktopUpdateState }
  | {
      readonly kind: DesktopUpdateRequest;
      readonly state: DesktopUpdateState;
      readonly requestId: number;
    }
  | { readonly kind: "disposed" };

const CLICK_ACTIONS: Readonly<Record<DesktopUpdateState["status"], DesktopUpdateAction | null>> = {
  disabled: null,
  "store-managed": null,
  idle: "check",
  checking: null,
  current: "check",
  available: "download",
  "asking-store": null,
  "asking-permission": null,
  downloading: null,
  preparing: null,
  downloaded: "restart",
  "asking-restart": null,
  installing: null,
  "restart-required": null,
  failed: "check",
};

export function updateClickAction(state: DesktopUpdateState): DesktopUpdateAction | null {
  return CLICK_ACTIONS[state.status] ?? null;
}

export function storeInstallCall(state: DesktopUpdateState): InstallCall | null {
  return state.status === "installing" && "installCall" in state ? state.installCall : null;
}

function requestFor(
  action: DesktopUpdateAction,
  bridge: DesktopUpdateBridge,
): {
  readonly kind: DesktopUpdateRequest;
  readonly send: (() => Promise<DesktopUpdateState>) | undefined;
} {
  switch (action) {
    case "check":
      return { kind: "checking", send: bridge.checkForUpdates };
    case "download":
      return { kind: "requesting-download", send: bridge.downloadUpdate };
    case "restart":
      return { kind: "restarting", send: bridge.restartToUpdate };
  }
}

export function createDesktopUpdateController(input: {
  readonly bridge: DesktopUpdateBridge;
  readonly view: DesktopUpdateView;
}): { readonly start: () => Promise<void>; readonly dispose: () => void } {
  let phase: RendererUpdatePhase = { kind: "hydrating", state: { status: "idle" } };
  let revision = 0;
  let nextRequestId = 0;

  const renderCurrent = (): void => {
    if (phase.kind === "disposed") return;
    if (phase.kind === "ready") {
      input.view.render(phase.state);
      return;
    }
    input.view.render(phase.state, {
      pendingAction: phase.kind,
    });
  };

  const applyPushedState = (next: DesktopUpdateState): void => {
    if (phase.kind === "disposed") return;
    revision += 1;
    if (phase.kind === "hydrating" || phase.kind === "ready") {
      phase = { kind: "ready", state: next };
    } else {
      phase = { ...phase, state: next };
    }
    renderCurrent();
  };

  const unsubscribe = input.bridge.onUpdateState(applyPushedState);

  const activate = (): void => {
    if (phase.kind !== "ready") return;
    const action = updateClickAction(phase.state);
    if (action === null) return;
    const { kind, send } = requestFor(action, input.bridge);
    if (send === undefined) return;
    const before = revision;
    const requestId = ++nextRequestId;
    phase = { kind, state: phase.state, requestId };
    renderCurrent();
    void Promise.resolve()
      .then(() => send.call(input.bridge))
      .then(
        (next) => {
          if (!("requestId" in phase) || phase.requestId !== requestId) return;
          if (revision === before) {
            revision += 1;
            phase = { kind: "ready", state: next };
          } else {
            phase = { kind: "ready", state: phase.state };
          }
          renderCurrent();
        },
        () => {
          if (!("requestId" in phase) || phase.requestId !== requestId) return;
          if (
            phase.kind === "checking" &&
            (revision === before ||
              phase.state.status === "idle" ||
              phase.state.status === "checking" ||
              phase.state.status === "downloading" ||
              phase.state.status === "preparing")
          ) {
            const stage =
              phase.state.status === "downloading" || phase.state.status === "preparing"
                ? "download"
                : "check";
            revision += 1;
            phase = { kind: "ready", state: { status: "failed", stage } };
            renderCurrent();
            return;
          }
          phase = { kind: "ready", state: phase.state };
          renderCurrent();
        },
      );
  };
  input.view.bind(activate);

  return {
    async start() {
      if (phase.kind !== "hydrating") return;
      const before = revision;
      try {
        const initial = await input.bridge.getUpdateState();
        if (phase.kind === "hydrating" && revision === before) {
          revision += 1;
          phase = { kind: "ready", state: initial };
          renderCurrent();
        }
      } catch {
        if (phase.kind === "hydrating" && revision === before) {
          revision += 1;
          phase = { kind: "ready", state: { status: "failed", stage: "check" } };
          renderCurrent();
        }
      }
    },
    dispose() {
      if (phase.kind === "disposed") return;
      phase = { kind: "disposed" };
      unsubscribe();
      input.view.dispose();
    },
  };
}
