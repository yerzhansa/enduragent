import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { WINDOWS_STORE_PACKAGE_APPLICATION_ID } from "../windows-store-package-plan.mjs";

const PROBE_ARGUMENT = "--desktop-windows-store-binding-probe";
const PIPE_ARGUMENT = "--desktop-security-control-pipe=";
const REPORT_TIMEOUT_MS = 10_000;
const DO_NOT_SHOW_ERRORS = 2;

const ANSWERS_WITHOUT_STORE_ACCOUNT: Readonly<Record<string, ExpectedAnswers>> = {
  "00000Synthetic.EnduragentCi": {
    canSilentlyDownload: { status: "completed", value: true },
    updates: { status: "failed", hresult: "0x80070002" },
    canceledUpdates: { status: "canceled" },
    cancel: { status: "completed", value: "asked-windows" },
  },
};
const WRONG_UPDATES_REFUSED: StoreBindingAnswer = { status: "failed", hresult: "0x80070057" };
const MODULE_WITHOUT_ANSWER = "0x8000FFFF";
const RESTART_NO_CRASH = 1;
const RESTART_NO_HANG = 2;
const RESTART_NO_REBOOT = 8;
const RESTART_AFTER_UPDATE_ONLY: StoreBindingAnswer = {
  status: "completed",
  value: RESTART_NO_CRASH | RESTART_NO_HANG | RESTART_NO_REBOOT,
};
const LONGEST_ALLOWED_PAUSE_MS = 1_000;

const START_INSTALLED_APP = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager {
  void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint process);
}
[ComImport, Guid("45ba127d-10a8-46ea-8ab7-56ea9078943c")]
class ApplicationActivationManager { }
public static class InstalledApp {
  public static int Run(string app, string arguments) {
    uint id;
    ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(app, arguments, ${DO_NOT_SHOW_ERRORS}, out id);
    using (var process = Process.GetProcessById((int)id)) {
      var handle = process.Handle;
      process.WaitForExit();
      return process.ExitCode;
    }
  }
}
'@
$package = Get-AppxPackage -Name $env:STORE_CHECK_IDENTITY
if ($package.InstallLocation -ne $env:STORE_CHECK_LOCATION) { throw 'another Store package is installed' }
$code = [InstalledApp]::Run("$($package.PackageFamilyName)!$env:STORE_CHECK_APPLICATION", $env:STORE_CHECK_ARGUMENTS)
Write-Output "exit=$code"
`;

interface ExpectedAnswers {
  readonly canSilentlyDownload: StoreBindingAnswer;
  readonly updates: StoreBindingAnswer;
  readonly canceledUpdates: StoreBindingAnswer;
  readonly cancel: StoreBindingAnswer;
}

export interface StoreBindingAnswer {
  readonly status: string;
  readonly value?: unknown;
  readonly hresult?: string;
  readonly answerMs?: number;
  readonly longestPauseMs?: number;
}

export interface StoreBindingReport {
  readonly binding: string;
  readonly reason?: string;
  readonly packageIdentity: boolean;
  readonly idlePauseMs?: number;
  readonly canSilentlyDownload?: StoreBindingAnswer;
  readonly updates?: StoreBindingAnswer;
  readonly canceledUpdates?: StoreBindingAnswer;
  readonly cancel?: StoreBindingAnswer;
  readonly wrongUpdates?: StoreBindingAnswer;
  readonly registerRestart?: StoreBindingAnswer;
  readonly restartFlags?: StoreBindingAnswer;
  readonly unregisterRestart?: StoreBindingAnswer;
}

export type RunCommand = (
  file: string,
  args: readonly string[],
  options: { readonly env: NodeJS.ProcessEnv },
) => Promise<{
  readonly code: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
}>;

function answeredByWindows(
  answer: StoreBindingAnswer | undefined,
  isValue: (value: unknown) => boolean,
): boolean {
  if (answer?.status === "completed") return isValue(answer.value);
  return (
    answer?.status === "failed" &&
    /^0x[0-9A-F]{8}$/u.test(answer.hresult ?? "") &&
    answer.hresult !== MODULE_WITHOUT_ANSWER
  );
}

function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function sameAnswer(answer: StoreBindingAnswer | undefined, expected: StoreBindingAnswer): boolean {
  return (
    answer?.status === expected.status &&
    answer.value === expected.value &&
    answer.hresult === expected.hresult
  );
}

export function validateStoreBindingReport(
  report: StoreBindingReport,
  identityName: string,
): StoreBindingReport {
  const expected = ANSWERS_WITHOUT_STORE_ACCOUNT[identityName];
  const requirements: readonly (readonly [boolean, string])[] = [
    [report.binding === "available", "did not load"],
    [report.packageIdentity === true, "ran without the package identity"],
    [
      answeredByWindows(report.canSilentlyDownload, (value) => typeof value === "boolean") &&
        answeredByWindows(report.updates, isCount),
      "gave no answer from Windows in time",
    ],
    [
      expected === undefined ||
        (sameAnswer(report.canSilentlyDownload, expected.canSilentlyDownload) &&
          sameAnswer(report.updates, expected.updates) &&
          sameAnswer(report.canceledUpdates, expected.canceledUpdates) &&
          sameAnswer(report.cancel, expected.cancel)),
      "gave another answer than Windows gives without a Store account",
    ],
    [
      report.canceledUpdates?.status === "canceled" ||
        answeredByWindows(report.canceledUpdates, isCount),
      "did not end a canceled call",
    ],
    [report.cancel?.status !== "failed", "could not ask Windows to cancel"],
    [
      sameAnswer(report.wrongUpdates, WRONG_UPDATES_REFUSED),
      "did not refuse a wrong list of updates",
    ],
    [
      report.registerRestart?.status === "completed" &&
        report.unregisterRestart?.status === "completed",
      "could not register and remove the restart",
    ],
    [
      sameAnswer(report.restartFlags, RESTART_AFTER_UPDATE_ONLY),
      "did not register the restart for updates only",
    ],
    [
      [
        report.canSilentlyDownload,
        report.updates,
        report.canceledUpdates,
        report.wrongUpdates,
      ].every((answer) => (answer?.longestPauseMs ?? Infinity) <= LONGEST_ALLOWED_PAUSE_MS),
      "stopped the main process for too long",
    ],
  ];
  for (const [met, failure] of requirements) {
    if (!met) throw new Error(`Windows Store module ${failure}: ${JSON.stringify(report)}`);
  }
  return report;
}

export function parsePackageIdentityName(manifest: string): string {
  const name = /<Identity\b[^>]*\sName="([^"]+)"/u.exec(manifest)?.[1];
  if (name === undefined) throw new Error("Store package identity was unreadable");
  return name;
}

async function reportFrom(
  received: Promise<readonly [PromiseSettledResult<string>]>,
  timeoutMs: number,
): Promise<StoreBindingReport> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs);
  });
  try {
    const settled = await Promise.race([received, timeout]);
    if (settled?.[0].status !== "fulfilled") {
      throw new Error("Windows Store module check gave no report");
    }
    return JSON.parse(settled[0].value);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkInstalledStoreBinding(input: {
  readonly executable: string;
  readonly pipeName: string;
  readonly connection: Promise<NodeJS.ReadableStream>;
  readonly run: RunCommand;
  readonly reportTimeoutMs?: number;
}): Promise<StoreBindingReport> {
  const location = dirname(dirname(input.executable));
  const identityName = parsePackageIdentityName(
    await readFile(join(location, "AppxManifest.xml"), "utf8"),
  );
  const received = Promise.allSettled([input.connection.then((pipe) => text(pipe))] as const);
  const { PSModulePath: _powerShell7Modules, ...environment } = process.env;
  const started = await input.run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(START_INSTALLED_APP, "utf16le").toString("base64"),
    ],
    {
      env: {
        ...environment,
        STORE_CHECK_IDENTITY: identityName,
        STORE_CHECK_LOCATION: location,
        STORE_CHECK_APPLICATION: WINDOWS_STORE_PACKAGE_APPLICATION_ID,
        STORE_CHECK_ARGUMENTS: `${PROBE_ARGUMENT} ${PIPE_ARGUMENT}${input.pipeName}`,
      },
    },
  );
  const exitCode = /^exit=(-?\d+)\s*$/mu.exec(started.stdout)?.[1];
  if (exitCode === undefined) {
    process.stderr.write(started.stderr);
    throw new Error("installed Store package did not start");
  }
  if (exitCode !== "0") throw new Error(`Windows Store module check stopped with code ${exitCode}`);
  return validateStoreBindingReport(
    await reportFrom(received, input.reportTimeoutMs ?? REPORT_TIMEOUT_MS),
    identityName,
  );
}
