import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { backendChatFeed } from "../helpers/backend-chat-feed.js";
import { close, launch, type Scenario } from "../helpers/calendar-app.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { recordScreencast } from "../helpers/screencast.js";

const evidence = process.env.COACH_FOLLOWS_NEWEST_EVIDENCE_DIR;
const TODAY = "1998-03-10";
const PAST_TURNS = 8;
const LONG_REPLY = "Hold the endurance pace, keep cadence smooth and fuel every forty minutes. ";

function conversation(page: Page): Locator {
  return page.getByRole("log", { name: "Coach conversation" });
}

function scroller(page: Page): Locator {
  return newChatPage(page).log;
}

async function belowView(page: Page): Promise<number> {
  return scroller(page).evaluate(
    (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
  );
}

async function expectNewestInView(page: Page, newest: Locator): Promise<void> {
  await expect.poll(() => belowView(page), { timeout: 10_000 }).toBeLessThanOrEqual(1);
  await expect(newest).toBeInViewport({ ratio: 1 });
}

async function openView(page: Page, name: "Coach" | "Settings"): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}

async function syncNow(scenario: Scenario): Promise<void> {
  const syncs = scenario.backend.syncs;
  await scenario.page.locator("button.sync-chip").click();
  await expect.poll(() => scenario.backend.syncs).toBeGreaterThan(syncs);
}

async function syncNowAndRereadSignIn(scenario: Scenario): Promise<void> {
  const methods = scenario.backend.requestedMethods;
  const from = methods.length;
  await syncNow(scenario);
  await expect
    .poll(() => {
      const since = methods.slice(from);
      return since.indexOf("getRuntimeConfig", since.indexOf("sync") + 1) !== -1;
    })
    .toBe(true);
}

async function shot(page: Page, name: string): Promise<void> {
  if (evidence === undefined) return;
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, `${name}.png`) });
}

test("the Coach page keeps the newest card and the athlete's message in view", async ({
  playwright,
}) => {
  test.setTimeout(180_000);
  const feed = backendChatFeed();
  feed.answer((action) => {
    if (action.kind !== "send") return undefined;
    const { submissionId, text } = action;
    feed.startReply([{ messageId: submissionId, text, attachments: [] }]);
    return { status: "accepted" };
  });
  const scenario = await launch(
    playwright,
    async (backend) => {
      backend.setCivilDate(TODAY);
      await backend.recordSuccessfulSync(Date.parse("1998-03-09T06:00:00Z"));
      backend.setSyncClock(Date.parse(`${TODAY}T08:30:00Z`));
      for (let index = 1; index <= PAST_TURNS; index += 1) {
        await backend.addPastTimelineTurn({
          turnId: `past-turn-${index}`,
          completedAt: `${TODAY}T0${index - 1}:00:00.000Z`,
          athleteText: `Past question ${index}`,
          coachText: `Past reply ${index}. ${LONG_REPLY.repeat(6)}`,
        });
      }
      backend.credentialRejected = true;
      backend.syncFails = true;
      await feed.follow(backend);
      return TODAY;
    },
    "light",
    { proactiveCards: true, chatFeed: feed, lightPlanList: true, extraEnv: { TZ: "UTC" } },
  );
  const page = scenario.page;
  let stopFilm: ((path: string) => Promise<void>) | undefined;
  try {
    const saved = await page.evaluate(
      (value) => window.enduragentAuth.writeCredential({ slot: "intervals-icu", value }),
      `intervals-oauth:${"k".repeat(43)}`,
    );
    expect(saved).toMatchObject({ slot: "intervals-icu", status: "configured" });
    await page.reload();
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
      timeout: 30_000,
    });
    if (evidence !== undefined) stopFilm = await recordScreencast(page.context(), page);
    await openView(page, "Coach");
    const newestTurn = conversation(page).getByText(`Past reply ${PAST_TURNS}.`, { exact: false });
    await expect(newestTurn).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => belowView(page), { timeout: 10_000 }).toBeLessThanOrEqual(1);
    expect(
      await scroller(page).evaluate((element) => element.scrollHeight > element.clientHeight * 2),
      "the seeded conversation is taller than the view",
    ).toBe(true);

    await syncNow(scenario);
    const rejected = conversation(page).getByRole("region", {
      name: "intervals.icu stopped accepting your sign-in",
      exact: true,
    });
    await expect(rejected).toBeVisible({ timeout: 30_000 });
    await expectNewestInView(page, rejected);
    await shot(page, "01-sync-problem-card-in-view");

    await openView(page, "Settings");
    scenario.backend.credentialRejected = false;
    await syncNowAndRereadSignIn(scenario);
    scenario.backend.credentialAnswered = true;
    await syncNow(scenario);
    await openView(page, "Coach");
    const notSyncing = conversation(page).getByRole("region", {
      name: /^intervals\.icu hasn’t synced since /u,
    });
    await expect(notSyncing).toBeVisible({ timeout: 30_000 });
    await expectNewestInView(page, notSyncing);
    await shot(page, "02-card-from-hidden-coach-in-view");

    await scroller(page).evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect.poll(() => belowView(page)).toBeGreaterThan(400);
    const { box } = newChatPage(page);
    await box.click();
    await box.pressSequentially("test", { delay: 20 });
    await box.press("Enter");
    const sent = conversation(page).getByText("test", { exact: true });
    await expect(sent).toBeVisible({ timeout: 30_000 });
    await expect(sent).toBeInViewport({ ratio: 1 });
    await shot(page, "03-sent-message-in-view");
  } finally {
    await stopFilm?.(join(evidence ?? "", "coach-follows-newest.webm")).catch(() => undefined);
    await close(scenario);
  }
});
