// What the two Store models say about the code of a Microsoft Store install, in one place.
// STORE_ASK_FACTS, STORE_INSTALL_FACTS: each model CONSTANT and how to read it from the code.
//   A fact that turns false is a rule that the code no longer keeps, or code that moved: read the
//   code against the model action, then correct the code or the fact.
// STORE_COVERED: the code blocks that the model actions describe; check.ts fingerprints them.
import type { Covered, Source } from "./facts.ts";

export type StoreAskFlag =
  | "ReadPackages"
  | "ReadOverallState"
  | "DoneWithoutReport"
  | "AskAfterClick"
  | "IgnoreLate"
  | "RetryAfterLimit"
  | "DownloadLimits"
  | "StepOneEnds"
  | "PermissionEnds"
  | "OwnClock"
  | "SilentFailGivesButton"
  | "FailedCheckKeepsButton"
  | "NoStoreKeepsButton"
  | "NoStoreChecksAgain"
  | "SilentStartsLater"
  | "NoRepeat"
  | "WaitForClick"
  | "SkipStepOneOnce"
  | "SkipAfterFailedStepOne"
  | "FailedDownloadKeepsSkip"
  | "RedownloadDrops"
  | "EmptyListDrops"
  | "DropRecordAfterLimit"
  | "KeepText"
  | "MemoryAfterCheck"
  | "MemoryAfterNoStore"
  | "MemoryAfterNo"
  | "MemoryAfterRequest"
  | "MemoryOfStepOne";

export type StoreInstallFlag =
  | "RegisterBeforeShutdown"
  | "RegisterEveryStart"
  | "RecordBeforeShutdown"
  | "HoldQuitInInstall"
  | "DrainFirst"
  | "FailedShutdownStops"
  | "DoneKeepsWaiting"
  | "WaitSixty"
  | "ReopenAfterFailure"
  | "InstallLimit"
  | "ClickNeeded"
  | "KeepChoice"
  | "RecordStarted";

export interface StoreFact<Name extends string> {
  readonly name: Name;
  readonly says: string;
  readonly read: (source: Source) => boolean;
}

const CONTROLLER = "apps/desktop/src/main/store-update-controller.ts";
const ADAPTER = "apps/desktop/src/main/store-update-adapter.ts";
const ACTIVITY = "apps/desktop/src/main/store-activity.ts";
const TRACKER = "apps/desktop/src/main/store-download-tracker.ts";
const PHASE = "apps/desktop/src/main/store-update-phase.ts";
const RECORD = "apps/desktop/src/main/store-update-record.ts";
const OPEN = "apps/desktop/src/main/store-updates.ts";
const RESIDENCY = "apps/desktop/src/main/residency.ts";
const QUIT_COORDINATOR = "apps/desktop/src/main/quit-coordinator.ts";
const MAIN_INDEX = "apps/desktop/src/main/index.ts";
const WINDOW = "apps/desktop-renderer/src/update/controller.ts";
const WINDOW_COPY = "apps/desktop-renderer/src/update/update-copy.ts";

const flat = (text: string): string => text.replace(/\s+/g, " ");
const file = (s: Source, path: string): string => flat(s.code(s.read(path)));
const block = (s: Source, needle: string, path = CONTROLLER): string =>
  flat(s.code(s.block(path, needle)));
const statement = (s: Source, needle: string, path = CONTROLLER): string =>
  flat(s.code(s.statement(path, needle)));
const has = (text: string, ...parts: readonly string[]): boolean =>
  parts.every((part) => text.includes(part));
const inOrder = (text: string, ...parts: readonly string[]): boolean => {
  let from = 0;
  return parts.every((part) => {
    const at = text.indexOf(part, from);
    from = at + part.length;
    return at !== -1;
  });
};
const count = (text: string, pattern: RegExp): number => [...text.matchAll(pattern)].length;

// The memory of a failed silent download and the skip of step 1 may change only in the blocks that
// the model names. A new place that writes one of them turns every fact about it false.
const MEMORY_WRITES = /\bsilentDownloadFailed = /g;
const SKIP_WRITES = /\bskipStepOne = /g;
const onlyKnownMemoryWrites = (s: Source): boolean =>
  count(file(s, CONTROLLER), MEMORY_WRITES) === 4 &&
  has(file(s, CONTROLLER), "let silentDownloadFailed = false;") &&
  has(block(s, "const emptyList ="), "silentDownloadFailed = false;") &&
  has(block(s, "const downloadDone ="), "silentDownloadFailed = false;") &&
  has(block(s, "const failedDownload ="), "silentDownloadFailed = true;");
const onlyKnownSkipWrites = (s: Source): boolean =>
  count(file(s, CONTROLLER), SKIP_WRITES) === 4 &&
  has(file(s, CONTROLLER), "let skipStepOne = false;") &&
  has(block(s, "const emptyList ="), "skipStepOne = false;") &&
  has(block(s, "const errorAfterClick ="), "skipStepOne = true;") &&
  has(block(s, "const mustDownload ="), "skipStepOne = true;");

// The controller names requestQuit twice: its type, and the one call in startShutdown.
const onlyClickRestarts = (s: Source): boolean => {
  const all = file(s, CONTROLLER);
  return (
    count(all, /\brequestQuit\b/g) === 2 &&
    has(block(s, "const startShutdown ="), "input.requestQuit();") &&
    count(all, /\bclickRestart\b/g) === 2 &&
    has(block(s, "restart() {"), 'phase.kind === "ready") attempt(clickRestart);') &&
    count(all, /\blistAfterRestartClick\b/g) === 2 &&
    has(
      block(s, "const listAnswers ="),
      'case "beforeRestart": return listAfterRestartClick(list);',
    ) &&
    count(all, /\bstartStepOne\b/g) === 2 &&
    count(all, /\bwaitForSixtySeconds\b/g) === 3 &&
    has(
      block(s, "const downloadAnswers ="),
      'if (phase.kind === "stepOne") { if (outcome === "done") return waitForSixtySeconds(phase.update, "silent"); return errorAfterClick(); }',
    ) &&
    count(all, /\bstartShutdown\b/g) === 3 &&
    has(
      statement(s, "const sixtySeconds ="),
      'if (phase.kind !== "waiting") return;',
      "attempt(() => startShutdown(update, how));",
    )
  );
};

// The window sends a click on an update button to main as the request of that button. Its Settings row
// shows the click before main answers.
const windowSendsTheClick = (s: Source): boolean =>
  has(
    block(s, "const CLICK_ACTIONS", WINDOW),
    'available: "download",',
    'downloaded: "restart",',
  ) &&
  has(
    block(s, "switch (action) {", WINDOW),
    'case "download": return { kind: "requesting-download", send: bridge.downloadUpdate };',
    'case "restart": return { kind: "restarting", send: bridge.restartToUpdate };',
  ) &&
  has(
    block(s, "export function settingsUpdateState(", WINDOW_COPY),
    'if (state.status === "available" && pendingAction === "requesting-download") { return { status: "asking-store",',
    'if (state.status === "downloaded" && state.store === true && pendingAction === "restarting") { return { status: "asking-restart",',
  );

// The text of the button in Settings and in the sidebar for a state of the update.
const windowShows = (s: Source, status: string, text: string, sidebar: string): boolean => {
  const settings = block(s, "export function settingsUpdateCopy(", WINDOW_COPY);
  const row = settings.split(`case "${status}": `)[1]?.split(' case "')[0] ?? "";
  return (
    has(row, `say("settings.application.${text}")`) &&
    new RegExp(`case "${status}": (case "[a-z-]+": )*return ${sidebar}\\(`).test(
      block(s, "export function sidebarUpdateCopy(", WINDOW_COPY),
    )
  );
};

export const STORE_ASK_FACTS: readonly StoreFact<StoreAskFlag>[] = [
  {
    name: "ReadPackages",
    says: "a call worked only if each package says Completed, and an install also needs a package",
    read: (s) =>
      has(
        block(s, "function eachPackageCompleted(", ADAPTER),
        'outcome.packages.every((entry) => entry.state === "completed")',
      ) &&
      has(
        block(s, "const outcomeOf =", ADAPTER),
        'if (kind === "install" && packages.length === 0) return "failed"; return eachPackageCompleted(answer.value) ? "done" : "failed";',
      ),
  },
  {
    name: "ReadOverallState",
    says: "a call worked only if it ended without an error and its overall state is Completed",
    read: (s) =>
      has(
        block(s, "function eachPackageCompleted(", ADAPTER),
        'outcome.overallState === "completed" &&',
      ) &&
      has(
        block(s, "const outcomeOf =", ADAPTER),
        'if (answer.status !== "completed") return "failed";',
      ),
  },
  {
    name: "DoneWithoutReport",
    says: "a request that ends well without a progress report is a finished download",
    read: (s) => {
      const answers = block(s, "const downloadAnswers =");
      return (
        has(answers, 'if (outcome === "done") return downloadDone();') && !/asking/.test(answers)
      );
    },
  },
  {
    name: "AskAfterClick",
    says: "a click on an update button goes to main, which asks the Store for a new list first",
    read: (s) =>
      windowSendsTheClick(s) &&
      has(block(s, "const clickRestart ="), 'enter({ kind: "beforeRestart" }); askForList();') &&
      has(
        block(s, "const clickDownload ="),
        'enter({ kind: "beforeDownload" }); if (!questionRuns) askForList();',
      ),
  },
  {
    name: "IgnoreLate",
    says: "an answer, a report or a time limit of a call that the app gave up does nothing",
    read: (s) => {
      const activity = block(s, "export function createStoreActivity(", ACTIVITY);
      return (
        has(
          activity,
          "const guarded = (action: () => void): void => { if (!open) return;",
          "(value) => guarded(() => onAnswer(value))",
          "guarded(() => onReport(report))",
          "guarded(onLimit);",
        ) &&
        has(block(s, "end(how) {", ACTIVITY), "open = false;") &&
        has(block(s, "const questionLimit ="), 'activity.end("cancel");')
      );
    },
  },
  {
    name: "RetryAfterLimit",
    says: "after a time limit the app can check again, and never needs a restart",
    read: (s) =>
      has(block(s, "const check ="), 'case "checkFailed":') &&
      has(block(s, "const noAnswer ="), "return checkFails();") &&
      !/restart-required/.test(file(s, CONTROLLER) + file(s, PHASE)),
  },
  {
    name: "DownloadLimits",
    says: "a download has its limit without progress and its limit in total",
    read: (s) =>
      has(
        block(s, "const startDownloadLimits ="),
        'activity.limit("download", STORE_DOWNLOAD_LIMIT_MS, downloadLimit);',
        'activity.limit("stall", STORE_STALL_LIMIT_MS, downloadLimit);',
      ) &&
      has(block(s, "const runDownload ="), 'if (how === "silent") startDownloadLimits();') &&
      has(block(s, "const downloadReports ="), "startDownloadLimits();") &&
      has(block(s, "const downloadLimit ="), 'activity.end("cancel");', "return failedDownload();"),
  },
  {
    name: "StepOneEnds",
    says: "the second silent call has a limit that only a real download takes away",
    read: (s) =>
      inOrder(
        block(s, "const runDownload ="),
        "const download = beginActivity();",
        'if (phase.kind === "stepOne") { download.limit("stepOne", STORE_STEP_ONE_LIMIT_MS, downloadLimit); }',
        "store.download(",
      ) &&
      has(
        block(s, "const downloadLimit ="),
        'activity.end("cancel"); if (phase.kind === "stepOne") return errorAfterClick();',
      ) &&
      has(block(s, "const mustDownload ="), 'activity.clearLimit("stepOne");') &&
      count(file(s, CONTROLLER), /clearLimit\("stepOne"\)/g) === 1,
  },
  {
    name: "PermissionEnds",
    says: "the wait for the permission window ends after its limit, and the button comes back",
    read: (s) =>
      has(
        block(s, "const runDownload ="),
        'else download.limit("permission", STORE_PERMISSION_LIMIT_MS, permissionWaitEnds);',
      ) &&
      has(block(s, "const permissionWaitEnds ="), 'giveUp(); rest({ kind: "available" });') &&
      has(file(s, CONTROLLER), 'activity.end(phase.kind === "asking" ? "leave" : "cancel")'),
  },
  {
    name: "OwnClock",
    says: "a check never runs while the permission window is open, or during a download or a click",
    read: (s) =>
      inOrder(
        block(s, "const check ="),
        'switch (phase.kind) { case "idle": case "upToDate": case "checkFailed": case "storeOnly": case "available": {',
        "default: return Promise.resolve(state());",
      ),
  },
  {
    name: "SilentFailGivesButton",
    says: "a failed silent download shows Download update",
    read: (s) =>
      has(block(s, "const failedDownload ="), 'rest({ kind: "available" }); }') &&
      windowShows(s, "available", "downloadAction", "sidebarDownload"),
  },
  {
    name: "FailedCheckKeepsButton",
    says: "a failed check changes nothing while Download update shows",
    read: (s) =>
      has(
        block(s, "const checkFails ="),
        'rest({ kind: phase.kind === "checkingAgain" ? "available" : "checkFailed" });',
      ),
  },
  {
    name: "NoStoreKeepsButton",
    says: '"no Store" never takes an update button away',
    read: (s) =>
      has(
        block(s, "const noStore ="),
        'if (phase.kind === "checking") return rest({ kind: "storeOnly" }); return noAnswer(); }',
      ),
  },
  {
    name: "NoStoreChecksAgain",
    says: 'the checks go on after "no Store"',
    read: (s) => has(block(s, "const check ="), 'case "storeOnly":'),
  },
  {
    name: "SilentStartsLater",
    says: "a check while Download update shows starts the silent download if Windows allows it now",
    read: (s) =>
      has(
        block(s, "const listAnswers ="),
        'enter({ kind: "checkingAgain", listed: list }); return silentOrButton(list);',
      ) && has(block(s, "const silentOrButton ="), "if (allowed) startSilentDownload(update);"),
  },
  {
    name: "NoRepeat",
    says: "that silent download does not start while the app remembers one that failed",
    read: (s) =>
      has(
        block(s, "const listAnswers ="),
        'case "checkingAgain": if (silentDownloadFailed) return rest({ kind: "available" });',
      ),
  },
  {
    name: "WaitForClick",
    says: "a finished download shows Restart to update and starts nothing",
    read: (s) =>
      has(block(s, "const downloadDone ="), 'rest({ kind: "ready" }); }') &&
      windowShows(s, "downloaded", "restartAction", "sidebarRestart") &&
      onlyClickRestarts(s),
  },
  {
    name: "SkipStepOneOnce",
    says: "after a download from the second silent call, the next click leaves that call out",
    read: (s) =>
      onlyKnownSkipWrites(s) &&
      has(
        block(s, "const listAfterRestartClick ="),
        "if (allowed && !skipStepOne) startStepOne(update);",
      ),
  },
  {
    name: "SkipAfterFailedStepOne",
    says: "the same after a second silent call that failed",
    read: (s) =>
      onlyKnownSkipWrites(s) &&
      has(block(s, "const errorAfterClick ="), 'if (phase.kind === "stepOne") skipStepOne = true;'),
  },
  {
    name: "FailedDownloadKeepsSkip",
    says: "a failed download does not forget that",
    read: (s) =>
      onlyKnownSkipWrites(s) && count(block(s, "const failedDownload ="), SKIP_WRITES) === 0,
  },
  {
    name: "RedownloadDrops",
    says: "the kept download goes when Windows must download again",
    read: (s) =>
      has(
        block(s, "const mustDownload ="),
        "remember({ ...memory, downloaded: false });",
        'enter({ kind: "download", tracker, fromStepOne: true });',
      ) &&
      has(
        block(s, "const downloadReports ="),
        'if (phase.kind === "stepOne" && progress.step === "downloading") mustDownload(tracker);',
      ),
  },
  {
    name: "EmptyListDrops",
    says: "the kept download goes after an empty list",
    read: (s) =>
      has(block(s, "const listAnswers ="), 'if (list.kind === "empty") return emptyList();') &&
      has(block(s, "const emptyList ="), "remember({ downloaded: false });"),
  },
  {
    name: "DropRecordAfterLimit",
    says: "the kept download goes at the install limit",
    read: (s) =>
      has(
        block(s, "const installEnds ="),
        'remember({ downloaded: memory.downloaded && install !== "limit", install });',
      ),
  },
  {
    name: "KeepText",
    says: '"The update was not installed" stays until a click or an empty list, also on disk',
    read: (s) =>
      !/notice/.test(block(s, "const checkFails =") + block(s, "const noAnswer =")) &&
      has(
        block(s, "const startSilentDownload ="),
        'if (notice !== "not-installed") notice = undefined;',
      ) &&
      has(
        file(s, CONTROLLER),
        '= ["started", "failed", "limit"];',
        'NOT_INSTALLED.includes(memory.install) ? "not-installed" : undefined;',
      ) &&
      count(file(s, CONTROLLER), /\bnotice = /g) === 5,
  },
  {
    name: "MemoryAfterCheck",
    says: "a failed check does not clear the memory of a failed silent download",
    read: (s) =>
      onlyKnownMemoryWrites(s) && count(block(s, "const checkFails ="), MEMORY_WRITES) === 0,
  },
  {
    name: "MemoryAfterNoStore",
    says: '"no Store" does not clear it',
    read: (s) =>
      onlyKnownMemoryWrites(s) && count(block(s, "const noStore ="), MEMORY_WRITES) === 0,
  },
  {
    name: "MemoryAfterNo",
    says: 'a "no" and 60 minutes without an answer do not clear it',
    read: (s) =>
      onlyKnownMemoryWrites(s) &&
      has(
        block(s, "const downloadAnswers ="),
        'if (outcome === "declined") return rest({ kind: "available" });',
      ) &&
      count(block(s, "const permissionWaitEnds ="), MEMORY_WRITES) === 0,
  },
  {
    name: "MemoryAfterRequest",
    says: "a failed download with permission does not clear it",
    read: (s) =>
      onlyKnownMemoryWrites(s) && count(block(s, "const failedDownload ="), MEMORY_WRITES) === 1,
  },
  {
    name: "MemoryOfStepOne",
    says: "a failed download from the second silent call is remembered too",
    read: (s) =>
      onlyKnownMemoryWrites(s) &&
      has(
        block(s, "const failedDownload ="),
        'if (phase.kind === "silent" || (phase.kind === "download" && phase.fromStepOne)) { silentDownloadFailed = true; }',
      ),
  },
];

export const STORE_INSTALL_FACTS: readonly StoreFact<StoreInstallFlag>[] = [
  {
    name: "RegisterBeforeShutdown",
    says: "a refused restart registration stops the update while the app is open",
    read: (s) =>
      inOrder(
        block(s, "const startShutdown ="),
        "if (!store.registerRestart()) return errorAfterClick();",
        "remember(",
        "input.requestQuit();",
      ),
  },
  {
    name: "RegisterEveryStart",
    says: "each start of the app registers for a restart",
    read: (s) =>
      has(
        block(s, "    start() {"),
        "if (started || closed) return Promise.resolve(); started = true; store.registerRestart();",
      ),
  },
  {
    name: "RecordBeforeShutdown",
    says: '"started" is on disk before the shutdown, or the shutdown does not start',
    read: (s) =>
      inOrder(
        block(s, "const startShutdown ="),
        'if (!remember({ ...memory, install: "started" })) return shutdownNotStarted();',
        "input.requestQuit();",
      ) && /atomicWriteFileSync\(/.test(file(s, RECORD)),
  },
  {
    name: "HoldQuitInInstall",
    says: "each quit during the install is refused, and the close button does nothing",
    read: (s) =>
      count(file(s, CONTROLLER), /allowFinalQuit/gi) === 1 &&
      inOrder(
        block(s, "beforeQuit(event) {", QUIT_COORDINATOR),
        "event.preventDefault();",
        'if (phase.kind === "draining") return "draining";',
      ) &&
      has(
        statement(s, 'window.on("close"', RESIDENCY),
        "if (input.holdMainWindow?.() === true) return event.preventDefault(); if (closed",
      ) &&
      has(file(s, MAIN_INDEX), "holdMainWindow: storeUpdates?.isInstallRequested,") &&
      has(file(s, CONTROLLER), 'isInstallRequested: () => phase.kind === "installing",'),
  },
  {
    name: "DrainFirst",
    says: "the install starts only when the shutdown is done",
    read: (s) =>
      count(file(s, CONTROLLER), /\baskInstall\b/g) === 2 &&
      has(
        block(s, "completeInstallAfterDrain(_allowFinalQuit, onInstallError) {"),
        "askInstall(update, how);",
      ) &&
      count(file(s, CONTROLLER), /\bstore\.install\(/g) === 1 &&
      inOrder(
        block(s, "export async function completeDesktopShutdown(", QUIT_COORDINATOR),
        "await waitForDesktopDrain({",
        "input.updateController.completeInstallAfterDrain(",
      ),
  },
  {
    name: "FailedShutdownStops",
    says: "a failed shutdown installs nothing",
    read: (s) =>
      inOrder(
        block(s, "export async function completeDesktopShutdown(", QUIT_COORDINATOR),
        'if (drainOutcome !== "drained") { if (installRequested) relaunchAndExit(1); else input.exit(1); return; }',
        "input.updateController.completeInstallAfterDrain(",
      ),
  },
  {
    name: "DoneKeepsWaiting",
    says: "after the answer that it worked, the app waits for Windows",
    read: (s) =>
      has(block(s, "const askInstall ="), 'if (outcome !== "done") installEnds(outcome); }); }'),
  },
  {
    name: "WaitSixty",
    says: "the shutdown starts only when the app ran for 60 seconds",
    read: (s) =>
      has(file(s, CONTROLLER), "STORE_FIRST_CHECK_MS = 60_000;") &&
      count(file(s, CONTROLLER), /\branSixtySeconds = /g) === 2 &&
      inOrder(
        statement(s, "const sixtySeconds ="),
        "ranSixtySeconds = true;",
        "startShutdown(update, how)",
      ) &&
      has(
        block(s, "const waitForSixtySeconds ="),
        "if (ranSixtySeconds) startShutdown(update, how);",
      ),
  },
  {
    name: "ReopenAfterFailure",
    says: "a failure, a no and the limit are reported, and the coordinator reopens the app, also after a quit that throws",
    read: (s) =>
      has(block(s, "const startShutdown ="), "if (!closed) shutdownNotStarted();") &&
      has(block(s, "const askInstall ="), 'if (outcome !== "done") installEnds(outcome);') &&
      has(
        block(s, "const installEnds ="),
        '{ activity.end("answered"); remember({ downloaded: memory.downloaded && install !== "limit", install }); const report = reportFailure; reportFailure = undefined; report?.(); }',
      ) &&
      has(
        block(s, "completeInstallAfterDrain(_allowFinalQuit, onInstallError) {"),
        "reportFailure = onInstallError;",
        'installEnds("failed"); return "failed";',
      ) &&
      /desktop-update-install-error[^}]*relaunchAndExit\(1\)/.test(
        block(s, "export async function completeDesktopShutdown(", QUIT_COORDINATOR),
      ) &&
      has(statement(s, "const quitCoordinator =", MAIN_INDEX), "app.relaunch()"),
  },
  {
    name: "InstallLimit",
    says: "the install has one limit from its call on, which also counts after the controller was closed",
    read: (s) =>
      has(
        block(s, "const askInstall ="),
        'const install = beginActivity(); install.limit("install", STORE_INSTALL_LIMIT_MS, installLimit); install.run(store.install(update, how),',
      ) &&
      count(file(s, CONTROLLER), /limit\("install"/gi) === 1 &&
      has(block(s, "const installLimit ="), 'activity.end("cancel"); installEnds("limit");') &&
      has(block(s, "close() {"), 'if (phase.kind !== "installing") giveUp(); }') &&
      !/\bphase = |\benter\(/.test(block(s, "close() {")),
  },
  {
    name: "ClickNeeded",
    says: "only a click on Restart to update starts the way to a restart",
    read: onlyClickRestarts,
  },
  {
    name: "KeepChoice",
    says: "the install call chosen before the shutdown is the one used, and it decides the second line",
    read: (s) =>
      has(
        block(s, "completeInstallAfterDrain(_allowFinalQuit, onInstallError) {"),
        "const { update, how } = phase;",
        "askInstall(update, how);",
      ) &&
      has(block(s, "const askInstall ="), "store.install(update, how)") &&
      has(block(s, "const startShutdown ="), 'enter({ kind: "installing", update, how });') &&
      has(
        block(s, "const listAfterRestartClick ="),
        'waitForSixtySeconds(update, allowed ? "silent" : "window");',
      ) &&
      has(
        block(s, "export function projectStoreUpdate(", PHASE),
        'return { status: "installing", ...version, installCall: phase.how };',
      ) &&
      has(
        block(s, "export function storeInstallCall(", WINDOW),
        'return state.status === "installing" && "installCall" in state ? state.installCall : null;',
      ),
  },
  {
    name: "RecordStarted",
    says: 'the app writes "started" when it asks for the shutdown',
    read: (s) =>
      has(block(s, "const startShutdown ="), 'remember({ ...memory, install: "started" })') &&
      has(block(s, "const remember ="), "return record.write(next);"),
  },
];

const controllerBlock = (needle: string, models: string): Covered => ({
  kind: "block",
  file: CONTROLLER,
  needle,
  models,
});

export const STORE_COVERED: readonly Covered[] = [
  controllerBlock("const recover =", "StoreAsk CheckFails, ErrorAfterClick, FailedDownload"),
  controllerBlock("const rest =", "StoreAsk every end of a call"),
  controllerBlock("const askForList =", "StoreAsk CheckIsDue, ClickDownload, ClickRestart"),
  controllerBlock("const askIfSilent =", "StoreAsk silentOk"),
  controllerBlock("const listAnswers =", "StoreAsk CheckAnswers, CheckAgainAnswers, List…Click"),
  controllerBlock("const emptyList =", "StoreAsk EmptyList"),
  controllerBlock("const noStore =", "StoreAsk NoStore"),
  controllerBlock("const noAnswer =", "StoreAsk CheckFails, ErrorAfterClick"),
  controllerBlock("const questionLimit =", "StoreAsk QuestionLimit"),
  controllerBlock("const checkFails =", "StoreAsk CheckFails"),
  controllerBlock("const errorAfterClick =", "StoreAsk ErrorAfterClick, StepOneLimit"),
  controllerBlock("const silentOrButton =", "StoreAsk CheckAnswers, CheckAgainAnswers"),
  controllerBlock("const startSilentDownload =", "StoreAsk CheckAgainAnswers"),
  controllerBlock("const askPermission =", "StoreAsk ListAfterDownloadClick"),
  controllerBlock("const runDownload =", "StoreAsk DownloadLimit, HourPasses"),
  controllerBlock("const startDownloadLimits =", "StoreAsk DownloadLimit"),
  controllerBlock("const permissionWaitEnds =", "StoreAsk PermissionWaitEnds"),
  controllerBlock("const downloadReports =", "StoreAsk AthleteSaysYes, MustDownload"),
  controllerBlock("const downloadAnswers =", "StoreAsk DownloadDone, NothingToDownload"),
  controllerBlock("const downloadDone =", "StoreAsk DownloadDone, RequestEndsWithoutReport"),
  controllerBlock("const failedDownload =", "StoreAsk FailedDownload"),
  controllerBlock("const downloadLimit =", "StoreAsk DownloadLimit, StepOneLimit"),
  controllerBlock("const forgetFailedInstall =", "StoreAsk ClickDownload, StoreInstall HandOver"),
  controllerBlock("const clickDownload =", "StoreAsk ClickDownload"),
  controllerBlock("const clickRestart =", "StoreAsk ClickRestart"),
  controllerBlock("const listAfterRestartClick =", "StoreAsk ListAfterRestartClick"),
  controllerBlock("const startStepOne =", "StoreAsk ListAfterRestartClick"),
  controllerBlock("const mustDownload =", "StoreAsk MustDownload"),
  controllerBlock("const waitForSixtySeconds =", "StoreInstall MinutePasses, StartShutdown"),
  controllerBlock("const startShutdown =", "StoreInstall StartShutdown, RegistrationRefused"),
  controllerBlock("const shutdownNotStarted =", "StoreInstall RegistrationRefused"),
  controllerBlock("const askInstall =", "StoreInstall AskInstall, InstallSaysDone"),
  controllerBlock("const installLimit =", "StoreInstall LimitComes"),
  controllerBlock("const installEnds =", "StoreInstall InstallFails, AthleteSaysNo, LimitComes"),
  controllerBlock("const check =", "StoreAsk CheckIsDue"),
  {
    kind: "statement",
    file: CONTROLLER,
    needle: "const sixtySeconds =",
    models: "StoreInstall MinutePasses, StartShutdown",
  },
  {
    kind: "statement",
    file: CONTROLLER,
    needle: "const giveUp =",
    models: "StoreAsk PermissionWaitEnds, LeaveWindow",
  },
  controllerBlock("    start() {", "StoreInstall RegistrationAtStart"),
  controllerBlock("download() {", "StoreAsk ClickDownload"),
  controllerBlock("restart() {", "StoreAsk ClickRestart"),
  controllerBlock(
    "completeInstallAfterDrain(_allowFinalQuit, onInstallError) {",
    "StoreInstall AskInstall",
  ),
  controllerBlock("close() {", "StoreAsk AthleteQuits, StoreInstall ShutdownDone"),
  {
    kind: "block",
    file: ACTIVITY,
    needle: "export function createStoreActivity(",
    models: "StoreAsk OldCallEnds",
  },
  {
    kind: "block",
    file: TRACKER,
    needle: "report(progress) {",
    models: "StoreAsk DownloadLimit",
  },
  {
    kind: "block",
    file: ADAPTER,
    needle: "function progressStep(",
    models: "StoreAsk AthleteSaysYes, MustDownload",
  },
  {
    kind: "block",
    file: ADAPTER,
    needle: "function eachPackageCompleted(",
    models: "StoreAsk DownloadDone, PackageFails",
  },
  {
    kind: "block",
    file: ADAPTER,
    needle: "const outcomeOf =",
    models: "StoreAsk PackageFails, StoreInstall InstallFails, AthleteSaysNo",
  },
  {
    kind: "block",
    file: PHASE,
    needle: "export function projectStoreUpdate(",
    models: "StoreAsk Buttons, StoreInstall line2",
  },
  {
    kind: "block",
    file: RECORD,
    needle: "export function createStoreUpdateRecord(",
    models: "StoreAsk disk, StoreInstall disk, Start",
  },
  {
    kind: "block",
    file: OPEN,
    needle: "showWindow() {",
    models: "StoreInstall StartShutdown",
  },
  {
    kind: "statement",
    file: RESIDENCY,
    needle: 'window.on("close"',
    models: "StoreInstall QuitInInstall",
  },
  {
    kind: "statement",
    file: MAIN_INDEX,
    needle: "const updateController =",
    models: "which update controller runs",
  },
  {
    kind: "block",
    file: WINDOW,
    needle: "const CLICK_ACTIONS",
    models:
      "StoreAsk CheckIsDue, ClickDownload, ClickRestart, UpdateDownload AthleteClicksCheck, AthleteClicksRestart",
  },
  {
    kind: "block",
    file: WINDOW,
    needle: "switch (action) {",
    models:
      "StoreAsk CheckIsDue, ClickDownload, ClickRestart, UpdateDownload AthleteClicksCheck, AthleteClicksRestart",
  },
  {
    kind: "block",
    file: WINDOW,
    needle: "export function storeInstallCall(",
    models: "StoreInstall line2",
  },
  {
    kind: "block",
    file: WINDOW_COPY,
    needle: "export function settingsUpdateState(",
    models: "StoreAsk ClickDownload, ClickRestart",
  },
  {
    kind: "block",
    file: WINDOW_COPY,
    needle: "export function settingsUpdateCopy(",
    models: "StoreAsk Buttons, msg",
  },
  {
    kind: "block",
    file: WINDOW_COPY,
    needle: "export function sidebarUpdateCopy(",
    models: "StoreAsk Buttons",
  },
];
