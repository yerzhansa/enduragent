import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { PreloadUpdateState } from "../../src/preload/update-state.js";
import { killCoach, waitForNewCoach } from "../helpers/coach-process.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import { openUpdateSettings, syntheticUpdate } from "../helpers/synthetic-update.js";

const FIRST_LINE = "Restarting to install the update";
const SECOND_LINE = "This can take a few minutes, and Windows may ask you to confirm.";
const ASKED = "How was my ride yesterday";
const WRITTEN = "Yesterday you rode easy";
const SILENT: PreloadUpdateState = { status: "installing", installCall: "silent" };
const WINDOW: PreloadUpdateState = { status: "installing", installCall: "window" };

const test = realCoachAppTest({ timezone: "UTC", reply: () => ({ stallAfter: WRITTEN }) });

const line = (page: Page) => page.getByText(FIRST_LINE);

async function expectOnlyTheInstall(page: Page, lines: readonly string[]): Promise<void> {
  await expect(line(page)).toBeFocused();
  const shown = await page.evaluate(() => ({
    lines: document.body.innerText.split("\n").filter((text) => text !== ""),
    controls: document.querySelectorAll("button, a, input, textarea, [role], [aria-live]").length,
    outOfReach: document.activeElement?.closest('[inert], [aria-hidden="true"]') !== null,
  }));
  expect(shown).toEqual({ lines, controls: 0, outOfReach: false });
}

async function watchTheWindow(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.evaluate(() => {
    const seen = new Set<string>();
    const look = (): void => {
      seen.add(document.body.innerText.trim());
      requestAnimationFrame(look);
    };
    look();
    Object.assign(globalThis, { seenInTheWindow: () => [...seen] });
  });
  return () =>
    page.evaluate(() =>
      (globalThis as unknown as { seenInTheWindow(): string[] }).seenInTheWindow(),
    );
}

test("one text takes the whole window, over an open dialog, and keys and links do nothing", async ({
  app,
}, testInfo) => {
  const { page } = app;
  const update = await syntheticUpdate(app.application, { status: "asking-restart" });
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await expect(dialog.getByRole("textbox")).toBeFocused();

  await update.publish({ ...WINDOW, version: "0.18.0" });
  await expect(dialog).toHaveCount(0);
  await expectOnlyTheInstall(page, [FIRST_LINE, SECOND_LINE]);
  await page.screenshot({ path: testInfo.outputPath("two-lines.png") });

  for (const key of ["Enter", "Space", "Escape", "ArrowDown", "ControlOrMeta+Enter"]) {
    await page.keyboard.press(key);
  }
  await update.askForSettings();
  await expectOnlyTheInstall(page, [FIRST_LINE, SECOND_LINE]);

  await update.publish(SILENT);
  await expectOnlyTheInstall(page, [FIRST_LINE]);
  await page.screenshot({ path: testInfo.outputPath("one-line.png") });
  expect(await update.requests()).toEqual([]);

  await update.publish({ status: "downloaded", notice: "not-started", store: true });
  await expect(page.locator(".update-button")).toHaveText("Restart to update");
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-view", "chat");
  await expect(dialog).toHaveCount(0);
});

async function dropFile(page: Page, path: string): Promise<boolean> {
  await page.evaluate(() => {
    const input = Object.assign(document.createElement("input"), { type: "file", hidden: true });
    input.id = "synthetic-files";
    document.body.append(input);
  });
  await page.locator("#synthetic-files").setInputFiles(path);
  return page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>("#synthetic-files");
    const dataTransfer = new DataTransfer();
    for (const file of input?.files ?? []) dataTransfer.items.add(file);
    input?.remove();
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer });
    document.querySelector("[data-shell]")?.dispatchEvent(drop);
    return drop.defaultPrevented;
  });
}

test("a ride file dropped on the window starts no import during the install", async ({ app }) => {
  const { page } = app;
  await app.onboard();
  const imports: string[] = [];
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      if (payload.includes('"importFiles"')) imports.push(payload.toString());
    }),
  );
  await page.reload();
  await expect(newChatPage(page).box).toBeEnabled();
  const folder = await mkdtemp(join(tmpdir(), "enduragent-dropped-ride-"));
  try {
    const [during, after] = [join(folder, "during.fit"), join(folder, "after.fit")];
    await writeFile(during, "synthetic");
    await writeFile(after, "synthetic");
    const update = await syntheticUpdate(app.application, { status: "asking-restart" });
    await update.publish(SILENT);
    await expect(line(page)).toBeFocused();
    expect(await dropFile(page, during)).toBe(true);
    await expectOnlyTheInstall(page, [FIRST_LINE]);
    await update.publish({ status: "downloaded", notice: "not-started", store: true });
    await expect(page.locator(".update-button")).toHaveText("Restart to update");

    expect(await dropFile(page, after)).toBe(true);
    await expect.poll(() => imports.length).toBe(1);
    expect(imports[0]).toContain("after.fit");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("the text stays while a reply runs and the coach stops, also in a window that loads again", async ({
  app,
}, testInfo) => {
  const { page } = app;
  await app.onboard();
  const update = await syntheticUpdate(app.application, { status: "asking-restart" });
  const chat = newChatPage(page);
  await chat.say(ASKED);
  await expect(chat.coachMessages).toContainText(WRITTEN);

  await update.publish(WINDOW);
  await expectOnlyTheInstall(page, [FIRST_LINE, SECOND_LINE]);
  const seen = await watchTheWindow(page);
  const reloaded = page.waitForEvent("load", { timeout: 40_000 });
  const killed = await killCoach(app.application);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.rpc))
    .toBe("recovering");
  await expectOnlyTheInstall(page, [FIRST_LINE, SECOND_LINE]);
  expect(await seen()).toEqual([`${FIRST_LINE}\n${SECOND_LINE}`]);
  await page.screenshot({ path: testInfo.outputPath("coach-stopped.png") });

  await waitForNewCoach(app.application, killed);
  await reloaded;
  await expectOnlyTheInstall(page, [FIRST_LINE, SECOND_LINE]);
  await page.reload();
  await expectOnlyTheInstall(page, [FIRST_LINE, SECOND_LINE]);
});

test("on a Mac an install keeps the page, and only the button and the row change", async ({
  app,
}) => {
  const version = "0.18.0";
  const update = await syntheticUpdate(app.application, { status: "downloaded", version });
  const { sidebar, text, button } = await openUpdateSettings(app.page);
  await update.publish({ status: "installing", version });
  await expect(sidebar).toHaveText("Restarting…");
  await expect(text).toHaveText("Restarting to install version 0.18.0");
  await expect(button).toHaveText("Restarting…");
  await expect(app.page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
});
