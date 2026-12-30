import type { StoreDownloadTracker } from "./store-download-tracker.js";
import type { StoreCallStyle, StoreUpdate } from "./store-update-adapter.js";
import type { DesktopUpdateNotice, DesktopUpdateState } from "./update-state-machine.js";

export type StorePhase =
  | { readonly kind: "idle" | "upToDate" | "checkFailed" | "storeOnly" }
  | { readonly kind: "checking"; readonly storeOnly: boolean }
  | { readonly kind: "available" }
  | { readonly kind: "checkingAgain"; readonly listed?: StoreUpdate }
  | { readonly kind: "beforeDownload" }
  | { readonly kind: "asking" }
  | { readonly kind: "silent"; readonly tracker: StoreDownloadTracker }
  | {
      readonly kind: "download";
      readonly tracker: StoreDownloadTracker;
      readonly fromStepOne: boolean;
    }
  | { readonly kind: "ready" }
  | { readonly kind: "beforeRestart" }
  | { readonly kind: "stepOne"; readonly update: StoreUpdate }
  | { readonly kind: "waiting"; readonly update: StoreUpdate; readonly how: StoreCallStyle }
  | { readonly kind: "installing"; readonly update: StoreUpdate; readonly how: StoreCallStyle };

export interface StoreUpdateView {
  readonly phase: StorePhase;
  readonly version: string | undefined;
  readonly notice: DesktopUpdateNotice | undefined;
}

export function projectStoreUpdate(view: StoreUpdateView): DesktopUpdateState {
  const { phase } = view;
  const version = view.version === undefined ? {} : { version: view.version };
  const notice = view.notice === undefined ? {} : { notice: view.notice };
  switch (phase.kind) {
    case "idle":
      return view.notice === "not-installed"
        ? { status: "failed", stage: "install" }
        : { status: "idle" };
    case "upToDate":
      return { status: "current" };
    case "checkFailed":
      return { status: "failed", stage: "check" };
    case "storeOnly":
      return { status: "store-managed" };
    case "checking":
      return { status: phase.storeOnly ? "store-managed" : "checking" };
    case "available":
    case "checkingAgain":
      return { status: "available", ...version, ...notice };
    case "beforeDownload":
      return { status: "asking-store", ...version };
    case "asking":
      return { status: "asking-permission", ...version };
    case "silent":
    case "download": {
      const progress = phase.tracker.progress();
      return {
        status: "downloading",
        ...version,
        ...(progress === undefined ? {} : { progress }),
        ...(phase.kind === "download" ? { afterClick: true } : {}),
      };
    }
    case "ready":
      return { status: "downloaded", ...version, ...notice };
    case "beforeRestart":
    case "stepOne":
    case "waiting":
      return { status: "asking-restart", ...version };
    case "installing":
      return {
        status: "installing",
        ...version,
        ...(phase.how === "window" ? { mayAsk: true } : {}),
      };
  }
}
