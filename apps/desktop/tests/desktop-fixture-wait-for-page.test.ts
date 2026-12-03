import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { waitForPage } from "../scripts/support/desktop-cdp.js";

describe("Desktop renderer discovery", () => {
  const servers: ReturnType<typeof createServer>[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => (error === undefined ? resolveClose() : rejectClose(error)));
      });
    }
  });

  it("honors the overall deadline when a debugging probe never responds", async () => {
    const server = createServer(() => undefined);
    servers.push(server);
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen({ host: "127.0.0.1", port: 0 }, resolveListen);
    });
    const address = server.address();
    if (address === null || typeof address === "string") throw new TypeError();

    const started = performance.now();
    await expect(waitForPage(address.port, { timeoutMs: 150, probeTimeoutMs: 25 })).rejects.toThrow(
      "timed out waiting for the desktop renderer",
    );
    expect(performance.now() - started).toBeLessThan(750);
  });

  async function listen(server: ReturnType<typeof createServer>): Promise<number> {
    servers.push(server);
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen({ host: "127.0.0.1", port: 0 }, resolveListen);
    });
    const address = server.address();
    if (address === null || typeof address === "string") throw new TypeError();
    return address.port;
  }

  it("includes the current output tails at timeout while Electron is still running", async () => {
    let stdout = "before launch";
    let stderr = "before launch";
    const port = await listen(
      createServer((_request, response) => {
        stdout = `discarded stdout${"o".repeat(4096)}`;
        stderr = `discarded stderr${"e".repeat(4096)}`;
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end("[]");
      }),
    );
    const readLaunchDiagnostics = vi.fn(() => ({
      stdout,
      stderr,
      exitCode: null,
      signalCode: null,
    }));

    await expect(waitForPage(port, { timeoutMs: 150, readLaunchDiagnostics })).rejects.toThrow(
      [
        "timed out waiting for the desktop renderer",
        "Electron exit code: null; signal: null",
        `Electron stdout (last 4096 characters):\n${"o".repeat(4096)}`,
        `Electron stderr (last 4096 characters):\n${"e".repeat(4096)}`,
      ].join("\n"),
    );
  });

  it.each([
    { exitCode: 1, signalCode: null },
    { exitCode: null, signalCode: "SIGABRT" },
  ] satisfies { exitCode: number | null; signalCode: NodeJS.Signals | null }[])(
    "stops waiting once Electron exits with $exitCode/$signalCode and shows its last output",
    async ({ exitCode, signalCode }) => {
      const port = await listen(
        createServer((_request, response) => {
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end("[]");
        }),
      );
      let exited = false;
      let stderr = "";
      const readLaunchDiagnostics = vi.fn(() => {
        if (exited) stderr = "dyld: Library not loaded";
        exited = true;
        return {
          stdout: "",
          stderr,
          exitCode,
          signalCode,
        };
      });

      const started = performance.now();
      await expect(waitForPage(port, { timeoutMs: 20_000, readLaunchDiagnostics })).rejects.toThrow(
        [
          "Electron exited before the desktop renderer was ready",
          `Electron exit code: ${exitCode}; signal: ${signalCode}`,
          "Electron stdout (last 4096 characters):\n",
          "Electron stderr (last 4096 characters):\ndyld: Library not loaded",
        ].join("\n"),
      );
      expect(performance.now() - started).toBeLessThan(2_000);
    },
  );

  it("stops waiting once Electron exits before its debugging port opens", async () => {
    const closedServer = createServer();
    const port = await listen(closedServer);
    servers.splice(servers.indexOf(closedServer), 1);
    await new Promise<void>((resolveClose, rejectClose) => {
      closedServer.close((error) => (error === undefined ? resolveClose() : rejectClose(error)));
    });
    const readLaunchDiagnostics = vi.fn(() => ({
      stdout: "",
      stderr: "dyld: Library not loaded",
      exitCode: null,
      signalCode: "SIGABRT" as const,
    }));

    const started = performance.now();
    await expect(waitForPage(port, { timeoutMs: 20_000, readLaunchDiagnostics })).rejects.toThrow(
      [
        "Electron exited before the desktop renderer was ready",
        "Electron exit code: null; signal: SIGABRT",
        "Electron stdout (last 4096 characters):\n",
        "Electron stderr (last 4096 characters):\ndyld: Library not loaded",
      ].join("\n"),
    );
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
