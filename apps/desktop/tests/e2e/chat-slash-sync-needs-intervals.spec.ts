import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
} from "../helpers/hidden-chat-app.js";

const TOKEN = "chat-slash-sync-needs-intervals-e2e-0123456";
const REASON = "Connect intervals.icu in Settings to use this.";

test.describe.configure({ timeout: 120_000 });

function disconnectedIntervals(request: unknown): readonly string[] {
  const rpc = request as ChatRpcRequest;
  if (rpc.method !== "getRuntimeConfig") return chatRpcDefault(rpc);
  const [frame] = chatRpcDefault(rpc);
  const config = JSON.parse(frame ?? "{}") as { intervals: Record<string, unknown> };
  return rpcReply({ ...config, intervals: { ...config.intervals, credential_configured: false } });
}

function composer(page: Page): Locator {
  return page.getByRole("combobox", { name: "Message your coach" });
}

function option(page: Page, command: string): Locator {
  return page
    .getByRole("listbox", { name: "Commands" })
    .getByRole("option", { name: new RegExp(`^${command}`, "u") });
}

async function hold(page: Page): Promise<void> {
  await page.waitForTimeout(700);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`without intervals.icu, /sync shows greyed with a reason and cannot be chosen in ${colorScheme} mode`, async ({
    playwright,
  }, testInfo) => {
    const app = await openHiddenChatApp({
      playwright,
      testInfo,
      script: { onRequest: disconnectedIntervals },
      token: TOKEN,
    });
    try {
      const { page } = app;
      await page.emulateMedia({ colorScheme });
      await expect(composer(page)).toBeEnabled({ timeout: 30_000 });

      await composer(page).click();
      await page.keyboard.type("/s");
      const sync = option(page, "/sync");
      const status = option(page, "/status");
      await expect(
        sync,
        "/sync disappears from the menu instead of staying findable",
      ).toBeVisible();
      await expect(
        sync,
        "/sync looks usable although intervals.icu is not connected",
      ).toHaveAttribute("aria-disabled", "true");
      await expect(sync, "/sync does not say why it cannot run").toContainText(REASON);
      const tone = await sync.evaluate((row) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--ink-2)";
        row.append(probe);
        const ink2 = getComputedStyle(probe).color;
        probe.remove();
        const command = row.firstElementChild;
        return { ink2, command: command === null ? "" : getComputedStyle(command).color };
      });
      expect(tone.command, "/sync is not greyed").toBe(tone.ink2);
      await hold(page);
      await page.screenshot({
        path: testInfo.outputPath(`slash-sync-disabled-${colorScheme}.png`),
      });

      await expect(status).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowDown");
      await expect(status, "the arrow keys land on /sync, which cannot run").toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(sync).not.toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowUp");
      await expect(status).toHaveAttribute("aria-selected", "true");
      await hold(page);

      await sync.hover();
      await expect(sync, "hovering highlights /sync, which cannot run").not.toHaveAttribute(
        "aria-selected",
        "true",
      );
      await sync.click({ force: true });
      await expect(composer(page), "clicking /sync inserts it").toHaveValue("/s");

      await page.keyboard.press("Enter");
      await expect(composer(page)).toHaveValue("/status ");
      await hold(page);

      await composer(page).fill("");
      await page.keyboard.type("/sync");
      await expect(option(page, "/sync")).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("Enter");
      await hold(page);
      await expect(composer(page), "Enter sends or inserts /sync, which cannot run").toHaveValue(
        "/sync",
      );
      await expect(page.getByRole("listbox", { name: "Commands" })).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(`slash-sync-only-match-${colorScheme}.png`),
      });
    } finally {
      await app.close();
    }
  });
}
