import { expect, type Page } from "@playwright/test";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  buildStoreUpdateApp,
  takeStore,
  type StoreInApp,
  type StoreUpdateBuild,
} from "../helpers/store-update-app.js";
import { openUpdateSettings, type UpdatePlaces } from "../helpers/synthetic-update.js";
import {
  startWorker,
  usageEventsEnv,
  type WorkerRecorder,
} from "../helpers/usage-events-worker.js";

const VERSION = "1998.7.7";
const EMPTY = { packages: [], handle: "empty" };
const UPDATE = {
  packages: [
    { packageFamilyName: "Synthetic.App", packageVersion: `${VERSION}.0`, mandatory: false },
  ],
  handle: "update",
};
const FIRST_LINE = "Restarting to install the update";
const SECOND_LINE = "This can take a few minutes, and Windows may ask you to confirm.";
const OPENED = ["update messages on", "controller starts"];
const CLOSED = [...OPENED, "update messages off", "controller closes"];

let build: StoreUpdateBuild | undefined;
let worker: WorkerRecorder;

const test = realCoachAppTest({
  timezone: "UTC",
  reply: () => "synthetic",
  appEndIsFake: true,
  launch: () => ({ environment: usageEventsEnv(worker), nodeArguments: [], appRoot: build?.root }),
}).extend<{ store: StoreInApp }>({
  store: async ({ app }, use) => {
    const store = await takeStore(app.application);
    try {
      await use(store);
    } finally {
      await store.end();
    }
  },
});

test.describe.configure({ mode: "default" });

test.beforeAll(async () => {
  worker = await startWorker();
  build = await buildStoreUpdateApp();
});

test.afterAll(async () => {
  await worker.close();
  await build?.remove();
});

const ended = (state: string) => ({
  overallState: state,
  packages: [{ packageFamilyName: "Synthetic.App", state }],
});

async function toDownloaded(page: Page, store: StoreInApp): Promise<UpdatePlaces> {
  await store.answer("getUpdates", UPDATE);
  await store.answer("canSilentlyDownload", false);
  const places = await openUpdateSettings(page);
  await expect(places.button).toHaveText("Download update");
  await places.button.click();
  await store.answer("getUpdates", UPDATE);
  await store.answer("requestDownload", ended("completed"));
  await expect(places.button).toHaveText("Restart to update");
  return places;
}

async function expectOnlyTheInstall(page: Page, lines: readonly string[]): Promise<void> {
  await expect(page.getByText(FIRST_LINE)).toBeFocused();
  const text = await page.evaluate(() => document.body.innerText);
  expect(text.split("\n").filter((line) => line !== "")).toEqual(lines);
}

async function expectKeptOpen(
  page: Page,
  store: StoreInApp,
  lines: readonly string[],
): Promise<void> {
  await expectOnlyTheInstall(page, lines);
  expect(await store.wiring()).toEqual(CLOSED);
  expect(await store.servesItsPage()).toBe(true);
  await page.reload();
  await expectOnlyTheInstall(page, lines);
  await store.quit();
  await store.quit();
  expect(await store.ends()).toEqual({ calls: [], menus: [null] });
  expect(await store.record()).toMatchObject({ downloaded: true, install: "started" });
}

for (const [name, state, install] of [
  ["Windows could not install it", "other-error", "failed"],
  ["the athlete said no to Windows", "canceled", "declined"],
] as const) {
  test(`Restart to update installs after the shutdown, and the app opens again when ${name}`, async ({
    app,
    store,
  }) => {
    const { page } = app;
    const { button } = await toDownloaded(page, store);
    await button.click();
    await store.answer("getUpdates", UPDATE);
    await store.answer("canSilentlyDownload", false);
    await expect.poll(store.questions).toContain("requestDownloadAndInstall");
    await expectKeptOpen(page, store, [FIRST_LINE, SECOND_LINE]);

    await store.answer("requestDownloadAndInstall", ended(state));
    await expect.poll(store.ends).toEqual({ calls: ["relaunch", "exit 1"], menus: [null] });
    expect(await store.record()).toMatchObject({ downloaded: true, install });
  });
}

test("Restart to update installs after the shutdown, and the app waits for Windows when it worked", async ({
  app,
  store,
}) => {
  const { page } = app;
  const { sidebar } = await toDownloaded(page, store);
  await sidebar.click();
  await store.answer("getUpdates", UPDATE);
  await store.answer("canSilentlyDownload", true);
  await store.answer("trySilentDownload", ended("completed"));
  await expect.poll(store.questions).toContain("trySilentDownloadAndInstall");
  await expectKeptOpen(page, store, [FIRST_LINE]);

  await store.answer("trySilentDownloadAndInstall", ended("completed"));
  await expectKeptOpen(page, store, [FIRST_LINE]);
});

test("a normal quit installs nothing and closes what the page needs", async ({ app, store }) => {
  await toDownloaded(app.page, store);
  expect(await store.wiring()).toEqual(OPENED);
  expect(await store.servesItsPage()).toBe(true);
  const asked = await store.questions();
  await store.quit();
  await expect.poll(store.ends).toEqual({ calls: ["exit 0"], menus: [] });
  expect(await store.wiring()).toEqual([...CLOSED, "connection off"]);
  expect(await store.servesItsPage()).toBe(false);
  expect(await store.questions()).toEqual(asked);
});

test("a check by the app and a check after a click are counted apart", async ({ app, store }) => {
  const before = worker.captured.length;
  const checks = () =>
    worker.captured
      .slice(before)
      .filter(({ event }) => event === "update_check_finished")
      .map(({ properties }) => `${String(properties.trigger)} ${String(properties.result)}`);
  await store.answer("getUpdates", EMPTY);
  await expect.poll(checks).toEqual(["auto current"]);
  const { button } = await openUpdateSettings(app.page);
  await button.click();
  await store.answer("getUpdates", EMPTY);
  await expect.poll(checks).toEqual(["auto current", "manual current"]);
});
