// Every TLC run of the two Store models: which constants, which rules, and what must come out.
//   StoreAsk      check, download, and the click on "Restart to update"
//   StoreInstall  from that click to the app that is open again
// A "holds" run uses the facts of the code. A "breaks" run plants one break in a correct app, so a
// rule that cannot fail is found here. A witness shows that a state behind a rule is reachable.
import type { StoreAskFlag, StoreInstallFlag } from "./store-facts.ts";

export type StoreModule = "StoreAsk" | "StoreInstall";
type World = "CanCalm" | "StepOneFails" | "StepOneDownloadFails";
type AskChange = Partial<Record<StoreAskFlag | World, boolean>>;
type InstallChange = Partial<Record<StoreInstallFlag, boolean>> & { readonly Platform?: "darwin" };

export interface StoreRun {
  readonly name: string;
  readonly module: StoreModule;
  readonly about: string;
  readonly spec: string;
  readonly change: AskChange | InstallChange;
  readonly invariants: readonly string[];
  readonly properties: readonly string[];
  readonly expect: "holds" | "breaks";
  readonly fromCode: boolean;
}

export const INSTALL_RULES = [
  "TypeOK",
  "NoInstallBeforeShutdown",
  "ClosedOnlyAsAllowed",
  "NoRestartWithoutClick",
  "SecondLineMatchesCall",
  "FailureIsOnDisk",
] as const;
export const INSTALL_IN_THE_END = ["AlwaysEnds", "FailureReopens"] as const;
export const ASK_RULES = [
  "TypeOK",
  "ReadyOnlyAfterCompleted",
  "EmptyListForgets",
  "KeptDownloadIsReady",
  "FreshListBeforeInstall",
  "NoRestartWithoutClick",
  "ClockOrButton",
] as const;
export const ASK_STEPS = [
  "SilentEndsInButton",
  "ButtonStays",
  "NoRepeatedDownload",
  "WaitLastsAnHour",
  "NotInstalledStays",
] as const;
export const ASK_IN_THE_END = [
  "KeepsAsking",
  "ListedGetsButton",
  "AllowedGetsDownloaded",
  "ClicksInstall",
] as const;

const WORLDS: readonly (readonly [string, AskChange, string])[] = [
  ["", {}, ""],
  ["-step-one-fails", { StepOneFails: true }, ", and the second silent call fails each time"],
  [
    "-step-one-download-fails",
    { StepOneDownloadFails: true },
    ", and the second silent call starts a download that fails each time",
  ],
];

const install = (
  name: string,
  about: string,
  change: InstallChange,
  rule: string,
  expect: StoreRun["expect"] = "breaks",
): StoreRun => {
  const inTheEnd = (INSTALL_IN_THE_END as readonly string[]).includes(rule);
  return {
    name: `install-${name}`,
    module: "StoreInstall",
    about,
    spec: "Spec",
    change,
    invariants: inTheEnd ? [] : [rule],
    properties: inTheEnd ? [rule] : [],
    expect,
    fromCode: false,
  };
};

const ask = (name: string, about: string, change: AskChange, rule: string): StoreRun => {
  const aboutSteps =
    (ASK_STEPS as readonly string[]).includes(rule) ||
    rule === "W_SilentLater" ||
    rule === "W_NoWhileDownloading" ||
    rule === "W_KeptDownloadGoes";
  return {
    name: `ask-${name}`,
    module: "StoreAsk",
    about,
    spec: "Safe",
    change,
    invariants: aboutSteps ? [] : [rule],
    properties: aboutSteps ? [rule] : [],
    expect: "breaks",
    fromCode: false,
  };
};

const askInTheEnd = (
  name: string,
  about: string,
  spec: "SpecClocks" | "SpecAnswers" | "SpecClicks",
  change: AskChange,
  rule: (typeof ASK_IN_THE_END)[number],
  expect: StoreRun["expect"],
): StoreRun => ({
  name: `ask-${name}`,
  module: "StoreAsk",
  about,
  spec,
  change: { CanCalm: spec !== "SpecClocks", ...change },
  invariants: [],
  properties: [rule],
  expect,
  fromCode: expect === "holds",
});

const MAC: InstallChange = { Platform: "darwin", HoldQuitInInstall: false };

const installRuns: readonly StoreRun[] = [
  {
    ...install("rules", "Windows", {}, "TypeOK", "holds"),
    invariants: INSTALL_RULES,
    properties: INSTALL_IN_THE_END,
    fromCode: true,
  },
  {
    ...install("mac-rules", "Mac through the same coordinator", MAC, "TypeOK", "holds"),
    invariants: INSTALL_RULES,
    properties: INSTALL_IN_THE_END,
  },
  install("mac-can-update", "The Mac update reaches the new version", MAC, "W_NewVersionOpens"),
  install(
    "mac-hold",
    "The quit hold of Windows on Mac: the new version never opens",
    { Platform: "darwin" },
    "W_NewVersionOpens",
    "holds",
  ),
  install(
    "accepted-open-files",
    "Accepted: a late install closes the app while its files are open",
    {},
    "NeverClosedWithOpenFiles",
  ),
  install(
    "accepted-young",
    "Accepted: a late install in the first 60 seconds leaves the app closed",
    {},
    "NeverClosedYoung",
  ),
  install(
    "accepted-refused-at-start",
    "Accepted: Windows refused the registration at the start, and a late install comes",
    {},
    "NeverClosedByRefusal",
  ),
  install(
    "break-done-is-failure",
    'The answer "it worked" is treated as a failure',
    { DoneKeepsWaiting: false },
    "ClosedOnlyAsAllowed",
  ),
  install(
    "break-done-is-failure-files",
    "The same break against the rule about open files",
    { DoneKeepsWaiting: false },
    "NoInstallBeforeShutdown",
  ),
  install(
    "break-failed-shutdown",
    "Install after a failed shutdown",
    { FailedShutdownStops: false },
    "NoInstallBeforeShutdown",
  ),
  install(
    "break-registration-refused",
    "Shutdown and install, although Windows refused the registration",
    { RegisterBeforeShutdown: false },
    "ClosedOnlyAsAllowed",
  ),
  install(
    "break-registration-later-start",
    "Registered only in the first start after the limit",
    { RegisterEveryStart: false },
    "ClosedOnlyAsAllowed",
  ),
  install(
    "break-shutdown-failed-no-text",
    '"started" is on disk only before the install call',
    { RecordBeforeShutdown: false },
    "FailureIsOnDisk",
  ),
  install(
    "break-quit-accepted",
    "The app accepts a quit during the install",
    { HoldQuitInInstall: false },
    "ClosedOnlyAsAllowed",
  ),
  install(
    "break-drain",
    "Install before the shutdown is done",
    { DrainFirst: false },
    "NoInstallBeforeShutdown",
  ),
  install("break-sixty", "No wait for 60 seconds", { WaitSixty: false }, "ClosedOnlyAsAllowed"),
  install(
    "break-reopen",
    "The app does not reopen after a failure",
    { ReopenAfterFailure: false },
    "ClosedOnlyAsAllowed",
  ),
  install(
    "break-reopen-in-the-end",
    "The same break against the rule over time",
    { ReopenAfterFailure: false },
    "FailureReopens",
  ),
  install(
    "break-click",
    "The app restarts by itself",
    { ClickNeeded: false },
    "NoRestartWithoutClick",
  ),
  install(
    "break-choice",
    "The app chooses the call again after the shutdown",
    { KeepChoice: false },
    "SecondLineMatchesCall",
  ),
  install("break-started", '"started" is not on disk', { RecordStarted: false }, "FailureIsOnDisk"),
  install("break-limit", "No 10-minute limit", { InstallLimit: false }, "AlwaysEnds"),
  ...[
    "NewVersionOpens",
    "InstallAsked",
    "LateReopens",
    "ClosedThenFailed",
    "WindowCall",
    "ChoiceWrong",
    "DoneWhileOpen",
    "NewAfterLimit",
    "TwoInstalls",
    "Leaving",
  ].map((state) => install(`witness-${state}`, "Reachable", {}, `W_${state}`)),
];

const askRuns: readonly StoreRun[] = [
  ...WORLDS.map(([end, change, about]): StoreRun => ({
    name: `ask-rules${end}`,
    module: "StoreAsk",
    about: `All rules about a state or a step${about}`,
    spec: "Safe",
    change: { CanCalm: true, ...change },
    invariants: ASK_RULES,
    properties: ASK_STEPS,
    expect: "holds",
    fromCode: true,
  })),
  ...WORLDS.flatMap(([end, change, about]) => [
    askInTheEnd(
      `keeps-asking${end}`,
      `Only the app's clocks work${about}`,
      "SpecClocks",
      change,
      "KeepsAsking",
      "holds",
    ),
    askInTheEnd(
      `listed-gets-button${end}`,
      `The Store lists it and Windows allows it${about}`,
      "SpecAnswers",
      change,
      "ListedGetsButton",
      "holds",
    ),
    askInTheEnd(
      `allowed-gets-downloaded${end}`,
      `Windows allows silent downloads, also later${about}`,
      "SpecAnswers",
      change,
      "AllowedGetsDownloaded",
      "holds",
    ),
    askInTheEnd(
      `clicks-install${end}`,
      `The athlete clicks each button${about}`,
      "SpecClicks",
      change,
      "ClicksInstall",
      "holds",
    ),
  ]),
  ask(
    "break-empty-list",
    "The kept download stays after an empty list",
    { EmptyListDrops: false },
    "EmptyListForgets",
  ),
  ask(
    "break-redownload",
    "The kept download stays when Windows must download again",
    { RedownloadDrops: false },
    "ReadyOnlyAfterCompleted",
  ),
  ask(
    "break-redownload-kept",
    "The same break: Download update shows over a kept download",
    { RedownloadDrops: false },
    "KeptDownloadIsReady",
  ),
  ask(
    "break-no-store-button",
    '"No Store" takes Download update away',
    { NoStoreKeepsButton: false },
    "ButtonStays",
  ),
  askInTheEnd(
    "break-no-store-stops",
    '"No Store" never checks again',
    "SpecClocks",
    { NoStoreChecksAgain: false },
    "KeepsAsking",
    "breaks",
  ),
  askInTheEnd(
    "break-silent-later",
    "No silent download when Windows allows it again",
    "SpecAnswers",
    { SilentStartsLater: false },
    "AllowedGetsDownloaded",
    "breaks",
  ),
  ask(
    "break-silent-repeats",
    "A silent download starts again after one that failed",
    { NoRepeat: false },
    "NoRepeatedDownload",
  ),
  ask(
    "break-memory-check",
    "A failed check clears the memory of a failed silent download",
    { MemoryAfterCheck: false },
    "NoRepeatedDownload",
  ),
  ask(
    "break-memory-no-store",
    '"No Store" clears it',
    { MemoryAfterNoStore: false },
    "NoRepeatedDownload",
  ),
  ask(
    "break-memory-no",
    'A "no" in the permission window clears it',
    { MemoryAfterNo: false },
    "NoRepeatedDownload",
  ),
  ask(
    "break-memory-request",
    "A failed download with permission clears it",
    { MemoryAfterRequest: false },
    "NoRepeatedDownload",
  ),
  ask(
    "break-memory-step-one",
    "A failed download from step 1 is not remembered",
    { MemoryOfStepOne: false },
    "NoRepeatedDownload",
  ),
  askInTheEnd(
    "break-skip-forgotten",
    "A failed download forgets that step 1 ran",
    "SpecClicks",
    { StepOneDownloadFails: true, FailedDownloadKeepsSkip: false },
    "ClicksInstall",
    "breaks",
  ),
  ask(
    "break-permission-window",
    "The wait for the permission window never ends",
    { PermissionEnds: false },
    "ClockOrButton",
  ),
  ask(
    "break-check-ends-wait",
    "The 6-hour check ends the wait for the permission window",
    { OwnClock: false },
    "WaitLastsAnHour",
  ),
  ask(
    "break-text",
    'A failed check or a quit takes "The update was not installed" away',
    { KeepText: false },
    "NotInstalledStays",
  ),
  ask(
    "break-done-without-report",
    "The request ends well without a report, and the app waits on",
    { DoneWithoutReport: false },
    "ClockOrButton",
  ),
  ask(
    "break-overall-state",
    "Only the packages are read, and the list is empty",
    { ReadOverallState: false },
    "ReadyOnlyAfterCompleted",
  ),
  askInTheEnd(
    "break-step-one-circle",
    "The second call always downloads again",
    "SpecClicks",
    { SkipStepOneOnce: false },
    "ClicksInstall",
    "breaks",
  ),
  askInTheEnd(
    "break-step-one-fails",
    "The second call fails each time",
    "SpecClicks",
    { StepOneFails: true, SkipAfterFailedStepOne: false },
    "ClicksInstall",
    "breaks",
  ),
  askInTheEnd(
    "break-slow-install-circle",
    "The 10-minute limit keeps the finished download",
    "SpecClicks",
    { DropRecordAfterLimit: false },
    "ClicksInstall",
    "breaks",
  ),
  ask(
    "break-packages",
    'The app reads only "Completed" of the call',
    { ReadPackages: false },
    "ReadyOnlyAfterCompleted",
  ),
  ask(
    "break-ask",
    "No new list after the click",
    { AskAfterClick: false },
    "FreshListBeforeInstall",
  ),
  ask("break-late", "A late answer counts", { IgnoreLate: false }, "FreshListBeforeInstall"),
  ask(
    "break-click",
    "The app restarts by itself after a download",
    { WaitForClick: false },
    "NoRestartWithoutClick",
  ),
  ask(
    "break-mac-limit",
    "The limit works as on Mac: restart required",
    { RetryAfterLimit: false },
    "ClockOrButton",
  ),
  askInTheEnd(
    "break-mac-limit-in-the-end",
    "The same break: no button in the end",
    "SpecAnswers",
    { RetryAfterLimit: false },
    "ListedGetsButton",
    "breaks",
  ),
  ask(
    "break-failed-check",
    "A failed check takes the button away",
    { FailedCheckKeepsButton: false },
    "ButtonStays",
  ),
  ask("break-no-limit", "A download without a limit", { DownloadLimits: false }, "ClockOrButton"),
  ask("break-step-one-limit", "Step 1 without a limit", { StepOneEnds: false }, "ClockOrButton"),
  ask(
    "break-silent",
    "A failed silent download shows nothing",
    { SilentFailGivesButton: false },
    "SilentEndsInButton",
  ),
  ...[
    "Ready",
    "Handover",
    "StepOne",
    "Asking",
    "WaitEnds",
    "SilentFails",
    "StepOneDownloadFailed",
    "LateList",
    "ReadyButOld",
    "CalmListed",
    "BackFailedReady",
    "NotInstalledAvailable",
    "NoStoreWithKeptDownload",
    "SilentLater",
    "NoWhileDownloading",
    "KeptDownloadGoes",
  ].map((state) => ask(`witness-${state}`, "Reachable", { CanCalm: true }, `W_${state}`)),
];

export const STORE_RUNS: readonly StoreRun[] = [...installRuns, ...askRuns];

export const STORE_RULES: readonly string[] = [
  ...new Set([
    ...INSTALL_RULES,
    ...INSTALL_IN_THE_END,
    ...ASK_RULES,
    ...ASK_STEPS,
    ...ASK_IN_THE_END,
  ]),
];
