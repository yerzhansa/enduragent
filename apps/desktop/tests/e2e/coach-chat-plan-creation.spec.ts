import { expect, test, type Locator, type Page } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import {
  coachInFeed,
  launchNewChatFlow,
  startCreationFromCalendar,
  type NewChatFlow,
} from "../helpers/new-chat-plan-creation.js";
import { draftCard, draftChip, pickFocus, stepCard } from "../helpers/plan-creation-flow.js";

async function isInViewport(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const view = element.closest('[role="log"]')?.getBoundingClientRect();
    return view !== undefined && box.bottom > view.top && box.top < view.bottom;
  });
}

const discards = (page: Page): Locator =>
  page.getByRole("button", { name: "Discard", exact: true });

async function oneDiscardIn(page: Page, card: Locator, where: string): Promise<void> {
  await expect(card).toBeVisible();
  await expect(discards(page), `${where}: one Discard on the page`).toHaveCount(1);
  await expect(card.getByRole("button", { name: "Discard", exact: true })).toBeVisible();
}

async function toDraft(scenario: NewChatFlow): Promise<void> {
  const { page, backend } = scenario;
  await startCreationFromCalendar(page);
  await backend.seedUsualWeekHistory();
  await pickFocus(page, "General fitness");
  await stepCard(page, "week").getByRole("button", { name: "Looks right", exact: true }).click();
  await stepCard(page, "limits").getByRole("button", { name: "Skip", exact: true }).click();
  await expect(draftCard(page)).toBeVisible();
}

async function withFtp(backend: NewChatFlow["backend"]): Promise<void> {
  await backend.syncFtp();
  await backend.landIcuEstimates([19980104], 276);
}

test("every step and the Draft have exactly one Discard, inside the card", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchNewChatFlow(playwright, testInfo, withFtp);
  try {
    const { page, backend, feed } = scenario;
    const chat = newChatPage(page);
    await startCreationFromCalendar(page);
    await backend.seedUsualWeekHistory();
    await expect(page.locator("[data-page-header]")).toHaveText("Coach");
    await oneDiscardIn(page, stepCard(page, "goal"), "Goal step");
    await expect(page.getByText("1 waiting", { exact: true })).toBeVisible();
    await chat.box.focus();
    await page.getByRole("button", { name: "Review the oldest of 1 waiting" }).click();
    await expect(
      stepCard(page, "goal").getByRole("heading", { name: /What are you training for\?/u }),
      "Review opens Plan creation on its step",
    ).toBeFocused();
    await chat.say("Does a Plan fit around my holidays?");
    await expect.poll(() => feed.actions.filter(({ kind }) => kind === "send").length).toBe(1);

    await pickFocus(page, "General fitness");
    await oneDiscardIn(page, stepCard(page, "week"), "Week step");
    await stepCard(page, "week").getByRole("button", { name: "Looks right", exact: true }).click();
    await oneDiscardIn(page, stepCard(page, "limits"), "Limits step");
    await stepCard(page, "limits").getByRole("button", { name: "Skip", exact: true }).click();
    await oneDiscardIn(page, draftCard(page), "Draft");

    await page.locator('[data-parity="draft.answer.week"]').getByRole("button").click();
    await expect(
      stepCard(page, "week").getByRole("button", { name: "Back to Draft" }),
    ).toBeVisible();
    await oneDiscardIn(page, stepCard(page, "week"), "Week step opened from the Draft");
    await stepCard(page, "week").getByRole("button", { name: "Back to Draft" }).click();
    await oneDiscardIn(page, draftCard(page), "Draft again");

    await draftCard(page).getByRole("button", { name: "Discard", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "Discard this Plan creation?" });
    await confirm.getByRole("button", { name: "Discard creation", exact: true }).click();
    await expect(page.getByText("Plan creation discarded", { exact: true })).toBeVisible();
    await expect(draftCard(page)).toHaveCount(0);
    await expect(discards(page)).toHaveCount(0);
    expect(await backend.card()).toBeNull();
  } finally {
    await scenario.finish();
  }
});

test("the key notice shows while Plan creation is open", async ({ playwright }, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchNewChatFlow(playwright, testInfo, withFtp);
  try {
    const { page, feed } = scenario;
    const chat = newChatPage(page);
    await toDraft(scenario);
    feed.show({ sending: { kind: "ai-refused", failure: "auth", provider: "openrouter" } });
    await expect(chat.notice).toContainText("OpenRouter didn’t accept this key.");
    await expect(draftCard(page)).toBeVisible();
    await expect(chat.box).toHaveAttribute("placeholder", "Ask your coach to change this Draft");
    await chat.say("Can you add a rest week in January?");
    await expect(chat.log).toContainText("Can you add a rest week in January?");
    await expect(chat.log).toContainText("waits until your AI works");
    await expect(chat.box).toBeEnabled();
  } finally {
    await scenario.finish();
  }
});

test("a question sent at the Draft and its reply come into view", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchNewChatFlow(playwright, testInfo, withFtp);
  try {
    const { page, feed, fixture } = scenario;
    const chat = newChatPage(page);
    await toDraft(scenario);
    for (const width of [1280, 760]) {
      await fixture.setViewport(width, 820);
      await page.setViewportSize({ width, height: 820 });
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
              return window.innerWidth;
            }),
          { message: `${width} px: the Chat has laid out the new width before End` },
        )
        .toBe(width);
      await chat.log.press("End");
      await expect
        .poll(
          () => chat.log.evaluate((log) => log.scrollHeight - log.scrollTop - log.clientHeight),
          { message: `${width} px: the smooth End scroll has reached the end` },
        )
        .toBeLessThanOrEqual(2);
      await expect(draftCard(page).getByRole("button", { name: "Activate Plan" })).toBeInViewport();

      const question = `Does a Plan fit around my holidays at ${width} px?`;
      const sent = feed.actions.length;
      await chat.say(question);
      const mine = chat.athleteMessages.filter({ hasText: question });
      await expect(mine, `${width} px: my message comes into view`).toBeInViewport();
      await expect(chat.log).toHaveAttribute("aria-live", "polite");

      const send = feed.actions.slice(sent).find((action) => action.kind === "send");
      if (send?.kind !== "send") throw new Error("the question was not sent");
      feed.startReply([{ messageId: send.submissionId, text: question, attachments: [] }]);
      const answer = `Yes, at ${width} px the Plan works around your holidays.`;
      feed.finishReply(answer);
      const reply = chat.coachMessages.filter({ hasText: answer });
      await expect(reply, `${width} px: the Coach's reply comes into view`).toBeInViewport();
      await expect(mine, `${width} px: my message stays in view`).toBeInViewport();
      await expect(chat.log).toHaveAttribute("aria-live", "polite");
      await page.screenshot({ path: testInfo.outputPath(`reply-in-view-${width}.png`) });
    }
  } finally {
    await scenario.finish();
  }
});

test("the Coach changes the open Draft in place", async ({ playwright }, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchNewChatFlow(playwright, testInfo, withFtp);
  try {
    const { page } = scenario;
    const chat = newChatPage(page);
    await toDraft(scenario);
    await expect(draftChip(page, /^Longest 3 h$/u)).toBeVisible();

    const coach = coachInFeed(scenario);
    coach.onMessage("Make my longest ride 4 hours", "Your longest ride is now 4 hours.", {
      kind: "week",
      longestWorkoutHours: 4,
    });
    await chat.say("Make my longest ride 4 hours");
    await expect(chat.coachMessages).toContainText("Your longest ride is now 4 hours.");
    expect(coach.results.map(({ status }) => status)).toEqual(["changed"]);
    await expect(draftChip(page, /^Longest 4 h$/u)).toBeVisible();
    await expect(draftCard(page), "the same Draft card, changed in place").toHaveCount(1);
    await expect(page.locator('[data-parity="draft.answer.week"]')).toContainText("longest 4 h");

    const reply = chat.coachMessages.filter({ hasText: "Your longest ride is now 4 hours." });
    await chat.log.focus();
    for (let press = 0; press < 20 && !(await isInViewport(reply)); press += 1)
      await page.keyboard.press("PageUp");
    await expect(
      reply,
      "the reply above the Draft is reachable with the keyboard",
    ).toBeInViewport();
    await page.keyboard.press("End");
    await expect(draftCard(page).getByRole("button", { name: "Activate Plan" })).toBeInViewport();
    await reply.scrollIntoViewIfNeeded();
    await expect(reply, "the reply above the Draft is reachable by scrolling").toBeInViewport();
    const [said, draft] = await Promise.all([reply.boundingBox(), draftCard(page).boundingBox()]);
    expect(said !== null && draft !== null && said.y + said.height <= draft.y, "no overlap").toBe(
      true,
    );
    await page.screenshot({ path: testInfo.outputPath("reply-above-draft.png") });
  } finally {
    await scenario.finish();
  }
});
