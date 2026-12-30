import type { Phrasebook } from "@enduragent/i18n/messages";
import type { UpdateSurfaceState } from "../state/settings-slice";
import type { DesktopUpdateState, InstallCall } from "./controller";
import { formatUpdateDownloadAnnouncement, formatUpdateDownloadDetail } from "./progress-format";

type Say = Phrasebook["say"];
type UpdateNotice = "not-started" | "download-failed" | "not-installed";

type UpdateProgressBar =
  | { readonly kind: "indeterminate" }
  | { readonly kind: "determinate"; readonly percent: number };

export interface SettingsUpdateCopy {
  readonly action: string | null;
  readonly label: string;
  readonly detail: string;
  readonly announcement: string;
  readonly numericDetail?: boolean;
  readonly progressBar?: UpdateProgressBar;
}

export interface InstallWindowCopy {
  readonly text: string;
  readonly detail?: string;
}

export interface SidebarUpdateCopy {
  readonly button: "download" | "restart";
  readonly text: string;
  readonly label: string;
  readonly announcement: string;
}

function downloadName(version: string | undefined, say: Say): string {
  return version === undefined
    ? say("settings.application.downloadAction")
    : say("sidebar.update.downloadVersion", { version });
}

function downloadingName(version: string | undefined, say: Say): string {
  return version === undefined
    ? say("settings.application.downloadingUpdate")
    : say("settings.application.downloading", { version });
}

function availableDetail(version: string | undefined, say: Say): string {
  return version === undefined
    ? say("settings.application.available")
    : say("sidebar.update.availableVersion", { version });
}

function noticeText(notice: UpdateNotice, say: Say): string {
  switch (notice) {
    case "not-started":
      return say("settings.application.notStarted");
    case "download-failed":
      return say("settings.application.downloadFailed");
    case "not-installed":
      return say("settings.application.notInstalled");
  }
}

function failedText(stage: "check" | "download" | "install", say: Say): string {
  switch (stage) {
    case "check":
      return say("settings.application.checkFailed");
    case "download":
      return say("settings.application.downloadFailed");
    case "install":
      return say("settings.application.notInstalled");
  }
}

export function installWindowCopy(installCall: InstallCall, say: Say): InstallWindowCopy {
  const text = say("settings.application.restartingUpdate");
  return installCall === "window"
    ? { text, detail: say("settings.application.installWindowDetail") }
    : { text };
}

function copyOfRow(detail: string, action: string, label: string): SettingsUpdateCopy {
  return { action, label, detail, announcement: detail };
}

export function settingsUpdateState({
  state,
  pendingAction,
}: UpdateSurfaceState): DesktopUpdateState {
  const version = "version" in state ? { version: state.version } : {};
  if (state.status === "available" && pendingAction === "requesting-download") {
    return { status: "asking-store", ...version };
  }
  const canBeMac =
    state.status === "downloaded" && state.version !== undefined && state.notice === undefined;
  if (state.status === "downloaded" && pendingAction === "restarting" && !canBeMac) {
    return { status: "asking-restart", ...version };
  }
  return state;
}

export function settingsUpdateCopy(
  state: DesktopUpdateState,
  phrasebook: Pick<Phrasebook, "say" | "format">,
): SettingsUpdateCopy {
  const { say } = phrasebook;
  switch (state.status) {
    case "disabled": {
      const text = say("settings.application.unavailable");
      return copyOfRow(text, text, text);
    }
    case "store-managed": {
      const text = say("settings.application.storeManaged", { product: "Enduragent" });
      return { action: null, label: text, detail: text, announcement: text };
    }
    case "idle": {
      const text = say("settings.application.check");
      return copyOfRow(text, text, text);
    }
    case "current": {
      const action = say("settings.application.check");
      const detail = say("settings.application.current", { product: "Enduragent" });
      return copyOfRow(detail, action, action);
    }
    case "checking": {
      const detail = say("settings.application.checking");
      return copyOfRow(detail, say("settings.application.checkingAction"), detail);
    }
    case "available": {
      const detail =
        state.notice === undefined
          ? availableDetail(state.version, say)
          : noticeText(state.notice, say);
      if (state.notice === "download-failed") {
        const retry = say("settings.application.retry");
        return copyOfRow(detail, retry, retry);
      }
      return copyOfRow(
        detail,
        say("settings.application.downloadAction"),
        downloadName(state.version, say),
      );
    }
    case "asking-store":
      return copyOfRow(
        availableDetail(state.version, say),
        say("settings.application.downloadAction"),
        downloadName(state.version, say),
      );
    case "asking-permission":
      return copyOfRow(
        say("settings.application.confirmDownload"),
        say("settings.application.downloadAction"),
        downloadName(state.version, say),
      );
    case "downloading": {
      const label = downloadingName(state.version, say);
      const action = say("settings.application.downloadingAction");
      if (state.progress === undefined) {
        return { ...copyOfRow(label, action, label), progressBar: { kind: "indeterminate" } };
      }
      return {
        action,
        label,
        detail: formatUpdateDownloadDetail(state.version, state.progress, phrasebook),
        announcement: formatUpdateDownloadAnnouncement(state.version, state.progress, phrasebook),
        numericDetail: true,
        progressBar: { kind: "determinate", percent: state.progress.percent },
      };
    }
    case "preparing": {
      const detail = say("settings.application.preparing", { version: state.version });
      return {
        ...copyOfRow(detail, say("settings.application.preparingAction"), detail),
        progressBar: { kind: "indeterminate" },
      };
    }
    case "downloaded": {
      const { version, notice } = state;
      const action = say("settings.application.restartAction");
      const label =
        version === undefined ? action : say("settings.application.restart", { version });
      const ready = version === undefined ? say("settings.application.ready") : label;
      return copyOfRow(notice === undefined ? ready : noticeText(notice, say), action, label);
    }
    case "asking-restart":
    case "installing": {
      const { version } = state;
      const detail =
        version === undefined
          ? say("settings.application.restartingUpdate")
          : say("settings.application.restarting", { version });
      return copyOfRow(detail, say("settings.application.restartingAction"), detail);
    }
    case "failed": {
      const action = say("settings.application.retry");
      return copyOfRow(failedText(state.stage, say), action, action);
    }
    case "restart-required": {
      const detail =
        state.stage === "download"
          ? say("settings.application.downloadTimedOut", { product: "Enduragent" })
          : say("settings.application.startFailed", { product: "Enduragent" });
      return {
        action: null,
        label: say("settings.application.restartRequired", { product: "Enduragent" }),
        detail,
        announcement: detail,
      };
    }
  }
}

function sidebarDownload(
  version: string | undefined,
  waiting: boolean,
  say: Say,
): SidebarUpdateCopy {
  const label = downloadName(version, say);
  return {
    button: "download",
    text: say("settings.application.downloadAction"),
    label,
    announcement: waiting ? "" : label,
  };
}

function sidebarRestart(
  version: string | undefined,
  restarting: boolean,
  say: Say,
): SidebarUpdateCopy {
  if (restarting) {
    const label =
      version === undefined
        ? say("settings.application.restartingUpdate")
        : say("sidebar.update.restartingVersion", { version });
    return {
      button: "restart",
      text: say("sidebar.update.restarting"),
      label,
      announcement: label,
    };
  }
  const text = say("settings.application.restartAction");
  const label = version === undefined ? text : say("sidebar.update.installVersion", { version });
  return { button: "restart", text, label, announcement: label };
}

export function sidebarUpdateCopy(
  { state, pendingAction }: UpdateSurfaceState,
  restarting: boolean,
  say: Say,
): SidebarUpdateCopy | null {
  switch (state.status) {
    case "available":
      return sidebarDownload(state.version, pendingAction === "requesting-download", say);
    case "asking-store":
    case "asking-permission":
      return sidebarDownload(state.version, true, say);
    case "downloading": {
      if (state.afterClick !== true) return null;
      const label = downloadingName(state.version, say);
      return {
        button: "download",
        text: say("settings.application.downloadingAction"),
        label,
        announcement: label,
      };
    }
    case "downloaded":
    case "asking-restart":
    case "installing":
      return sidebarRestart(state.version, restarting, say);
    case "disabled":
    case "store-managed":
    case "idle":
    case "checking":
    case "current":
    case "preparing":
    case "restart-required":
    case "failed":
      return null;
  }
}
