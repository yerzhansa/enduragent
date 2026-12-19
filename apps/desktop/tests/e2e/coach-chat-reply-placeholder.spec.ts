import { expect, type Page } from "@playwright/test";
import { fakeCoachTest } from "../helpers/fake-coach-test.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";
import { newChatPage, type NewChatPage } from "../helpers/new-chat-page.js";
import type { NewChatFeed } from "../helpers/new-chat-feed.js";
import { draftCard, pickFocus, stepCard } from "../helpers/plan-creation-flow.js";

const test = fakeCoachTest();
const IDLE = "Message your coach";
const DRAFT = "Ask your coach to change this Draft";
const THINKING = "Coach is replying…";
const READING = "Checking your training data…";
const INK_2 = {
  light: { token: "#57636e", rgb: "rgb(87, 99, 110)" },
  dark: { token: "#93a0af", rgb: "rgb(147, 160, 175)" },
} as const;

async function sendByKeyboard(page: Page, chat: NewChatPage, text: string): Promise<void> {
  await chat.box.focus();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

function holdReply(feed: NewChatFeed): void {
  feed.answer((action) => {
    if (action.kind !== "send") return undefined;
    feed.startReply([{ messageId: action.submissionId, text: action.text, attachments: [] }]);
    return { status: "accepted" };
  });
}

async function expectRunningReply(
  chat: NewChatPage,
  placeholder: string,
  colorScheme: keyof typeof INK_2,
): Promise<void> {
  const working = chat.log.getByRole("status").filter({ hasText: THINKING });
  await expect(working, "the status line outside the box says the coach is replying").toBeVisible();
  await expect(chat.stop).toBeVisible();
  await expect(chat.box, "the box keeps its usual hint").toHaveAttribute(
    "placeholder",
    placeholder,
  );
  await expect(chat.box).toHaveAccessibleName(IDLE);
  const hint = await chat.box.evaluate((box) => ({
    color: getComputedStyle(box, "::placeholder").color,
    ink2: getComputedStyle(box).getPropertyValue("--ink-2").trim(),
  }));
  expect(hint.ink2).toBe(INK_2[colorScheme].token);
  expect(hint.color, "the hint is drawn in --ink-2").toBe(INK_2[colorScheme].rgb);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the box keeps its usual hint while the coach replies (${colorScheme})`, async ({
    chat,
  }, testInfo) => {
    const { page, feed } = chat;
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    holdReply(feed);
    await sendByKeyboard(page, chat, "How should I pace a steady indoor ride?");
    await expect(chat.log.getByRole("status").filter({ hasText: THINKING })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`reply-running-${colorScheme}.png`) });
    await expectRunningReply(chat, IDLE, colorScheme);

    const reply = feed.state().reply;
    if (reply === null) throw new Error("the reply is not running");
    feed.show({ reply: { ...reply, activity: "reading-data" } });
    await expect(chat.log.getByRole("status").filter({ hasText: READING })).toBeVisible();
    await expect(chat.box).toHaveAttribute("placeholder", IDLE);

    feed.finishReply("Keep it steady.");
    await expect(chat.coachMessages).toContainText(["Keep it steady."]);
    await expect(chat.log.getByRole("status").filter({ hasText: READING })).toHaveCount(0);
    await expect(chat.box).toHaveAttribute("placeholder", IDLE);
  });
}

test("the box keeps the Draft hint while the coach replies at the Draft", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
    await backend.syncFtp();
    await backend.landIcuEstimates([19980104], 276);
  });
  try {
    const { page, backend, feed } = scenario;
    const chat = newChatPage(page);
    await startCreationFromCalendar(page);
    await backend.seedUsualWeekHistory();
    await pickFocus(page, "General fitness");
    await stepCard(page, "week").getByRole("button", { name: "Looks right", exact: true }).click();
    await stepCard(page, "limits").getByRole("button", { name: "Skip", exact: true }).click();
    await expect(draftCard(page)).toBeVisible();
    await expect(chat.box).toHaveAttribute("placeholder", DRAFT);

    holdReply(feed);
    await sendByKeyboard(page, chat, "Can you add a rest week in January?");
    await expect(chat.log.getByRole("status").filter({ hasText: THINKING })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("draft-reply-running-light.png") });
    await expectRunningReply(chat, DRAFT, "light");
  } finally {
    await scenario.finish();
  }
});
