import { copyFile, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { feedComposer } from "../helpers/attachment-chat-feed.js";
import {
  attachmentCapabilities,
  ChatAttachmentBackend,
} from "../helpers/chat-attachment-backend.js";
import {
  chatRpcDefault,
  openHiddenChatApp,
  type ChatRpcRequest,
  type HiddenChatApp,
} from "../helpers/hidden-chat-app.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";

const TOKEN = "chat-composer-attachments-e2e-0123456789abc";
const DROPZONE = '[data-chat-attachment-dropzone="true"]';
const GPX_FIXTURE = new URL(
  "../../../../packages/kernel-node/tests/fixtures/ingest/fallback-cycling.gpx",
  import.meta.url,
);

test.describe.configure({ timeout: 120_000 });

interface Scenario {
  readonly app: HiddenChatApp;
  readonly page: Page;
  readonly backend: ChatAttachmentBackend;
  readonly scratch: string;
  finish(): Promise<void>;
}

async function launch(
  playwright: Parameters<typeof openHiddenChatApp>[0]["playwright"],
  testInfo: Parameters<typeof openHiddenChatApp>[0]["testInfo"],
  filesShown?: Promise<void>,
): Promise<Scenario> {
  const scratch = await mkdtemp(join(await realpath(tmpdir()), "chat-composer-attachments-"));
  const backend = new ChatAttachmentBackend({
    databasePath: join(scratch, "attachments.sqlite"),
    archiveDir: join(scratch, "archive"),
    capabilities: attachmentCapabilities(false),
    activityPreview: {
      sourceFormat: "gpx",
      sessions: [
        { sport: "cycling", startUtc: 899_553_600, durationSeconds: 2, distanceMeters: null },
      ],
    },
    base: { onRequest: (value) => chatRpcDefault(value as ChatRpcRequest) },
  });
  await backend.open();
  let app: HiddenChatApp;
  try {
    const feed = createNewChatFeed();
    app = await openHiddenChatApp({
      playwright,
      testInfo,
      chatFeed: feed,
      script: await feedComposer(backend, feed, filesShown),
      token: TOKEN,
      launch: { inspectMain: true, routeChatAttachmentOperations: true },
    });
  } catch (error) {
    await backend.close();
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
  await expect(composer(app.page)).toBeEnabled({ timeout: 30_000 });
  return {
    app,
    page: app.page,
    backend,
    scratch,
    async finish() {
      await app.close();
      await backend.close();
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

async function hold(page: Page): Promise<void> {
  await page.waitForTimeout(700);
}

function composer(page: Page): Locator {
  return newChatPage(page).box;
}

function sendButton(page: Page): Locator {
  return page.getByRole("button", { name: "Send message", exact: true });
}

function attachmentCards(page: Page): Locator {
  return page.locator('.composer-adjacent [data-chat-attachment]:not([role="alert"])');
}

async function notes(scratch: string, names: readonly string[]): Promise<string[]> {
  const paths = names.map((name) => join(scratch, name));
  await Promise.all(
    paths.map((path, index) => writeFile(path, `Synthetic note ${index + 1} from 1998.`)),
  );
  return paths;
}

async function boxHeights(field: Locator) {
  return field.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      client: element.clientHeight,
      scroll: element.scrollHeight,
      overflowY: style.overflowY,
    };
  });
}

test("Send stays off until there is something to send", async ({ playwright }, testInfo) => {
  const scenario = await launch(playwright, testInfo);
  try {
    const { page } = scenario;
    await expect(sendButton(page), "Send looks off while the draft is empty").toBeDisabled();
    await composer(page).fill("   \n  ");
    await expect(sendButton(page), "Send looks off while the draft is only spaces").toBeDisabled();
    await hold(page);
    await composer(page).fill("Easy spin tomorrow?");
    await expect(sendButton(page), "Send turns on once there is text").toBeEnabled();
    await hold(page);
    await composer(page).fill("");
    await expect(sendButton(page), "Send turns off again when the draft is cleared").toBeDisabled();
    await hold(page);
  } finally {
    await scenario.finish();
  }
});

test("the composer grows with the draft up to 140px, then scrolls", async ({
  playwright,
}, testInfo) => {
  const scenario = await launch(playwright, testInfo);
  try {
    const { page } = scenario;
    const oneLine = await boxHeights(composer(page));
    await composer(page).fill(
      [
        "Line one: tomorrow I have 90 minutes",
        "Line two: legs feel heavy after Sunday",
        "Line three: should I ride easy or rest?",
        "Line four: race is in 3 weeks",
      ].join("\n"),
    );
    await hold(page);
    const fourLines = await boxHeights(composer(page));
    expect(
      fourLines.client,
      `the composer grows past one line (was ${oneLine.client}px, now ${fourLines.client}px)`,
    ).toBeGreaterThan(oneLine.client);
    expect(
      fourLines.scroll - fourLines.client,
      "all four lines show without scrolling inside the composer",
    ).toBeLessThanOrEqual(1);

    await composer(page).fill(Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n"));
    await hold(page);
    const twelveLines = await boxHeights(composer(page));
    expect(twelveLines.client, "the composer stops growing at 140px").toBeLessThanOrEqual(140);
    expect(twelveLines.overflowY, "a long draft scrolls inside the composer").toBe("auto");
    expect(twelveLines.scroll).toBeGreaterThan(twelveLines.client);
  } finally {
    await scenario.finish();
  }
});

test("a 6th dropped file says the 5-file limit and leaves Send on", async ({
  playwright,
}, testInfo) => {
  const scenario = await launch(playwright, testInfo);
  try {
    const { page } = scenario;
    const names = ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt", "extra-6.txt"];
    await scenario.app.fixture.dropFiles(DROPZONE, await notes(scenario.scratch, names));
    await expect(attachmentCards(page)).toHaveCount(5);
    const limitRow = page.getByRole("alert").filter({ hasText: "Up to 5 files per message" });
    await expect(limitRow, "the athlete is told about the 5-file limit").toBeVisible();
    await expect(limitRow).toContainText("Send these first, then add extra-6.txt.");
    await expect(limitRow).not.toContainText("Could not add file");
    await expect(limitRow.getByRole("button")).toHaveText(["Dismiss"]);
    await expect(
      page.locator(".composer-adjacent [data-chat-attachment]").last(),
      "the limit row comes after the five files (B70)",
    ).toContainText("Up to 5 files per message");
    await expect(limitRow).toBeInViewport();
    await hold(page);

    await composer(page).fill("Compare these notes");
    await expect(sendButton(page), "the 5 added files can still be sent").toBeEnabled();
    await hold(page);

    await limitRow.getByRole("button", { name: "Dismiss" }).click();
    await expect(limitRow).toHaveCount(0);
    await expect(attachmentCards(page)).toHaveCount(5);
    await hold(page);
  } finally {
    await scenario.finish();
  }
});

test("files the picker cannot add past 5 show the same limit row", async ({
  playwright,
}, testInfo) => {
  let showFiles = (): void => undefined;
  const filesShown = new Promise<void>((resolve) => {
    showFiles = resolve;
  });
  const scenario = await launch(playwright, testInfo, filesShown);
  try {
    const { page } = scenario;
    const names = ["p1.txt", "p2.txt", "p3.txt", "p4.txt", "p5.txt", "p6.txt", "p7.txt"];
    const paths = await notes(scenario.scratch, names);
    await scenario.app.fixture.evaluateMain(`
      const require = process.getBuiltinModule("module").createRequire(
        process.cwd() + "/package.json",
      );
      require("electron").dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: ${JSON.stringify(paths)},
      });
      return true;
    `);
    await page.getByRole("button", { name: "Attach files" }).click();
    const limitRows = page.getByRole("alert").filter({ hasText: "Up to 5 files per message" });
    await expect(limitRows, "each file the picker left out gets a row").toHaveCount(2);
    showFiles();
    await expect(
      attachmentCards(page),
      "the 5 added files arrive after the limit rows",
    ).toHaveCount(5);
    await expect(limitRows.nth(0)).toContainText("Send these first, then add p6.txt.");
    await expect(limitRows.nth(1)).toContainText("Send these first, then add p7.txt.");
    await expect(sendButton(page), "the 5 picked files can be sent on their own").toBeEnabled();
    await expect(sendButton(page)).toHaveCSS("opacity", "1");
    await expect(limitRows.last(), "the newest limit row is in view").toBeInViewport();
    await hold(page);
  } finally {
    await scenario.finish();
  }
});

test("an unsupported file says so on its own row and can be removed", async ({
  playwright,
}, testInfo) => {
  const scenario = await launch(playwright, testInfo);
  try {
    const { page } = scenario;
    const archive = join(scenario.scratch, "archive.zip");
    await writeFile(archive, "Synthetic archive from 1998.");
    await scenario.app.fixture.dropFiles(DROPZONE, [archive]);
    const row = page.getByRole("alert").filter({ hasText: "This file type isn’t supported" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("archive.zip");
    await expect(row.getByRole("button"), "the short row of B70").toHaveText(["Remove"]);
    await hold(page);
    await row.getByRole("button", { name: "Remove archive.zip" }).click();
    await expect(row).toHaveCount(0);
  } finally {
    await scenario.finish();
  }
});

test("attachment previews use plain copy, leave out empty values and show visible icons", async ({
  playwright,
}, testInfo) => {
  const scenario = await launch(playwright, testInfo);
  try {
    const { page } = scenario;
    const [note] = await notes(scenario.scratch, ["race-notes.txt"]);
    const ride = join(scenario.scratch, "fallback-cycling.gpx");
    await copyFile(GPX_FIXTURE, ride);
    await scenario.app.fixture.dropFiles(DROPZONE, [note!, ride]);
    await expect(attachmentCards(page)).toHaveCount(2);

    const noteCard = page.locator('[data-chat-attachment="race-notes.txt"]');
    await expect.soft(noteCard).toContainText("Your coach can read this file.");
    await expect.soft(noteCard).not.toContainText("managed attachment tools");

    const rideCard = page.locator('[data-chat-attachment="fallback-cycling.gpx"]');
    await expect(rideCard).toContainText("Will be imported when sent");
    await expect.soft(rideCard, "a missing distance is left out").not.toContainText("km");
    await expect
      .soft(rideCard, "a near-zero duration is left out, like distance, not 0m")
      .not.toContainText(/\b0m\b/u);

    await expect(sendButton(page), "the two files can be sent on their own").toBeEnabled();
    await hold(page);
    for (const card of [noteCard, rideCard]) {
      const colors = await card
        .locator("span:has(> svg)")
        .first()
        .evaluate((icon) => {
          const probe = document.createElement("span");
          probe.style.color = "var(--ink-2)";
          probe.style.backgroundColor = "var(--sunk)";
          icon.append(probe);
          const expected = getComputedStyle(probe);
          const actual = getComputedStyle(icon);
          const result = {
            color: actual.color,
            background: actual.backgroundColor,
            expectedColor: expected.color,
            expectedBackground: expected.backgroundColor,
          };
          probe.remove();
          return result;
        });
      expect
        .soft(colors.background, "the file icon sits on the sunk tile")
        .toBe(colors.expectedBackground);
      expect.soft(colors.color, "the file icon uses the secondary ink").toBe(colors.expectedColor);
    }
  } finally {
    await scenario.finish();
  }
});
