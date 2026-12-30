import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { resolveElectronBinary } from "../../scripts/electron-binary.js";
import {
  connectCdp,
  waitForOwnPort,
  waitForPage,
  type LaunchDiagnostics,
} from "../../scripts/support/desktop-cdp.js";
import { desktopFixtureLaunchArgs } from "../helpers/desktop-fixture-launch-args.js";
import { processAlive } from "../helpers/desktop-fixture.js";
import { guardedEnvironment } from "../helpers/network-guard.js";
import { test } from "../helpers/network-guarded-test.js";

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const repoRoot = resolve(desktopRoot, "../..");
const TOKEN = "desktop-epipe-orphan-regression-token-01234";

async function waitForMainDebuggerUrl(port: number, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let lastProbeError: unknown;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) {
        const entries = (await response.json()) as readonly {
          readonly webSocketDebuggerUrl?: unknown;
        }[];
        const target = entries.find((entry) => typeof entry.webSocketDebuggerUrl === "string");
        if (target !== undefined) return target.webSocketDebuggerUrl as string;
      }
    } catch (error) {
      lastProbeError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
  }
  throw new Error("timed out waiting for Electron main inspector", { cause: lastProbeError });
}

function forceKillIfAlive(pid: number): void {
  if (pid <= 0 || !processAlive(pid)) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ESRCH") throw error;
  }
}

async function waitForProcessExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!processAlive(pid)) return true;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
  }
  return !processAlive(pid);
}

test.describe("desktop main stdio resilience and fixture process cleanup", () => {
  test.describe.configure({ timeout: 60_000 });

  test("ignores EPIPE on closed stdout and stderr pipes without uncaught main-process exceptions", async ({
    networkGuard,
  }) => {
    const scratch = await mkdtemp(join(tmpdir(), "eap-epipe-test-"));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ENDURAGENT_HOME: join(scratch, "h"),
      ENDURAGENT_ACCEPTANCE_HIDDEN: "1",
      ENDURAGENT_STARTUP_TRACE: "1",
      ENDURAGENT_ACCEPTANCE_CREDENTIAL_BACKEND: "memory",
      ENDURAGENT_DISPOSABLE_SAFE_STORAGE_CONTEXT: "1",
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(
      resolveElectronBinary(),
      [
        ...networkGuard.nodeArguments,
        "--inspect=0",
        desktopRoot,
        ...desktopFixtureLaunchArgs(process.platform, process.env.CI),
        "--remote-debugging-port=0",
        `--user-data-dir=${join(scratch, "u")}`,
        ...networkGuard.arguments,
      ],
      {
        env: guardedEnvironment(networkGuard, env),
        stdio: ["pipe", "pipe", "pipe"],
      },
    );

    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const readLaunchDiagnostics = (): LaunchDiagnostics => ({
      stdout: "",
      stderr,
      exitCode: child.exitCode,
      signalCode: child.signalCode,
    });
    let mainCdp: Awaited<ReturnType<typeof connectCdp>> | undefined;
    try {
      const mainDeadline = Date.now() + 25_000;
      const inspectPort = await waitForOwnPort("Debugger", {
        timeoutMs: 25_000,
        readLaunchDiagnostics,
      });
      const wsUrl = await waitForMainDebuggerUrl(
        inspectPort,
        Math.max(1, mainDeadline - Date.now()),
      );
      const pageDeadline = Date.now() + 25_000;
      const cdpPort = await waitForOwnPort("DevTools", {
        timeoutMs: 25_000,
        readLaunchDiagnostics,
      });
      await waitForPage(cdpPort, { timeoutMs: Math.max(1, pageDeadline - Date.now()) });
      mainCdp = await connectCdp(wsUrl, () => {});
      await mainCdp.call("Runtime.enable");
      await mainCdp.call("Runtime.evaluate", {
        expression: `(() => {
          globalThis.__capturedUncaught = [];
          process.on("uncaughtException", (error) => {
            globalThis.__capturedUncaught.push({
              code: error?.code ?? null,
              message: error?.message ?? String(error),
            });
          });
        })()`,
      });

      child.stderr.destroy();
      child.stdout.destroy();
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));

      await mainCdp.call("Runtime.evaluate", {
        awaitPromise: true,
        expression: `(async () => {
          const settle = () => new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
          console.error("Error occurred in handler for 'desktop:test': Error: simulated rejection");
          await settle();
          console.log("stdout write after pipe closed");
          await settle();
          process.stderr.write("direct stderr write after pipe closed\\n");
          await settle();
          process.stdout.write("direct stdout write after pipe closed\\n");
          await settle();
        })()`,
      });

      const captured = await mainCdp.call("Runtime.evaluate", {
        expression: `JSON.stringify(globalThis.__capturedUncaught)`,
        returnByValue: true,
      });
      const report = (captured.result as { readonly value?: unknown } | undefined)?.value;
      expect(typeof report, "the main process should report what it caught").toBe("string");
      const uncaught = JSON.parse(String(report)) as readonly {
        readonly code: string | null;
        readonly message: string;
      }[];

      expect(
        uncaught,
        "broken stdout/stderr pipes must not raise uncaught main exceptions",
      ).toEqual([]);
    } finally {
      mainCdp?.socket.close();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
      }
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  });

  for (const termination of ["SIGTERM", "SIGKILL", "process.exit"] as const) {
    test(`exits spawned Electron fixture when parent process dies with ${termination}`, async () => {
      const exitAfterReady =
        termination === "process.exit"
          ? `setTimeout(() => process.exit(1), 150);`
          : `await new Promise(() => {});`;
      const helperScript = `
        import { launchDesktopFixture } from ${JSON.stringify(join(desktopRoot, "tests/helpers/desktop-fixture.ts"))};
        const fixture = await launchDesktopFixture({
          script: { onRequest: () => [JSON.stringify({})] },
          token: ${JSON.stringify(TOKEN)},
          width: 800,
          height: 600,
          colorScheme: "dark",
          reducedMotion: true,
          hidden: true,
          inspectMain: true,
        });
        const electronPid = await fixture.evaluateMain("return process.pid;");
        process.stdout.write("ELECTRON_PID=" + electronPid + "\\n");
        process.stdout.write("SCRATCH_ROOT=" + fixture.paths.userData.replace(/\\/u$/, "") + "\\n");
        ${exitAfterReady}
      `;
      const worker = spawn(process.execPath, ["--import", "tsx", "-e", helperScript], {
        cwd: repoRoot,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let electronPid = 0;
      let scratchRoot = "";
      let stderrOutput = "";
      try {
        await new Promise<void>((resolveReady, rejectReady) => {
          const timer = setTimeout(
            () => rejectReady(new Error(`fixture worker did not become ready: ${stderrOutput}`)),
            45_000,
          );
          worker.stdout.on("data", (chunk) => {
            for (const line of String(chunk).split("\n")) {
              if (line.startsWith("ELECTRON_PID=")) electronPid = Number(line.slice(13));
              if (line.startsWith("SCRATCH_ROOT=")) {
                scratchRoot = line.slice(13).trim();
                if (electronPid > 0 && scratchRoot !== "") {
                  clearTimeout(timer);
                  resolveReady();
                }
              }
            }
          });
          worker.stderr.on("data", (chunk) => {
            stderrOutput += String(chunk);
          });
          worker.once("exit", (code, signal) => {
            clearTimeout(timer);
            rejectReady(
              new Error(`fixture worker exited early (${code}/${signal}): ${stderrOutput}`),
            );
          });
        });

        expect(processAlive(electronPid)).toBe(true);
        if (termination !== "process.exit") {
          worker.kill(termination);
        }
        await new Promise<void>((resolveExit) => {
          if (worker.exitCode !== null || worker.signalCode !== null) {
            resolveExit();
            return;
          }
          worker.once("exit", () => resolveExit());
        });

        const exited = await waitForProcessExit(electronPid, 5_000);
        expect(
          exited,
          `Electron fixture PID ${electronPid} remained orphaned after parent ${termination}`,
        ).toBe(true);
        if (termination !== "SIGKILL") {
          expect(existsSync(scratchRoot), `scratch root should be cleaned on ${termination}`).toBe(
            false,
          );
        }
      } finally {
        if (worker.exitCode === null && worker.signalCode === null) {
          worker.kill("SIGKILL");
          await new Promise<void>((resolveExit) => worker.once("exit", () => resolveExit()));
        }
        forceKillIfAlive(electronPid);
        if (scratchRoot !== "") {
          await rm(scratchRoot, { recursive: true, force: true }).catch(() => {});
        }
      }
    });
  }
});
