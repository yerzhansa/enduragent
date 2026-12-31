import { expect, type Locator } from "@playwright/test";
import type { PreloadUpdateState } from "../../src/preload/update-state.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  openUpdateSettings,
  syntheticUpdate,
  type SyntheticUpdate,
  type UpdatePlaces,
  type UpdateRequest,
} from "../helpers/synthetic-update.js";

const test = realCoachAppTest({ timezone: "UTC", reply: () => "You rode easy." });

const MB = 1_048_576;
const NO_SPEED = {
  percent: 40,
  transferredBytes: Math.round(74.4 * MB),
  totalBytes: 186 * MB,
  bytesPerSecond: 0,
} as const;
const PROGRESS = { ...NO_SPEED, bytesPerSecond: Math.round(5.2 * MB) } as const;
const version = "0.18.0";

interface Shown {
  readonly text: string;
  readonly off?: true;
}

interface Row {
  readonly row: string;
  readonly state: PreloadUpdateState;
  readonly sidebar: Shown | null;
  readonly text: string;
  readonly button: Shown | null;
}

const DOWNLOAD: Shown = { text: "Download update" };
const DOWNLOAD_OFF: Shown = { text: "Download update", off: true };
const DOWNLOADING: Shown = { text: "Downloading…", off: true };
const RESTART: Shown = { text: "Restart to update" };
const RESTARTING: Shown = { text: "Restarting…", off: true };
const TRY_AGAIN: Shown = { text: "Try update again" };
const CHECK: Shown = { text: "Check for updates" };

const CHECK_ROWS: readonly Row[] = [
  {
    row: "1 not checked yet",
    state: { status: "idle" },
    sidebar: null,
    text: "Check for updates",
    button: CHECK,
  },
  {
    row: "3 checking",
    state: { status: "checking" },
    sidebar: null,
    text: "Checking for updates",
    button: { text: "Checking…", off: true },
  },
  {
    row: "2 no update",
    state: { status: "current" },
    sidebar: null,
    text: "Enduragent is up to date",
    button: CHECK,
  },
  {
    row: "16 check failed",
    state: { status: "failed", stage: "check" },
    sidebar: null,
    text: "Update check failed. Try again",
    button: TRY_AGAIN,
  },
  {
    row: "19 the Store cannot be asked",
    state: { status: "store-managed" },
    sidebar: null,
    text: "The Microsoft Store updates Enduragent",
    button: null,
  },
];

const DOWNLOAD_ROWS: readonly Row[] = [
  {
    row: "4 update waiting",
    state: { status: "available" },
    sidebar: DOWNLOAD,
    text: "An update is available",
    button: DOWNLOAD,
  },
  {
    row: "4 update waiting, with a version",
    state: { status: "available", version },
    sidebar: DOWNLOAD,
    text: "Update version 0.18.0 is available",
    button: DOWNLOAD,
  },
  {
    row: "5 clicked, the app asks the Store",
    state: { status: "asking-store" },
    sidebar: DOWNLOAD_OFF,
    text: "An update is available",
    button: DOWNLOAD_OFF,
  },
  {
    row: "6 the Windows window is open",
    state: { status: "asking-permission" },
    sidebar: DOWNLOAD_OFF,
    text: "Windows is asking you to confirm the download",
    button: DOWNLOAD_OFF,
  },
  {
    row: "8 before the first number",
    state: { status: "downloading" },
    sidebar: null,
    text: "Downloading update",
    button: DOWNLOADING,
  },
  {
    row: "7 silent download, first number",
    state: { status: "downloading", progress: NO_SPEED },
    sidebar: null,
    text: "Downloading update — 40% (74.4 / 186.0 MB)",
    button: DOWNLOADING,
  },
  {
    row: "7 silent download",
    state: { status: "downloading", progress: PROGRESS },
    sidebar: null,
    text: "Downloading update — 40% (74.4 / 186.0 MB · 5.2 MB/s)",
    button: DOWNLOADING,
  },
  {
    row: "8 after a click, before the first number",
    state: { status: "downloading", afterClick: true },
    sidebar: DOWNLOADING,
    text: "Downloading update",
    button: DOWNLOADING,
  },
  {
    row: "9 download after a click",
    state: { status: "downloading", afterClick: true, progress: PROGRESS },
    sidebar: DOWNLOADING,
    text: "Downloading update — 40% (74.4 / 186.0 MB · 5.2 MB/s)",
    button: DOWNLOADING,
  },
  {
    row: "15 not installed, at the 10-minute limit",
    state: { status: "available", notice: "not-installed" },
    sidebar: DOWNLOAD,
    text: "The update was not installed",
    button: DOWNLOAD,
  },
  {
    row: "17a no answer after a click",
    state: { status: "available", notice: "not-started" },
    sidebar: DOWNLOAD,
    text: "The update did not start. Try again",
    button: DOWNLOAD,
  },
  {
    row: "18 download after a click failed",
    state: { status: "available", notice: "download-failed" },
    sidebar: DOWNLOAD,
    text: "Update download failed. Try again",
    button: TRY_AGAIN,
  },
];

const RESTART_ROWS: readonly Row[] = [
  {
    row: "10 downloaded",
    state: { status: "downloaded", store: true },
    sidebar: RESTART,
    text: "An update is ready",
    button: RESTART,
  },
  {
    row: "10 downloaded, with a version",
    state: { status: "downloaded", version, store: true },
    sidebar: RESTART,
    text: "Restart to update to version 0.18.0",
    button: RESTART,
  },
  {
    row: "11 clicked, the app asks the Store",
    state: { status: "asking-restart" },
    sidebar: RESTARTING,
    text: "Restarting to install the update",
    button: RESTARTING,
  },
  {
    row: "13 not installed, app open again",
    state: { status: "failed", stage: "install" },
    sidebar: null,
    text: "The update was not installed",
    button: TRY_AGAIN,
  },
  {
    row: "14 not installed, after the next check",
    state: { status: "downloaded", notice: "not-installed", store: true },
    sidebar: RESTART,
    text: "The update was not installed",
    button: RESTART,
  },
  {
    row: "17b no answer after a click",
    state: { status: "downloaded", notice: "not-started", store: true },
    sidebar: RESTART,
    text: "The update did not start. Try again",
    button: RESTART,
  },
];

async function expectButton(button: Locator, shown: Shown | null, where: string): Promise<void> {
  if (shown === null) {
    await expect(button, `${where}: no button`).toHaveCount(0);
    return;
  }
  await expect(button, where).toHaveText(shown.text);
  if (shown.off === true) await expect(button, `${where}: off`).toBeDisabled();
  else await expect(button, `${where}: on`).toBeEnabled();
}

async function expectRows(
  rows: readonly Row[],
  update: SyntheticUpdate,
  places: UpdatePlaces,
): Promise<void> {
  for (const { row, state, sidebar, text, button } of rows) {
    await test.step(row, async () => {
      await update.publish(state);
      await expect(places.text, `${row}: Settings`).toHaveText(text);
      await expectButton(places.button, button, `${row}: Settings button`);
      await expectButton(places.sidebar, sidebar, `${row}: sidebar`);
    });
  }
}

for (const [name, rows] of [
  ["a check", CHECK_ROWS],
  ["a download", DOWNLOAD_ROWS],
  ["a restart", RESTART_ROWS],
] as const) {
  test(`${name}: each row has its text and its buttons`, async ({ app }) => {
    const update = await syntheticUpdate(app.application, { status: "idle" });
    await expectRows(rows, update, await openUpdateSettings(app.page));
  });
}

test("a click on each button sends its own message, and a button that is off sends none", async ({
  app,
}) => {
  const update = await syntheticUpdate(app.application, { status: "idle" });
  const { sidebar, button } = await openUpdateSettings(app.page);
  const clicks: readonly (readonly [PreloadUpdateState, UpdateRequest, readonly Locator[]])[] = [
    [{ status: "idle" }, "check", [button]],
    [{ status: "current" }, "check", [button]],
    [{ status: "failed", stage: "check" }, "check", [button]],
    [{ status: "failed", stage: "install" }, "check", [button]],
    [{ status: "available" }, "download", [button, sidebar]],
    [{ status: "available", notice: "download-failed" }, "download", [button, sidebar]],
    [{ status: "available", notice: "not-installed" }, "download", [button, sidebar]],
    [{ status: "downloaded", store: true }, "restart", [button, sidebar]],
    [{ status: "downloaded", notice: "not-installed", store: true }, "restart", [button, sidebar]],
  ];
  const sent: UpdateRequest[] = [];
  for (const [state, request, places] of clicks) {
    await update.publish(state);
    for (const place of places) {
      await expect(place).toBeEnabled();
      await place.click();
      sent.push(request);
      await expect.poll(update.requests, JSON.stringify(state)).toEqual(sent);
    }
  }
  for (const state of [
    { status: "asking-store" },
    { status: "downloading", afterClick: true },
    { status: "asking-restart" },
  ] satisfies readonly PreloadUpdateState[]) {
    await update.publish(state);
    for (const place of [button, sidebar]) {
      await expect(place).toBeDisabled();
      await place.click({ force: true });
    }
  }
  expect(await update.requests()).toEqual(sent);
});

test("the focus stays on a button that turns off, and goes to the menu when the button goes away", async ({
  app,
}) => {
  const update = await syntheticUpdate(app.application, { status: "available" });
  const { sidebar, button, settingsPage } = await openUpdateSettings(app.page);
  for (const place of [sidebar, button]) {
    await update.publish({ status: "available" });
    await expect(place).toBeEnabled();
    await place.focus();
    for (const state of [
      { status: "asking-store" },
      { status: "asking-permission" },
      { status: "downloading", afterClick: true },
      { status: "downloading", afterClick: true, progress: PROGRESS },
      { status: "downloaded", store: true },
      { status: "asking-restart" },
      { status: "downloaded", notice: "not-started", store: true },
    ] satisfies readonly PreloadUpdateState[]) {
      await update.publish(state);
      await expect(place, JSON.stringify(state)).toBeFocused();
    }
  }
  await sidebar.focus();
  await update.publish({ status: "current" });
  await expect(sidebar).toHaveCount(0);
  await expect(settingsPage).toBeFocused();

  const feedback = app.page.getByRole("button", { name: "Feedback", exact: true });
  await feedback.focus();
  for (const state of [
    { status: "available" },
    { status: "current" },
    { status: "downloaded", store: true },
    { status: "current" },
  ] satisfies readonly PreloadUpdateState[]) {
    await update.publish(state);
    await expect(sidebar).toHaveCount(state.status === "current" ? 0 : 1);
    await expect(feedback, state.status).toBeFocused();
  }
});
