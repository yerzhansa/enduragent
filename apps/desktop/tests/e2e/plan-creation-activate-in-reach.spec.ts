import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  acceptHistoryWeek,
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
import { turnItem } from "../helpers/new-chat-feed.js";

const READY = "Your Draft is ready.";
const LOW_CREDITS = {
  state: "low",
  selected: true,
  credits: 8,
  stale: false,
  keyStored: true,
  usedBefore: true,
  catalog: null,
  signIn: null,
  erase: null,
  modelUpdate: null,
  lastFailure: null,
} as const;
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

function scrollTop(page: Page): Promise<number> {
  return page.getByRole("log").evaluate((node) => node.scrollTop);
}

function belowEnd(page: Page): Promise<number> {
  return page
    .getByRole("log")
    .evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight);
}

async function scrollToRoom(page: Page, room: number): Promise<void> {
  await drawnFrames(page);
  await draftButton(page).evaluate((button, wanted) => {
    const log = button.closest('[role="log"]');
    if (log === null) throw new Error("the Draft is outside the log");
    const bottom = log.getBoundingClientRect().bottom;
    log.scrollBy(0, wanted - (bottom - button.getBoundingClientRect().bottom));
  }, room);
}

function drawnFrames(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((done) => {
        let left = 10;
        const next = (): void => {
          left -= 1;
          if (left === 0) done();
          else requestAnimationFrame(next);
        };
        requestAnimationFrame(next);
      }),
  );
}

function lineMounts(page: Page, frames = 30): Promise<number> {
  return page.evaluate(
    (count) =>
      new Promise<number>((done) => {
        let mounts = 0;
        const seen = new MutationObserver((changes) => {
          for (const { addedNodes } of changes) {
            for (const node of addedNodes) {
              if (!(node instanceof Element)) continue;
              const line = '[data-chat-notice="draft"]';
              if (node.matches(line) || node.querySelector(line) !== null) mounts += 1;
            }
          }
        });
        seen.observe(document.body, { subtree: true, childList: true });
        let left = count;
        const next = (): void => {
          left -= 1;
          if (left > 0) {
            requestAnimationFrame(next);
            return;
          }
          seen.disconnect();
          done(mounts);
        };
        requestAnimationFrame(next);
      }),
    frames,
  );
}

function scrollToDistanceFromEnd(page: Page, distance: number): Promise<void> {
  return page.getByRole("log").evaluate((node, wanted) => {
    node.scrollTop = node.scrollHeight - node.clientHeight - wanted;
  }, distance);
}

async function scrollAway(page: Page): Promise<void> {
  await drawnFrames(page);
  await page.getByRole("log").evaluate((node) => node.scrollBy(0, -400));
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

    await scrollAway(page);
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
    backend.planListReadFails = true;
    feed.show({ unread: ["plan", "waiting-cards"] });
    await expect(
      page.getByText("Some cards couldn’t be loaded yet and may be waiting for you."),
      "the Chat knows that parts of it were not read",
    ).toBeVisible();

    await draftLine(page).getByRole("button", { name: "Activate Plan", exact: true }).click();
    await expect(draftCard(page)).toContainText(
      "Your current Plan could not be checked. Press Activate Plan again.",
    );
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await expect(draftLine(page)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("refused-in-view.png") });

    await scrollToRoom(page, -3);
    await draftLine(page).getByRole("button", { name: "Activate Plan", exact: true }).click();
    await expect(draftLine(page), "a button cut off by a few px comes fully into view").toHaveCount(
      0,
    );
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
  } finally {
    await scenario.finish();
  }
});

test("a Draft that a sync changes off screen offers Show Draft, and Activate Plan again once seen", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, backend } = scenario;
    await reachDraft(scenario);
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
    await expect(draftLine(page)).toHaveText(`${READY}Activate Plan`);

    await backend.landFtpChange(250);
    await scenario.showPlan();
    await expect(draftLine(page)).toHaveText(`${CHANGED}Show Draft`);
    await page.screenshot({ path: testInfo.outputPath("changed-line.png") });
    await draftLine(page).getByRole("button", { name: "Show Draft", exact: true }).click();
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await expect(draftButton(page)).toBeFocused();
    await expect(draftLine(page)).toHaveCount(0);

    await scrollAway(page);
    await expect(draftLine(page)).toHaveText(`${READY}Activate Plan`);
    expect((await backend.library()).active).toBeNull();
  } finally {
    await scenario.finish();
  }
});

test("a refused activation from the line shows the changed Draft, and then the line offers Activate Plan", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, backend } = scenario;
    await reachDraft(scenario);
    await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
    await draftLine(page).getByRole("button", { name: "Activate Plan", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await backend.landFtpChange(250);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Activate Plan", exact: true })
      .click();
    const changed = draftCard(page).locator('[data-parity="draft.changed"]');
    await expect(changed).toBeInViewport({ ratio: 1 });
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await expect(draftButton(page)).toBeFocused();
    await expect(draftLine(page)).toHaveCount(0);

    await scrollAway(page);
    await expect(draftLine(page)).toHaveText(`${READY}Activate Plan`);
    expect((await backend.library()).active).toBeNull();
  } finally {
    await scenario.finish();
  }
});

test("Cancel in a dialog opened from the line leaves the athlete's place in the Chat", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page } = scenario;
    await reachDraft(scenario);
    await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
    const top = await scrollTop(page);
    const button = draftLine(page).getByRole("button", { name: "Activate Plan", exact: true });
    await button.click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button).toBeFocused();
    expect(await scrollTop(page)).toBe(top);

    await scrollToRoom(page, 20);
    await expect(draftLine(page)).toHaveCount(0);
    await expect(draftButton(page), "focus goes on to the Draft's own button").toBeFocused();
  } finally {
    await scenario.finish();
  }
});

test("scrolling by hand to the Draft's button makes the line go once, and Chat follows the end again", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, feed } = scenario;
    await reachDraft(scenario);
    await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
    const log = page.getByRole("log");
    await scrollToRoom(page, -3);
    await drawnFrames(page);
    await expect(draftLine(page), "the button is still cut off").toHaveCount(1);
    await expect(log).toHaveAttribute("aria-live", "off");

    await scrollToRoom(page, 3);
    await expect(draftLine(page)).toHaveCount(0);
    await expect.poll(() => belowEnd(page)).toBeLessThanOrEqual(1);
    await expect(log).toHaveAttribute("aria-live", "polite");
    feed.show({ items: [...feed.state().items, turnItem(90, "And later?", "Rest ".repeat(400))] });
    await expect(log).toContainText("And later?");
    await expect(draftLine(page)).toHaveCount(1);
    await drawnFrames(page);

    await log.evaluate((node) => node.scrollTo(0, node.scrollHeight));
    await expect(draftLine(page)).toHaveCount(0);
    await scrollToRoom(page, -3);
    await expect(draftLine(page), "a cut-off button brings the line back").toHaveCount(1);
    await drawnFrames(page);
    await expect(draftLine(page)).toHaveCount(1);
  } finally {
    await scenario.finish();
  }
});

for (const { zoom, width, distances } of [
  { zoom: "125%", width: 608, distances: [28, 26, 24, 22, 20, 18, 16, 14, 12] },
  { zoom: "150%", width: 507, distances: [48, 46, 44, 42, 40] },
]) {
  test(`at ${zoom} zoom the line and the taller low-credits notice do not take turns`, async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launch(playwright, testInfo);
    try {
      const { page, feed, fixture } = scenario;
      await reachDraft(scenario);
      await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
      await fixture.setViewport(width, 860);
      feed.show({ freeCoach: LOW_CREDITS, migration: "moving" });
      feed.show({ migration: "ready" });
      const low = page.locator('[data-chat-notice="free-coach-low"]');
      await page.getByRole("log").evaluate((node) => node.scrollTo(0, node.scrollHeight));
      await expect(low).toBeVisible();
      await expect(draftLine(page)).toHaveCount(0);
      const alone = (await low.boundingBox())?.height ?? 0;

      await scrollAway(page);
      await expect(draftLine(page)).toBeVisible();
      await expect(low).toBeHidden();
      const line = (await draftLine(page).boundingBox())?.height ?? 0;
      expect(line, "the slot keeps the height of the notice under the line").toBeGreaterThanOrEqual(
        alone,
      );
      await page.screenshot({ path: testInfo.outputPath("line-over-notice.png") });

      for (const distance of distances) {
        await scrollAway(page);
        await drawnFrames(page);
        await scrollToDistanceFromEnd(page, distance);
        await drawnFrames(page);
        expect(await lineMounts(page), `${distance} px from the end`).toBe(0);
      }
    } finally {
      await scenario.finish();
    }
  });
}

test("a Draft button under the Jump to latest fade counts as out of view", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page } = scenario;
    await reachDraft(scenario);
    await expect(page.locator("[data-starter-prompts]"), "rows below the Draft").toBeVisible();
    await expect(draftLine(page)).toHaveCount(0);
    await scrollToRoom(page, 30);
    await expect(page.getByRole("button", { name: "Jump to latest", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("faded-button.png") });
    await expect(draftLine(page)).toHaveText(`${READY}Activate Plan`);
  } finally {
    await scenario.finish();
  }
});
