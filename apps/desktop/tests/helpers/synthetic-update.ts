import { expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import {
  DESKTOP_OPEN_SETTINGS_CHANNEL,
  DESKTOP_UPDATE_CHECK_CHANNEL,
  DESKTOP_UPDATE_DOWNLOAD_CHANNEL,
  DESKTOP_UPDATE_GET_CHANNEL,
  DESKTOP_UPDATE_RESTART_CHANNEL,
  DESKTOP_UPDATE_STATE_CHANNEL,
} from "../../src/main/constants.js";
import type { PreloadUpdateState } from "../../src/preload/update-state.js";

export type UpdateRequest = "check" | "download" | "restart";

interface SyntheticUpdateGlobal {
  syntheticUpdate?: { state: unknown; readonly requests: string[] };
}

export interface SyntheticUpdate {
  publish(state: PreloadUpdateState): Promise<void>;
  requests(): Promise<readonly UpdateRequest[]>;
  askForSettings(): Promise<void>;
}

export async function syntheticUpdate(
  application: ElectronApplication,
  start: PreloadUpdateState,
): Promise<SyntheticUpdate> {
  await application.evaluate(
    ({ ipcMain }, { state, get, requests }) => {
      const held = { state, requests: [] as string[] };
      (globalThis as SyntheticUpdateGlobal).syntheticUpdate = held;
      ipcMain.removeHandler(get);
      ipcMain.handle(get, () => held.state);
      for (const [channel, request] of requests) {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => {
          held.requests.push(request);
          return held.state;
        });
      }
    },
    {
      state: start as unknown,
      get: DESKTOP_UPDATE_GET_CHANNEL,
      requests: [
        [DESKTOP_UPDATE_CHECK_CHANNEL, "check"],
        [DESKTOP_UPDATE_DOWNLOAD_CHANNEL, "download"],
        [DESKTOP_UPDATE_RESTART_CHANNEL, "restart"],
      ] as const,
    },
  );
  const publish = (state: PreloadUpdateState): Promise<void> =>
    application.evaluate(
      ({ BrowserWindow }, { state: next, channel }) => {
        const held = (globalThis as SyntheticUpdateGlobal).syntheticUpdate;
        if (held !== undefined) held.state = next;
        BrowserWindow.getAllWindows()[0]?.webContents.send(channel, next);
      },
      { state: state as unknown, channel: DESKTOP_UPDATE_STATE_CHANNEL },
    );
  await publish(start);
  return {
    publish,
    requests: async () =>
      (await application.evaluate(
        () => (globalThis as SyntheticUpdateGlobal).syntheticUpdate?.requests.splice(0) ?? [],
      )) as UpdateRequest[],
    askForSettings: () =>
      application.evaluate(({ BrowserWindow }, channel) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send(channel);
      }, DESKTOP_OPEN_SETTINGS_CHANNEL),
  };
}

export interface UpdatePlaces {
  readonly sidebar: Locator;
  readonly spoken: Locator;
  readonly text: Locator;
  readonly button: Locator;
  readonly settingsPage: Locator;
}

export async function openUpdateSettings(page: Page): Promise<UpdatePlaces> {
  const settingsPage = page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true });
  await settingsPage.click();
  const application = page.getByRole("region", { name: "Application" });
  await expect(application).toBeVisible();
  await application.scrollIntoViewIfNeeded();
  return {
    sidebar: page.locator(".update-button"),
    spoken: page.locator(".update-announcement"),
    text: application.locator(".settings-row-detail"),
    button: application.getByRole("button"),
    settingsPage,
  };
}
