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
        const line = '[data-chat-notice="draft"]';
        let mounts = 0;
        const seen = new MutationObserver((changes) => {
          for (const { addedNodes } of changes) {
            for (const node of addedNodes) {
              if (!(node instanceof Element)) continue;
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

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function boxOf(target: Locator): Promise<Box> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("the element is not on the page");
  return box;
}

function jumpToLatest(page: Page): Locator {
  return page.getByRole("button", { name: "Jump to latest", exact: true });
}

function messageFrame(page: Page): Locator {
  return page.locator(".composer-shell");
}

async function toTheEnd(page: Page): Promise<void> {
  await drawnFrames(page);
  await page.getByRole("log").evaluate((node) => node.scrollTo(0, node.scrollHeight));
}

async function scrollAway(page: Page): Promise<void> {
  await drawnFrames(page);
  await page.getByRole("log").evaluate((node) => node.scrollBy(0, -400));
}

function showLowCredits(
  { feed }: NewChatFlow,
  change: { readonly state?: "connected"; readonly credits?: number } = {},
): void {
  feed.show({ freeCoach: { ...LOW_CREDITS, ...change }, migration: "moving" });
  feed.show({ migration: "ready" });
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

    await jumpToLatest(page).click();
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

    await backend.landFtpChange(260);
    await scenario.showPlan();
    await expect(draftLine(page)).toHaveText(`${CHANGED}Show Draft`);
    await draftButton(page).evaluate((button: HTMLElement) => {
      button.scrollIntoView({ block: "center" });
      button.click();
    });
    await expect(
      page.getByRole("dialog", { name: "Activate Plan?", exact: true }),
      "a press in the same frame as the scroll",
    ).toBeVisible();
    expect((await backend.library()).active).toBeNull();
  } finally {
    await scenario.finish();
  }
});

test("a changed Draft still offers Show Draft after a moment when the Plan could not be read", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, backend, feed } = scenario;
    await reachDraft(scenario);
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await askTheCoach(scenario, "How do I pace it?", "Ride easy. ".repeat(500));
    await drawnFrames(page);
    await page.getByRole("log").evaluate((node) => node.scrollTo(0, 0));
    await expect(draftLine(page)).toHaveText(`${READY}Activate Plan`);

    await backend.landFtpChange(250);
    await scenario.showPlan();
    await expect(draftLine(page)).toHaveText(`${CHANGED}Show Draft`);

    const mounts = lineMounts(page, 60);
    await drawnFrames(page);
    feed.show({ plan: null, unread: ["plan"] });
    await scenario.showPlan();
    feed.show({ unread: [] });
    expect(await mounts, "the Draft goes and comes back").toBeGreaterThan(0);
    await expect(draftLine(page)).toHaveText(`${CHANGED}Show Draft`);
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
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.closest('[role="log"]') !== null))
      .toBe(true);
  } finally {
    await scenario.finish();
  }
});

test("the line leaves the size of the Chat alone, sits 8 px above the message box, and Jump to latest stacks above it", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, fixture } = scenario;
    await reachDraft(scenario);
    await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
    const log = page.getByRole("log");
    for (const [width, height] of [
      [1280, 820],
      [760, 860],
      [507, 860],
      [507, 520],
    ] as const) {
      await fixture.setViewport(width, height);
      await toTheEnd(page);
      await expect(draftLine(page)).toHaveCount(0);
      const without = [await boxOf(log), await boxOf(messageFrame(page))];
      await scrollAway(page);
      await expect(draftLine(page)).toBeVisible();
      await expect(jumpToLatest(page)).toBeVisible();
      expect([await boxOf(log), await boxOf(messageFrame(page))], `${width} px`).toEqual(without);

      const view = await boxOf(log);
      const frame = await boxOf(messageFrame(page));
      const line = await boxOf(draftLine(page));
      const pill = await boxOf(jumpToLatest(page));
      expect(frame.y - (line.y + line.height)).toBe(8);
      expect([line.x, line.width]).toEqual([frame.x, frame.width]);
      expect(pill.y + pill.height).toBeLessThanOrEqual(line.y - 8);
      expect(pill.y).toBeGreaterThanOrEqual(view.y);
    }
  } finally {
    await scenario.finish();
  }
});

test("the line never covers what the athlete cannot scroll into view", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, fixture } = scenario;
    await reachDraft(scenario);
    await fixture.setViewport(507, 420);
    const starters = page.locator("[data-starter-prompts]");
    await toTheEnd(page);
    await expect(starters, "rows below the Draft").toBeInViewport({ ratio: 1 });
    await expect(draftButton(page), "the Draft's button is above the view").not.toBeInViewport({
      ratio: 1,
    });
    await expect(draftLine(page)).toHaveCount(0);
    const last = await boxOf(starters.getByRole("button").last());
    const view = await boxOf(page.getByRole("log"));
    expect(last.y + last.height).toBeLessThanOrEqual(view.y + view.height);

    await scrollAway(page);
    await expect(draftLine(page)).toBeVisible();
    await toTheEnd(page);
    await expect(draftLine(page)).toHaveCount(0);
  } finally {
    await scenario.finish();
  }
});

for (const wording of ["ready", "changed"] as const) {
  test(`wheel flicks around the Draft's button never make the "${wording}" line come and go by itself`, async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(300_000);
    const scenario = await launch(playwright, testInfo);
    try {
      const { page, feed, fixture, backend } = scenario;
      await reachDraft(scenario);
      await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
      if (wording === "changed") {
        await backend.landFtpChange(250);
        await scenario.showPlan();
      }
      const text = wording === "ready" ? `${READY}Activate Plan` : `${CHANGED}Show Draft`;
      await expect(draftLine(page)).toHaveText(text);
      const notices = [
        ["none", () => undefined],
        ["free-coach-low", () => showLowCredits(scenario)],
        [
          "connecting",
          () => {
            showLowCredits(scenario, { state: "connected", credits: 30 });
            feed.loseLink();
          },
        ],
      ] as const;
      for (const [notice, bring] of notices) {
        bring();
        for (const width of [760, 608, 507]) {
          await fixture.setViewport(width, 860);
          if (notice !== "none") {
            await expect(page.locator(`[data-chat-notice="${notice}"]`)).toBeVisible();
          }
          const view = await boxOf(page.getByRole("log"));
          await page.mouse.move(view.x + view.width / 2, view.y + view.height / 3);
          await scrollToRoom(page, -120);
          const seen = new Set<number>();
          for (const flick of [60, 30, 15, 8, 5, 5, -9, 12, -40, 44]) {
            await page.mouse.wheel(0, flick);
            await drawnFrames(page);
            seen.add(await draftLine(page).count());
            expect(await lineMounts(page), `${width} px, ${notice}, ${flick}`).toBeLessThanOrEqual(
              1,
            );
          }
          expect([...seen].sort(), "the flicks cross the place where the line goes").toEqual([
            0, 1,
          ]);
        }
      }
    } finally {
      await scenario.finish();
    }
  });
}

test("a notice that waits for an answer takes the line away, and a changed Draft is never confirmed unseen", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, feed, backend } = scenario;
    await reachDraft(scenario);
    await askTheCoach(scenario, "Create the plan", "Press Activate Plan under the Draft.");
    await backend.landFtpChange(250);
    await scenario.showPlan();
    await draftLine(page).getByRole("button", { name: "Show Draft", exact: true }).focus();
    feed.show({ sending: { kind: "ready", capReachedUsd: 5 } });
    await expect(page.locator('[data-chat-notice="spend-cap"]')).toBeVisible();
    await expect(draftLine(page)).toHaveCount(0);
    await expect(page.getByRole("log")).toBeFocused();

    await draftButton(page).evaluate((button: HTMLElement) =>
      button.focus({ preventScroll: true }),
    );
    await expect(draftButton(page)).not.toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await draftButton(page).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect((await backend.library()).active).toBeNull();
  } finally {
    await scenario.finish();
  }
});

test("a visit to the Calendar keeps the athlete's place, and the line shows if the Draft's button left the view meanwhile", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launch(playwright, testInfo);
  try {
    const { page, fixture } = scenario;
    await reachDraft(scenario);
    await toTheEnd(page);
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });
    const pages = page.getByRole("navigation");
    const open = (name: string): Promise<void> =>
      pages.getByRole("button", { name, exact: true }).click();
    await open("Calendar");
    await expect(page.getByRole("log")).toBeHidden();
    await drawnFrames(page);
    await open("Coach");
    expect(await lineMounts(page), "no line flashes up").toBe(0);
    await expect(draftButton(page)).toBeInViewport({ ratio: 1 });

    await scrollToRoom(page, 60);
    await expect(jumpToLatest(page), "rows below the Draft").toBeVisible();
    await expect(draftLine(page)).toHaveCount(0);
    await open("Calendar");
    await expect(page.getByRole("log")).toBeHidden();
    await fixture.setViewport(1280, 620);
    await drawnFrames(page);
    await open("Coach");
    await expect(page.getByRole("log")).toBeVisible();
    await drawnFrames(page);
    await expect(draftButton(page)).not.toBeInViewport();
    await expect(draftLine(page)).toBeVisible();
  } finally {
    await scenario.finish();
  }
});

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
    await expect(jumpToLatest(page)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("faded-button.png") });
    await expect(draftLine(page)).toHaveText(`${READY}Activate Plan`);
  } finally {
    await scenario.finish();
  }
});
