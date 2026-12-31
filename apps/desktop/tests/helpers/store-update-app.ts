import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, type ElectronApplication } from "@playwright/test";
import { DESKTOP_SCHEME } from "../../src/main/constants.js";
import { STORE_UPDATE_RECORD_FILE_NAME } from "../../src/main/store-update-record.js";
import type { StoreInMain, StoreQuestion } from "../fixtures/store-updates/store-updates.js";

const desktopRoot = resolve(import.meta.dirname, "../..");
const run = promisify(execFile);
const CLOSE_LIMIT_MS = 10_000;

export interface StoreUpdateBuild {
  readonly root: string;
  remove(): Promise<void>;
}

export async function buildStoreUpdateApp(): Promise<StoreUpdateBuild> {
  const results = join(desktopRoot, "test-results");
  await mkdir(results, { recursive: true });
  const root = await mkdtemp(join(results, "store-update-app-"));
  const remove = () => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  try {
    await fillStoreUpdateApp(root);
  } catch (error) {
    await remove();
    throw error;
  }
  return { root, remove };
}

async function fillStoreUpdateApp(root: string): Promise<void> {
  const manifest = JSON.parse(await readFile(join(desktopRoot, "package.json"), "utf8")) as object;
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ ...manifest, enduragentDesktopRelease: true }),
  );
  for (const part of ["resources", "out/preload", "out/renderer"]) {
    await cp(join(desktopRoot, part), join(root, part), { recursive: true });
  }
  await run(
    process.execPath,
    [
      join(desktopRoot, "node_modules/electron-vite/bin/electron-vite.js"),
      "build",
      "--config",
      join(desktopRoot, "tests/fixtures/store-updates/electron.vite.config.ts"),
    ],
    {
      cwd: desktopRoot,
      env: { ...process.env, STORE_UPDATES_FIXTURE_OUTPUT: join(root, "out/main") },
    },
  );
}

interface MainGlobal {
  readonly storeInMain: StoreInMain;
  ends?: { readonly calls: string[]; readonly menus: unknown[]; exit(code: number): void };
}

export interface AppEnds {
  readonly calls: readonly string[];
  readonly menus: readonly unknown[];
}

export interface StoreInApp {
  answer(question: StoreQuestion, value: unknown): Promise<void>;
  questions(): Promise<readonly StoreQuestion[]>;
  wiring(): Promise<readonly string[]>;
  record(): Promise<unknown>;
  ends(): Promise<AppEnds>;
  quit(): Promise<void>;
  servesItsPage(): Promise<boolean>;
  end(): Promise<void>;
}

export async function takeStore(application: ElectronApplication): Promise<StoreInApp> {
  await application.evaluate(({ app, BrowserWindow }) => {
    const exit = app.exit.bind(app);
    const ends = { calls: [] as string[], menus: [] as unknown[], exit };
    (globalThis as unknown as MainGlobal).ends = ends;
    app.exit = (code) => void ends.calls.push(`exit ${String(code)}`);
    app.relaunch = () => void ends.calls.push("relaunch");
    for (const window of BrowserWindow.getAllWindows()) {
      window.setMenu = (menu) => void ends.menus.push(menu);
    }
  });
  const read = <Part extends "questions" | "wiring" | "recordRoot">(
    part: Part,
  ): Promise<StoreInMain[Part]> =>
    application.evaluate(
      (_electron, name) => (globalThis as unknown as MainGlobal).storeInMain[name],
      part,
    ) as Promise<StoreInMain[Part]>;
  return {
    async answer(question, value) {
      await expect
        .poll(
          () =>
            application.evaluate(
              (_electron, given) => {
                const { waiting } = (globalThis as unknown as MainGlobal).storeInMain;
                const found = waiting.findIndex((entry) => entry.question === given.question);
                if (found === -1) return false;
                waiting.splice(found, 1)[0]?.answer(given.value);
                return true;
              },
              { question, value },
            ),
          { message: `the Store is asked ${question}`, timeout: 40_000 },
        )
        .toBe(true);
    },
    questions: () => read("questions"),
    wiring: () => read("wiring"),
    async record() {
      const root = await read("recordRoot");
      return JSON.parse(
        await readFile(join(root, STORE_UPDATE_RECORD_FILE_NAME), "utf8"),
      ) as unknown;
    },
    ends: () =>
      application.evaluate(() => {
        const { ends } = globalThis as unknown as MainGlobal;
        return { calls: ends?.calls ?? [], menus: ends?.menus ?? [] };
      }),
    quit: () => application.evaluate(({ app }) => app.quit()),
    servesItsPage: () =>
      application.evaluate(
        ({ session }, scheme) => session.defaultSession.protocol.isProtocolHandled(scheme),
        DESKTOP_SCHEME,
      ),
    async end() {
      const closed = application
        .waitForEvent("close", { timeout: CLOSE_LIMIT_MS })
        .catch(() => undefined);
      void application
        .evaluate(() => (globalThis as unknown as MainGlobal).ends?.exit(0))
        .catch(() => undefined);
      await closed;
    },
  };
}
