import { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  applicationExitIsClean,
  installQuitControl,
  LOGIN_CHECK_QUIT_FRAME,
  observeApplicationExit,
  packagedProcessIds,
  remainingPackagedProcesses,
  runLoginCheckStartup,
} from "../scripts/support/packaged-login-check/process-safety.js";

const bundleRoot = "/tmp/Enduragent Login Check.app";
const mainExecutable = `${bundleRoot}/Contents/MacOS/Enduragent Login Check`;
const crashHandler = `${bundleRoot}/Contents/Frameworks/Helpers/chrome_crashpad_handler`;

function scan(stdout: string, overrides: { code?: number | null; stderr?: string } = {}) {
  return { code: 1, stderr: "", stdout, ...overrides };
}

describe("packaged application exit", () => {
  it("accepts only an exit with code zero and no signal", async () => {
    const child = new ChildProcess();
    const exit = observeApplicationExit(child);
    child.emit("exit", 0, null);
    expect(applicationExitIsClean(await exit)).toBe(true);

    expect(applicationExitIsClean({ state: "exited", code: 1, signal: null })).toBe(false);
    expect(applicationExitIsClean({ state: "exited", code: null, signal: "SIGTERM" })).toBe(false);
  });

  it("reports a process that could not start as unclean", async () => {
    const child = new ChildProcess();
    const exit = observeApplicationExit(child);
    const error = new Error("spawn failed");
    child.emit("error", error);
    expect(await exit).toEqual({ state: "failed", error });
    expect(applicationExitIsClean(await exit)).toBe(false);
  });
});

describe("packaged application startup", () => {
  it("registers an exact, fragmented stdin quit frame before production startup", async () => {
    const input = new PassThrough();
    const quit = vi.fn();
    const report = vi.fn();
    const exit = vi.fn();
    const importProduction = vi.fn(async () => {
      expect(input.listenerCount("data")).toBeGreaterThan(0);
      expect(input.listenerCount("end")).toBeGreaterThan(0);
    });
    await runLoginCheckStartup({
      input,
      beforeImport: vi.fn(),
      importProduction,
      quit,
      report,
      exit,
    });
    expect(importProduction).toHaveBeenCalledOnce();

    input.write(LOGIN_CHECK_QUIT_FRAME.slice(0, 7));
    expect(quit).not.toHaveBeenCalled();
    const ended = new Promise<void>((resolve) => input.once("end", resolve));
    input.end(LOGIN_CHECK_QUIT_FRAME.slice(7));
    await ended;
    expect(quit).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it.each(["", "quit\n", `${LOGIN_CHECK_QUIT_FRAME}again\n`])(
    "ignores the stdin command %j",
    async (command) => {
      const input = new PassThrough();
      const quit = vi.fn();
      installQuitControl(input, quit);
      const ended = new Promise<void>((resolve) => input.once("end", resolve));
      input.end(command);
      await ended;
      expect(quit).not.toHaveBeenCalled();
    },
  );

  it("reports a failed production startup and exits with code one", async () => {
    const report = vi.fn();
    const exit = vi.fn();
    await runLoginCheckStartup({
      input: new PassThrough(),
      beforeImport: vi.fn(),
      importProduction: async () => Promise.reject(new Error("no such module")),
      quit: vi.fn(),
      report,
      exit,
    });
    expect(report).toHaveBeenCalledExactlyOnceWith(
      "packaged login check could not start the app: Error: no such module",
    );
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe("packaged process scan", () => {
  it("names every process that runs from the test package", () => {
    const output = `p123\0\nftxt\0n${mainExecutable}\0\nftxt\0n${bundleRoot}/Contents/a.dylib\0\np456\0\nftxt\0n${crashHandler}\0\n`;
    expect(packagedProcessIds(scan(output), bundleRoot)).toEqual([123, 456]);
    expect(packagedProcessIds(scan(output, { code: 0 }), bundleRoot)).toEqual([123, 456]);
    expect(packagedProcessIds(scan(""), bundleRoot)).toEqual([]);
  });

  it.each([
    ["a failed scan", scan("", { code: 2 })],
    ["a scan stopped by a signal", scan("", { code: null })],
    ["a diagnostic", scan("", { stderr: "lsof: diagnostic\n" })],
    ["success without a process", scan("", { code: 0 })],
    ["a path outside the package", scan("p123\0\nftxt\0n/usr/bin/other\0\n")],
    ["a package with a longer name", scan(`p123\0\nftxt\0n${bundleRoot}.old/main\0\n`)],
    ["a path without a process", scan(`ftxt\0n${mainExecutable}\0\n`)],
  ])("refuses %s", (_case, result) => {
    expect(() => packagedProcessIds(result, bundleRoot)).toThrow("packaged process scan");
  });

  async function remaining(scans: readonly (readonly number[])[]) {
    const pending = [...scans];
    const scanOnce = vi.fn(async () => pending.shift() ?? []);
    const found = await remainingPackagedProcesses({
      scan: scanOnce,
      wait: async () => undefined,
      attempts: scans.length,
    });
    return { found, scans: scanOnce.mock.calls.length };
  }

  it("reports no leftover process only after three clear scans in a row", async () => {
    expect(await remaining([[], [], [], [7]])).toEqual({ found: [], scans: 3 });
    expect(await remaining([[7], [], [], [7], [], [], []])).toEqual({ found: [], scans: 7 });
    expect(await remaining([[], [], [7], [], []])).toEqual({ found: [7], scans: 5 });
    expect(await remaining([[7, 8], [7], [7]])).toEqual({ found: [7], scans: 3 });
    await expect(remaining([[], []])).rejects.toThrow("did not finish");
  });
});
