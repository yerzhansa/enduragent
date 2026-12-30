import { describe, expect, it } from "vitest";
import { waitForOwnPort, type LaunchDiagnostics } from "../scripts/support/desktop-cdp.js";

function launchSaying(...stderr: readonly string[]): () => LaunchDiagnostics {
  let read = 0;
  return () => {
    read = Math.min(read + 1, stderr.length);
    return {
      stdout: "",
      stderr: stderr.slice(0, read).join(""),
      exitCode: null,
      signalCode: null,
    };
  };
}

describe("the debugging port of the app that a test started", () => {
  it("reads each port from the app's own output, also when a line comes in pieces", async () => {
    const readLaunchDiagnostics = launchSaying(
      "Debugger listening on ws://127.0.0.1:50101/9f2c\n",
      "DevTools listening on ws://127.0.0.1:50",
      "202/devtools/browser/4a1b\n",
    );

    await expect(
      waitForOwnPort("DevTools", { timeoutMs: 5_000, readLaunchDiagnostics }),
    ).resolves.toBe(50_202);
    await expect(
      waitForOwnPort("Debugger", { timeoutMs: 5_000, readLaunchDiagnostics }),
    ).resolves.toBe(50_101);
  });

  it("says that the port did not open and shows what Electron said about it", async () => {
    const readLaunchDiagnostics = launchSaying("Cannot start http server for devtools.\n");

    await expect(
      waitForOwnPort("DevTools", { timeoutMs: 60, readLaunchDiagnostics }),
    ).rejects.toThrow(
      /Electron did not open its DevTools port in time[^]*Cannot start http server for devtools\./u,
    );
  });

  it("stops waiting once Electron exits before the port opens", async () => {
    await expect(
      waitForOwnPort("DevTools", {
        timeoutMs: 60_000,
        readLaunchDiagnostics: () => ({
          stdout: "",
          stderr: "dyld: Library not loaded",
          exitCode: 1,
          signalCode: null,
        }),
      }),
    ).rejects.toThrow(
      /Electron exited before it opened its DevTools port[^]*dyld: Library not loaded/u,
    );
  });
});
