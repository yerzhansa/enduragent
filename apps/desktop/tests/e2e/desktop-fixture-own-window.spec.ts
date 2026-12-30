import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { resolveElectronBinary } from "../../scripts/electron-binary.js";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";

const desktopRoot = resolve(import.meta.dirname, "../..");
const launcher = join(import.meta.dirname, "fixtures/port-taken-launcher.ts");

function launch(executable?: string): Promise<RunningDesktopFixture> {
  return launchDesktopFixture({
    script: { onRequest: () => [JSON.stringify({})] },
    token: "o".repeat(43),
    width: 800,
    height: 600,
    colorScheme: "light",
    reducedMotion: true,
    hidden: true,
    inspectMain: true,
    ...(executable === undefined ? {} : { executable }),
  });
}

function inspectorPort(fixture: RunningDesktopFixture): number {
  const port = /Debugger listening on ws:\/\/127\.0\.0\.1:(\d+)\//u.exec(
    fixture.readCapturedSurface("stderr"),
  )?.[1];
  if (port === undefined) throw new TypeError("the other app did not name its inspector port");
  return Number(port);
}

test("a test drives its own app when another app takes the debugging ports first", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "own-window-"));
  const apps: RunningDesktopFixture[] = [];
  try {
    const other = await launch();
    apps.push(other);
    await other.evaluate("window.drivenBy = 'the other test';");
    await other.evaluateMain("globalThis.drivenBy = 'the other test';");

    const executable = join(scratch, "electron");
    const taken = JSON.stringify({
      "--remote-debugging-port": Number(new URL(other.remoteDebuggingUrl).port),
      "--inspect": inspectorPort(other),
    });
    const words = [process.execPath, launcher, resolveElectronBinary(), desktopRoot, taken];
    await writeFile(
      executable,
      `#!/bin/sh\nexec ${words.map((word) => `'${word}'`).join(" ")} "$@"\n`,
    );
    await chmod(executable, 0o700);
    const own = await launch(executable);
    apps.push(own);

    expect(
      {
        window: await own.evaluate("return window.drivenBy ?? 'this test';"),
        mainProcess: await own.evaluateMain("return globalThis.drivenBy ?? 'this test';"),
      },
      "the test must reach the app that it started itself",
    ).toEqual({ window: "this test", mainProcess: "this test" });

    for (const app of apps.splice(0).reverse()) await app.close();
  } finally {
    await Promise.allSettled(apps.map((app) => app.close()));
    await rm(scratch, { recursive: true, force: true });
  }
});
