import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  acceptHistoryWeek,
  activate,
  draftCard,
  pickFocus,
  skipLimits,
} from "../helpers/plan-creation-flow.js";
import {
  coachInFeed,
  launchNewChatFlow,
  startCreationFromCalendar,
  type NewChatFlow,
} from "../helpers/new-chat-plan-creation.js";

const READY = "Your Draft is ready.";
const CHANGED = "Your Draft changed. Check it before you activate.";

async function reachDraft(scenario: NewChatFlow): Promise<void> {
  await startCreationFromCalendar(scenario.page);
  await scenario.backend.seedUsualWeekHistory();
  await pickFocus(scenario.page, "Raise FTP");
  await acceptHistoryWeek(scenario.page);
  await skipLimits(scenario.page);
  await expect(draftCard(scenario.page)).toBeVisible();
}

async function askTheCoach(scenario: NewChatFlow, text: string, reply: string): Promise<void> {
  coachInFeed(scenario).onMessage(text, reply);
  const box = scenario.page.getByRole("textbox", { name: "Message your coach" });
  await box.fill(text);
  await box.press("Enter");
  await expect(scenario.page.getByText(reply)).toBeVisible();
}

function draftButton(page: Page): Locator {
  return draftCard(page).getByRole("button", { name: "Activate Plan", exact: true });
}

function draftLine(page: Page): Locator {
  return page.locator('[data-chat-notice="draft"]');
}

function launch(
  playwright: Parameters<typeof launchNewChatFlow>[0],
  testInfo: Parameters<typeof launchNewChatFlow>[1],
): Promise<NewChatFlow> {
  return launchNewChatFlow(playwright, testInfo, async (backend) => {
    await backend.syncFtp();
    await backend.landIcuEstimates([19980104], 276);
  });
}

test("a message at the Draft keeps Activate Plan in reach, and the line goes when the Draft's own button shows", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, backend } = scenario;
    await reachDraft(scenario);
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await expect(draftLine(page), "no line while the Draft's own button is in view").toHaveCount(0);

    await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
    await expect(
      draftButton(page),
      "the Draft's own button is below the window",
    ).not.toBeInViewport();
    await expect(draftLine(page)).toHaveText(`${READY}Activate Plan`);
    await page.screenshot({ path: testInfo.outputPath("line-after-message.png") });

    const jump = page.getByRole("button", { name: "Jump to latest", exact: true });
    await expect(jump).toBeVisible();
    const pill = await jump.boundingBox();
    const line = await draftLine(page).boundingBox();
    expect(pill !== null && line !== null && pill.y + pill.height <= line.y).toBe(true);

    await jump.click();
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await expect(draftLine(page), "the line goes once the Draft's own button shows").toHaveCount(0);

    await page.getByRole("log").evaluate((node) => node.scrollBy(0, -400));
    await draftLine(page).getByRole("button", { name: "Activate Plan", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog, "the line opens the same confirmation").toBeVisible();
    expect(
      (await backend.library()).active,
      "nothing is activated before the confirmation",
    ).toBeNull();
    await dialog.getByRole("button", { name: /^Activate (?:new )?Plan$/u }).click();
    await expect.poll(async () => (await backend.library()).active?.name).toBe("Raise FTP");
    await expect(draftLine(page)).toHaveCount(0);
  } finally {
    await scenario.finish();
  }
});

test("a refusal after pressing the line brings the Draft's reason and button into view", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, backend, feed } = scenario;
    await reachDraft(scenario);
    await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
    feed.show({ unread: ["plan"] });
    backend.planListReadFails = true;
    await page.waitForTimeout(500);

    await draftLine(page).getByRole("button", { name: "Activate Plan", exact: true }).click();
    await expect(draftCard(page)).toContainText(
      "Your current Plan could not be checked. Press Activate Plan again.",
    );
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await expect(draftLine(page)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("refused-in-view.png") });
  } finally {
    await scenario.finish();
  }
});

test("a changed Draft that scrolled away offers Show Draft, not Activate Plan", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, backend } = scenario;
    await reachDraft(scenario);
    await backend.landFtpChange(250);
    await activate(page);
    const changed = draftCard(page).locator('[data-parity="draft.changed"]');
    await expect(changed).toBeVisible();
    await expect(draftLine(page)).toHaveCount(0);

    await askTheCoach(scenario, "What changed?", "Your FTP synced as 250 W.");
    await expect(draftLine(page)).toHaveText(`${CHANGED}Show Draft`);
    await page.screenshot({ path: testInfo.outputPath("changed-line.png") });
    await draftLine(page).getByRole("button", { name: "Show Draft", exact: true }).click();
    await expect(changed).toBeInViewport({ ratio: 1 });
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await expect(draftButton(page)).toBeFocused();
    await expect(draftLine(page)).toHaveCount(0);
    expect((await backend.library()).active).toBeNull();
  } finally {
    await scenario.finish();
  }
});
