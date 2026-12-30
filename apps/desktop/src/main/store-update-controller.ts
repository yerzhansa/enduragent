import { isDeepStrictEqual } from "node:util";
import { createSafeLog } from "./safe-log.js";
import {
  createStoreActivity,
  SYSTEM_STORE_CLOCK,
  type StoreActivity,
  type StoreClock,
} from "./store-activity.js";
import { createStoreDownloadTracker, type StoreDownloadTracker } from "./store-download-tracker.js";
import type {
  StoreCallStyle,
  StoreList,
  StoreOutcome,
  StoreProgress,
  StoreUpdate,
  StoreUpdates,
} from "./store-update-adapter.js";
import { projectStoreUpdate, type StorePhase } from "./store-update-phase.js";
import type {
  StoreInstallRecord,
  StoreUpdateMemory,
  StoreUpdateRecord,
} from "./store-update-record.js";
import {
  copyDesktopUpdateState,
  type DesktopUpdateController,
  type DesktopUpdateNotice,
  type DesktopUpdateState,
  type TimerHandle,
} from "./update-state-machine.js";

export const STORE_FIRST_CHECK_MS = 60_000;
export const STORE_CHECK_INTERVAL_MS = 6 * 60 * 60_000;
export const STORE_QUESTION_LIMIT_MS = 2 * 60_000;
export const STORE_STALL_LIMIT_MS = 2 * 60_000;
export const STORE_DOWNLOAD_LIMIT_MS = 60 * 60_000;
export const STORE_PERMISSION_LIMIT_MS = 60 * 60_000;
export const STORE_STEP_ONE_LIMIT_MS = 10 * 60_000;
export const STORE_INSTALL_LIMIT_MS = 10 * 60_000;

const NOT_INSTALLED: readonly (StoreInstallRecord | undefined)[] = ["started", "failed", "limit"];

interface PendingCheck {
  readonly promise: Promise<DesktopUpdateState>;
  readonly resolve: (state: DesktopUpdateState) => void;
}

function createPendingCheck(): PendingCheck {
  let resolve: PendingCheck["resolve"] = () => undefined;
  const promise = new Promise<DesktopUpdateState>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

export function createStoreUpdateController(input: {
  readonly store: StoreUpdates;
  readonly record: StoreUpdateRecord;
  readonly showWindow: () => void;
  readonly requestQuit: () => void;
  readonly clock?: StoreClock;
  readonly log?: (message: string) => void;
}): DesktopUpdateController {
  const { store, record } = input;
  const clock = input.clock ?? SYSTEM_STORE_CLOCK;
  const log = createSafeLog(input.log);
  const listeners = new Set<(state: DesktopUpdateState) => void>();

  let memory: StoreUpdateMemory = record.read();
  const lastInstallDeclined = memory.install === "declined";
  let notice: DesktopUpdateNotice | undefined = NOT_INSTALLED.includes(memory.install)
    ? "not-installed"
    : undefined;
  let phase: StorePhase = { kind: "idle" };
  let version: string | undefined;
  let silentDownloadFailed = false;
  let skipStepOne = false;
  let ranSixtySeconds = false;
  let started = false;
  let closed = false;
  let installAsked = false;
  let reportFailure: (() => void) | undefined;
  let pendingCheck: PendingCheck | undefined;
  let nextCheck: TimerHandle | undefined;

  const state = (): DesktopUpdateState => projectStoreUpdate({ phase, version, notice });
  let published = state();

  const publish = (): void => {
    const next = state();
    if (isDeepStrictEqual(next, published)) return;
    published = next;
    for (const listener of listeners) {
      try {
        listener(copyDesktopUpdateState(next));
      } catch {
        log("desktop-update-listener-failed");
      }
    }
  };

  const enter = (next: StorePhase): void => {
    phase = next;
    publish();
    if (phase.kind === "checking" || phase.kind === "checkingAgain") return;
    pendingCheck?.resolve(state());
    pendingCheck = undefined;
  };

  const remember = (next: StoreUpdateMemory): boolean => {
    memory = next;
    return record.write(next);
  };

  const giveUp = (): void => activity.end(phase.kind === "asking" ? "leave" : "cancel");

  const recover = (): void => {
    log("desktop-store-update controller-error");
    giveUp();
    switch (phase.kind) {
      case "checking":
      case "checkingAgain":
        return checkFails();
      case "beforeDownload":
      case "beforeRestart":
      case "stepOne":
      case "waiting":
        return errorAfterClick();
      case "asking":
      case "silent":
      case "download":
        return failedDownload();
      case "installing":
        return installEnds("failed");
      default:
        return publish();
    }
  };

  const attempt = (action: () => void): void => {
    try {
      action();
    } catch {
      recover();
    }
  };

  let activity: StoreActivity = createStoreActivity({ clock, onError: recover });

  const beginActivity = (): StoreActivity => {
    activity.end("answered");
    activity = createStoreActivity({ clock, onError: recover });
    return activity;
  };

  const rest = (next: StorePhase): void => {
    activity.end("answered");
    enter(next);
  };

  const askForList = (): void => {
    const question = beginActivity();
    question.limit("question", STORE_QUESTION_LIMIT_MS, questionLimit);
    question.run(store.list(), listAnswers);
  };

  const askIfSilent = (decide: (allowed: boolean) => void): void => {
    const question = beginActivity();
    question.limit("question", STORE_QUESTION_LIMIT_MS, () => {
      question.end("cancel");
      decide(false);
    });
    question.run(store.silentAllowed(), (answer) => decide(answer === true));
  };

  const listAnswers = (list: StoreList): void => {
    if (list.kind === "empty") return emptyList();
    if (list.kind === "no-store") return noStore();
    if (list.kind === "failed") return noAnswer();
    version = list.version;
    switch (phase.kind) {
      case "checking":
        return memory.downloaded ? rest({ kind: "ready" }) : silentOrButton(list);
      case "checkingAgain":
        if (silentDownloadFailed) return rest({ kind: "available" });
        enter({ kind: "checkingAgain", listed: list });
        return silentOrButton(list);
      case "beforeDownload":
        return askPermission(list);
      case "beforeRestart":
        return listAfterRestartClick(list);
      default:
        return undefined;
    }
  };

  const emptyList = (): void => {
    version = undefined;
    notice = undefined;
    silentDownloadFailed = false;
    skipStepOne = false;
    remember({ downloaded: false });
    rest({ kind: "upToDate" });
  };

  const noStore = (): void => {
    if (phase.kind === "checking") return rest({ kind: "storeOnly" });
    return noAnswer();
  };

  const noAnswer = (): void => {
    if (phase.kind === "checking" || phase.kind === "checkingAgain") return checkFails();
    return errorAfterClick();
  };

  const questionLimit = (): void => {
    activity.end("cancel");
    noAnswer();
  };

  const checkFails = (): void => {
    rest({ kind: phase.kind === "checkingAgain" ? "available" : "checkFailed" });
  };

  const errorAfterClick = (): void => {
    if (phase.kind === "stepOne") skipStepOne = true;
    notice = "not-started";
    rest({ kind: phase.kind === "beforeDownload" ? "available" : "ready" });
  };

  const silentOrButton = (update: StoreUpdate): void => {
    askIfSilent((allowed) => {
      if (allowed) startSilentDownload(update);
      else rest({ kind: "available" });
    });
  };

  const startSilentDownload = (update: StoreUpdate): void => {
    if (notice !== "not-installed") notice = undefined;
    const tracker = createStoreDownloadTracker(clock.now);
    enter({ kind: "silent", tracker });
    runDownload(update, "silent", tracker);
  };

  const askPermission = (update: StoreUpdate): void => {
    enter({ kind: "asking" });
    runDownload(update, "window", createStoreDownloadTracker(clock.now));
  };

  const runDownload = (
    update: StoreUpdate,
    how: StoreCallStyle,
    tracker: StoreDownloadTracker,
  ): void => {
    const download = beginActivity();
    if (how === "silent") startDownloadLimits();
    else download.limit("permission", STORE_PERMISSION_LIMIT_MS, permissionWaitEnds);
    if (phase.kind === "stepOne") {
      download.limit("stepOne", STORE_STEP_ONE_LIMIT_MS, downloadLimit);
    }
    const onProgress = download.whileOpen<StoreProgress>((progress) =>
      downloadReports(progress, tracker),
    );
    download.run(store.download(update, how, onProgress), downloadAnswers);
  };

  const startDownloadLimits = (): void => {
    activity.clearLimit("permission");
    activity.limit("download", STORE_DOWNLOAD_LIMIT_MS, downloadLimit);
    activity.limit("stall", STORE_STALL_LIMIT_MS, downloadLimit);
  };

  const permissionWaitEnds = (): void => {
    giveUp();
    rest({ kind: "available" });
  };

  const downloadReports = (progress: StoreProgress, tracker: StoreDownloadTracker): void => {
    const report = tracker.report(progress);
    if (phase.kind === "asking") {
      if (progress.step === "waiting") return;
      startDownloadLimits();
      enter({ kind: "download", tracker, fromStepOne: false });
    }
    if (phase.kind === "stepOne" && progress.step === "downloading") mustDownload(tracker);
    if (report.isProgress && report.mayStayQuiet) activity.clearLimit("stall");
    else if (report.isProgress) activity.limit("stall", STORE_STALL_LIMIT_MS, downloadLimit);
    if (report.progressChanged) publish();
  };

  const downloadAnswers = (outcome: StoreOutcome): void => {
    if (phase.kind === "stepOne") {
      if (outcome === "done") return waitForSixtySeconds(phase.update, "silent");
      return errorAfterClick();
    }
    if (outcome === "done") return downloadDone();
    if (outcome === "declined") return rest({ kind: "available" });
    return failedDownload();
  };

  const downloadDone = (): void => {
    silentDownloadFailed = false;
    remember({ ...memory, downloaded: true });
    rest({ kind: "ready" });
  };

  const failedDownload = (): void => {
    if (phase.kind !== "silent") notice = "download-failed";
    if (phase.kind === "silent" || (phase.kind === "download" && phase.fromStepOne)) {
      silentDownloadFailed = true;
    }
    rest({ kind: "available" });
  };

  const downloadLimit = (): void => {
    activity.end("cancel");
    if (phase.kind === "stepOne") return errorAfterClick();
    return failedDownload();
  };

  const forgetFailedInstall = (): void => {
    notice = undefined;
    if (memory.install !== undefined) remember({ downloaded: memory.downloaded });
  };

  const clickDownload = (listed: StoreUpdate | undefined): void => {
    const questionRuns = phase.kind === "checkingAgain";
    forgetFailedInstall();
    if (listed !== undefined) {
      activity.end("cancel");
      return askPermission(listed);
    }
    enter({ kind: "beforeDownload" });
    if (!questionRuns) askForList();
  };

  const clickRestart = (): void => {
    forgetFailedInstall();
    enter({ kind: "beforeRestart" });
    askForList();
  };

  const listAfterRestartClick = (update: StoreUpdate): void => {
    publish();
    askIfSilent((allowed) => {
      if (allowed && !skipStepOne) startStepOne(update);
      else waitForSixtySeconds(update, allowed ? "silent" : "window");
    });
  };

  const startStepOne = (update: StoreUpdate): void => {
    enter({ kind: "stepOne", update });
    runDownload(update, "silent", createStoreDownloadTracker(clock.now));
  };

  const mustDownload = (tracker: StoreDownloadTracker): void => {
    activity.clearLimit("stepOne");
    skipStepOne = true;
    remember({ ...memory, downloaded: false });
    enter({ kind: "download", tracker, fromStepOne: true });
  };

  const waitForSixtySeconds = (update: StoreUpdate, how: StoreCallStyle): void => {
    rest({ kind: "waiting", update, how });
    if (ranSixtySeconds) startShutdown(update, how);
  };

  const shutdownNotStarted = (): void => {
    remember({ downloaded: memory.downloaded });
    errorAfterClick();
  };

  const startShutdown = (update: StoreUpdate, how: StoreCallStyle): void => {
    if (!store.registerRestart()) return errorAfterClick();
    if (!remember({ ...memory, install: "started" })) return shutdownNotStarted();
    enter({ kind: "installing", update, how });
    try {
      input.showWindow();
    } catch {
      log("desktop-store-update show-window-failed");
    }
    try {
      input.requestQuit();
    } catch {
      log("desktop-store-update quit-failed");
      if (!closed) shutdownNotStarted();
    }
  };

  const askInstall = (update: StoreUpdate, how: StoreCallStyle): void => {
    const install = beginActivity();
    install.limit("install", STORE_INSTALL_LIMIT_MS, installLimit);
    install.run(store.install(update, how), (outcome) => {
      if (outcome !== "done") installEnds(outcome);
    });
  };

  const installLimit = (): void => {
    activity.end("cancel");
    installEnds("limit");
  };

  const installEnds = (install: Exclude<StoreInstallRecord, "started">): void => {
    activity.end("answered");
    remember({ downloaded: memory.downloaded && install !== "limit", install });
    const report = reportFailure;
    reportFailure = undefined;
    report?.();
  };

  const scheduleCheck = (): void => {
    nextCheck = clock.setTimeout(() => {
      scheduleCheck();
      void check();
    }, STORE_CHECK_INTERVAL_MS);
  };

  const startChecks = (): void => {
    if (!started || !ranSixtySeconds || closed) return;
    scheduleCheck();
    void check();
  };

  const check = (): Promise<DesktopUpdateState> => {
    if (pendingCheck !== undefined) return pendingCheck.promise;
    if (closed) return Promise.resolve(state());
    switch (phase.kind) {
      case "idle":
      case "upToDate":
      case "checkFailed":
      case "storeOnly":
      case "available": {
        const { kind } = phase;
        const pending = createPendingCheck();
        pendingCheck = pending;
        attempt(() => {
          enter(
            kind === "available"
              ? { kind: "checkingAgain" }
              : { kind: "checking", storeOnly: kind === "storeOnly" },
          );
          askForList();
        });
        return pending.promise;
      }
      default:
        return Promise.resolve(state());
    }
  };

  const sixtySeconds = clock.setTimeout(() => {
    ranSixtySeconds = true;
    startChecks();
    if (phase.kind !== "waiting") return;
    const { update, how } = phase;
    attempt(() => startShutdown(update, how));
  }, STORE_FIRST_CHECK_MS);

  return {
    state,
    lastInstallDeclined,
    start() {
      if (started || closed) return Promise.resolve();
      started = true;
      store.registerRestart();
      startChecks();
      return Promise.resolve();
    },
    check,
    download() {
      if (closed) return state();
      if (phase.kind === "available") attempt(() => clickDownload(undefined));
      else if (phase.kind === "checkingAgain") {
        const { listed } = phase;
        attempt(() => clickDownload(listed));
      }
      return state();
    },
    restart() {
      if (!closed && phase.kind === "ready") attempt(clickRestart);
      return state();
    },
    subscribe(listener) {
      if (closed) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isInstallRequested: () => phase.kind === "installing",
    completeInstallAfterDrain(_allowFinalQuit, onInstallError) {
      if (phase.kind !== "installing") return "not-requested";
      if (installAsked) return "started";
      installAsked = true;
      const { update, how } = phase;
      try {
        askInstall(update, how);
      } catch {
        installEnds("failed");
        return "failed";
      }
      reportFailure = onInstallError;
      return "started";
    },
    close() {
      if (closed) return;
      closed = true;
      listeners.clear();
      clock.clearTimeout(sixtySeconds);
      if (nextCheck !== undefined) clock.clearTimeout(nextCheck);
      pendingCheck?.resolve(state());
      pendingCheck = undefined;
      if (phase.kind !== "installing") giveUp();
    },
  };
}
