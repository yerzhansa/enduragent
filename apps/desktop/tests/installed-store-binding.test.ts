import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkInstalledStoreBinding,
  parsePackageIdentityName,
  validateStoreBindingReport,
  type RunCommand,
  type StoreBindingReport,
} from "../scripts/support/installed-store-binding.js";

const manifest =
  '<Package><Identity Name="Synthetic.Enduragent" Version="1.2.3.0" /><Properties /></Package>';
const releaseIdentity = "Synthetic.Enduragent";
const ciIdentity = "00000Synthetic.EnduragentCi";
const storeReport: StoreBindingReport = {
  binding: "available",
  packageIdentity: true,
  canSilentlyDownload: { status: "completed", value: false, longestPauseMs: 6 },
  updates: { status: "completed", value: 0, longestPauseMs: 6 },
  canceledUpdates: { status: "canceled", longestPauseMs: 6 },
  cancel: { status: "completed", value: "asked-windows" },
  wrongUpdates: { status: "failed", hresult: "0x80070057", longestPauseMs: 6 },
  registerRestart: { status: "completed", value: null },
  restartFlags: { status: "completed", value: 11 },
  unregisterRestart: { status: "completed", value: null },
};
const temporaryRoots: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function installed() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "installed-store-binding-")));
  temporaryRoots.push(root);
  await mkdir(join(root, "app"));
  await writeFile(join(root, "AppxManifest.xml"), manifest);
  return { root, executable: join(root, "app", "Enduragent.exe") };
}

async function check(stdout: string, report: string | undefined) {
  const { root, executable } = await installed();
  const pipe = new PassThrough();
  const run = vi.fn<RunCommand>(async () => {
    if (report !== undefined) pipe.end(report);
    return { code: 0, signal: null, stdout, stderr: "" };
  });
  const checked = checkInstalledStoreBinding({
    executable,
    pipeName: String.raw`\\.\pipe\synthetic`,
    connection: Promise.resolve(pipe),
    run,
    reportTimeoutMs: 20,
  });
  return { root, run, checked };
}

describe("installed Windows Store module check", () => {
  it("starts the installed package by its identity and returns the report", async () => {
    vi.stubEnv("PSModulePath", "synthetic PowerShell 7 modules");
    const { root, run, checked } = await check("exit=0\r\n", JSON.stringify(storeReport));
    await expect(checked).resolves.toEqual(storeReport);
    const [file, , options] = run.mock.calls[0] ?? [];
    expect(file).toBe("powershell.exe");
    expect(options?.env).toMatchObject({
      STORE_CHECK_IDENTITY: "Synthetic.Enduragent",
      STORE_CHECK_LOCATION: root,
      STORE_CHECK_APPLICATION: "Enduragent",
      STORE_CHECK_ARGUMENTS: String.raw`--desktop-windows-store-binding-probe --desktop-security-control-pipe=\\.\pipe\synthetic`,
    });
    expect(options?.env).not.toHaveProperty("PSModulePath");
  });

  it.each([
    ["the package did not start", "", undefined, "did not start"],
    ["the app crashed", "exit=-1073741819\r\n", undefined, "stopped with code -1073741819"],
    ["the app reported nothing", "exit=0\r\n", undefined, "gave no report"],
    [
      "the module is missing",
      "exit=0\r\n",
      '{"binding":"not-available","reason":"missing","packageIdentity":true}',
      'did not load: {"binding":"not-available","reason":"missing"',
    ],
  ])("fails when %s", async (_label, stdout, report, message) => {
    const { checked } = await check(stdout, report);
    await expect(checked).rejects.toThrow(message);
  });

  it("reads the identity from the package manifest", () => {
    expect(parsePackageIdentityName(manifest)).toBe("Synthetic.Enduragent");
    expect(() => parsePackageIdentityName("<Package />")).toThrow("identity was unreadable");
  });
});

describe("Windows Store module report", () => {
  it("accepts any answer that Windows gave a release package", () => {
    for (const report of [
      storeReport,
      { ...storeReport, updates: { status: "failed", hresult: "0x80070525", longestPauseMs: 6 } },
      { ...storeReport, canceledUpdates: { status: "completed", value: 1, longestPauseMs: 1_000 } },
    ]) {
      expect(validateStoreBindingReport(report, releaseIdentity)).toBe(report);
    }
  });

  it("accepts only the known answers for the CI package", () => {
    const known = {
      ...storeReport,
      canSilentlyDownload: { status: "completed", value: true, answerMs: 90, longestPauseMs: 6 },
      updates: { status: "failed", hresult: "0x80070002", answerMs: 90, longestPauseMs: 6 },
    };
    expect(validateStoreBindingReport(known, ciIdentity)).toBe(known);
    for (const change of [
      { updates: { status: "completed", value: 0 } },
      { updates: { status: "failed", hresult: "0x803F6101" } },
      { canSilentlyDownload: { status: "completed", value: false } },
      { canceledUpdates: { status: "failed", hresult: "0x80070002" } },
      { cancel: { status: "completed", value: "ended-without-windows" } },
      { cancel: undefined },
    ]) {
      expect(() => validateStoreBindingReport({ ...known, ...change }, ciIdentity)).toThrow(
        "gave another answer",
      );
    }
  });

  it.each([
    ["is broken", { binding: "not-available", reason: "load-failed" }, "did not load"],
    ["has no identity", { packageIdentity: false }, "without the package identity"],
    ["is silent", { updates: { status: "timed-out" } }, "no answer from Windows in time"],
    [
      "never started a call",
      { updates: { status: "failed", hresult: "0x8000FFFF" } },
      "no answer from Windows in time",
    ],
    [
      "never started a call to cancel",
      { canceledUpdates: { status: "failed", hresult: "0x8000FFFF" } },
      "end a canceled call",
    ],
    [
      "is refused a cancel",
      { cancel: { status: "failed", hresult: "0x80004005" } },
      "could not ask Windows to cancel",
    ],
    [
      "downloads a wrong list of updates",
      { wrongUpdates: { status: "completed", value: "completed" } },
      "did not refuse a wrong list of updates",
    ],
    [
      "has a broken download call",
      { wrongUpdates: { status: "failed", hresult: "0x8000FFFF" } },
      "did not refuse a wrong list of updates",
    ],
    ["hangs after a cancel", { canceledUpdates: { status: "timed-out" } }, "end a canceled call"],
    [
      "cannot register a restart",
      { registerRestart: { status: "failed", hresult: "0x80004005" } },
      "register and remove the restart",
    ],
    [
      "registers the restart for every reason",
      { restartFlags: { status: "completed", value: 0 } },
      "did not register the restart for updates only",
    ],
    [
      "registers the restart for no update",
      { restartFlags: { status: "completed", value: 15 } },
      "did not register the restart for updates only",
    ],
    [
      "does not say how the restart is registered",
      { restartFlags: undefined },
      "did not register the restart for updates only",
    ],
  ])("rejects a module that %s", (_label, change, message) => {
    expect(() =>
      validateStoreBindingReport({ ...storeReport, ...change }, releaseIdentity),
    ).toThrow(message);
  });

  it.each(["canSilentlyDownload", "updates", "canceledUpdates", "wrongUpdates"] as const)(
    "rejects a main process that stood still during %s, or was not watched",
    (name) => {
      for (const longestPauseMs of [1_001, undefined]) {
        const report = { ...storeReport, [name]: { ...storeReport[name], longestPauseMs } };
        expect(() => validateStoreBindingReport(report, releaseIdentity)).toThrow(
          "stopped the main process for too long",
        );
      }
    },
  );
});
