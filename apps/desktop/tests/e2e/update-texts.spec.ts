import { resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
  type HiddenChatApp,
} from "../helpers/hidden-chat-app.js";

const TOKEN = "update-texts-0123456789-0123456789-01234567";
const VERSION = "0.18.0";
const ONE_LINE = 32;
const TWO_LINES = 50;
const storeInstallPreload = resolve(import.meta.dirname, "../helpers/store-install-preload.cts");

type OpenInput = Pick<
  Parameters<typeof openHiddenChatApp>[0],
  "playwright" | "testInfo" | "launch"
> & { readonly language?: string };

function open({ language, launch, ...input }: OpenInput): Promise<HiddenChatApp> {
  return openHiddenChatApp({
    ...input,
    token: TOKEN,
    script: {
      onRequest(value) {
        const request = value as ChatRpcRequest;
        if (request.method === "getLanguagePreference" && language !== undefined) {
          return rpcReply({ value: language });
        }
        return chatRpcDefault(request);
      },
    },
    launch: { inspectMain: true, routeLanguagePreference: true, ...launch },
  });
}

async function publishDownloaded({ fixture }: HiddenChatApp): Promise<void> {
  await fixture.evaluateMain(`
    const { createRequire } = process.getBuiltinModule("module");
    const require = createRequire(process.cwd() + "/package.json");
    const { BrowserWindow } = require("electron");
    BrowserWindow.getAllWindows()[0].webContents.send(
      "desktop:update:state",
      ${JSON.stringify({ status: "downloaded", version: VERSION })},
    );
    return true;
  `);
}

const updateButton = (page: Page): Locator => page.locator('[data-usage="sidebar.update.restart"]');

const height = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => element.getBoundingClientRect().height);

const cutOff = (locator: Locator): Promise<boolean> =>
  locator.evaluate((element) => element.scrollWidth > element.clientWidth);

async function openApplicationSettings(page: Page): Promise<Locator> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const application = page.locator('section[aria-label="Application"]');
  await expect(application).toBeVisible();
  await application.scrollIntoViewIfNeeded();
  return application;
}

test("the sidebar button for a downloaded update says and speaks Restart to update on one line", async ({
  playwright,
}, testInfo) => {
  const app = await open({ playwright, testInfo });
  try {
    await expect(updateButton(app.page)).toHaveCount(0);
    await publishDownloaded(app);
    const button = updateButton(app.page);
    await expect(button).toBeVisible();
    await expect(button).toHaveText("Restart to update");
    await expect(button).toHaveAccessibleName(`Restart to update to version ${VERSION}`);
    await expect(app.page.locator(".update-announcement")).toHaveText(
      `Restart to update to version ${VERSION}`,
    );
    for (const width of [1180, 760]) {
      await app.page.setViewportSize({ width, height: 820 });
      expect(await height(button), `button height in a ${width} px window`).toBe(ONE_LINE);
      expect(await cutOff(button), `text cut off in a ${width} px window`).toBe(false);
    }
  } finally {
    await app.close();
  }
});

test("the sidebar button takes a second line for a long language instead of cutting the text", async ({
  playwright,
}, testInfo) => {
  const app = await open({ playwright, testInfo, language: "pl" });
  try {
    await publishDownloaded(app);
    const button = updateButton(app.page);
    await expect(button).toHaveText("Uruchom ponownie, aby zaktualizować");
    for (const width of [1180, 760]) {
      await app.page.setViewportSize({ width, height: 820 });
      expect(await cutOff(button), `text cut off in a ${width} px window`).toBe(false);
      expect(await height(button), `button height in a ${width} px window`).toBe(TWO_LINES);
    }
  } finally {
    await app.close();
  }
});

test("Settings of a Store install says that the Microsoft Store updates the app", async ({
  playwright,
}, testInfo) => {
  const app = await open({
    playwright,
    testInfo,
    launch: {
      extraEnv: {
        ENDURAGENT_ACCEPTANCE_HIDDEN: "1",
        LANG: "en_US.UTF-8",
        TZ: "UTC",
        NODE_OPTIONS: `--require ${JSON.stringify(storeInstallPreload)}`,
      },
    },
  });
  try {
    expect(await app.fixture.evaluateMain("return process.windowsStore === true;")).toBe(true);
    const application = await openApplicationSettings(app.page);
    await expect(application).toContainText("The Microsoft Store updates Enduragent");
    await expect(application).not.toContainText("Updates unavailable");
    await expect(application.getByRole("button")).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("Settings of a developer build still says Updates unavailable", async ({
  playwright,
}, testInfo) => {
  const app = await open({ playwright, testInfo });
  try {
    const application = await openApplicationSettings(app.page);
    await expect(application).toContainText("Updates unavailable");
    await expect(application.getByRole("button")).toHaveCount(0);
  } finally {
    await app.close();
  }
});
