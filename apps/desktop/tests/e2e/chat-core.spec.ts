import { expect } from "@playwright/test";
import { openView } from "../helpers/coach-setup.js";
import { fakeCoachTest, type FakeCoachChat } from "../helpers/fake-coach-test.js";

const test = fakeCoachTest();

async function frames({ page }: FakeCoachChat) {
  return page.evaluate(() => {
    const boxOf = (selector: string): DOMRect => {
      const element = [...document.querySelectorAll(selector)].at(-1);
      if (element === undefined) throw new Error(`${selector} is not on the screen`);
      return element.getBoundingClientRect();
    };
    const conversation = boxOf('[role="log"]');
    const shell = boxOf(".composer-shell");
    return {
      replyClearsComposer: boxOf('[role="log"] article').bottom <= conversation.bottom + 1,
      composerClearsConversation: shell.top >= conversation.bottom - 1,
      composerInWindow: shell.left >= 0 && shell.right <= document.documentElement.clientWidth,
      scrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
}

const CLEAR = {
  replyClearsComposer: true,
  composerClearsConversation: true,
  composerInWindow: true,
  scrollsSideways: false,
};

test("streams a coach response through the visible Chat surface", async ({ chat }) => {
  const prompt = "How should I pace a steady indoor ride?";
  const firstDelta = "Start smoothly and keep the first minutes easy.";
  const secondDelta = " Then settle into a steady effort you could repeat.";
  const working = chat.log.getByRole("status").filter({ hasText: "Coach is replying…" });

  await chat.ask(prompt);
  await expect(chat.athleteMessages.getByText(prompt, { exact: true })).toBeVisible();
  await expect(working).toBeVisible();
  await expect(working.locator("svg.animate-spin")).toBeVisible();
  await expect(chat.stop).toBeVisible();

  chat.feed.write(firstDelta);
  await expect(chat.log.locator('[aria-busy="true"]')).toContainText(firstDelta);
  await expect(working).toHaveCount(0);
  chat.feed.write(secondDelta);
  await expect(chat.coachMessages).toContainText(`${firstDelta}${secondDelta}`);
  chat.feed.finishReply();

  await expect(chat.log.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(
    chat.coachMessages.getByText(`${firstDelta}${secondDelta}`, { exact: true }),
  ).toBeVisible();
  await expect(chat.log.getByRole("article")).toHaveCount(2);
  await expect(chat.send).toBeDisabled();
  await chat.box.fill("And the cooldown?");
  await expect(chat.send).toBeEnabled();
});

test("preserves a draft and an in-flight response across navigation", async ({ chat }) => {
  const { page, box, feed } = chat;
  const prompt = "Keep this cadence draft while I check Training.";
  const firstDelta = "Cadence can stay relaxed while you hold the same power.";
  const secondDelta = " Let comfort guide the exact number.";
  const finalText = `${firstDelta}${secondDelta}`;

  await box.fill(prompt);
  await openView(page, "Calendar");
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await openView(page, "Coach");
  await expect(page.getByRole("heading", { name: "Coach", exact: true })).toBeVisible();
  await expect(box).toHaveValue(prompt);

  await chat.ask(prompt, firstDelta);
  await expect(chat.coachMessages.getByText(firstDelta, { exact: true })).toBeVisible();

  await openView(page, "Calendar");
  feed.write(secondDelta);
  feed.finishReply();
  await openView(page, "Coach");
  await expect(chat.coachMessages.getByText(finalText, { exact: true })).toBeVisible();
  await expect(chat.athleteMessages.getByText(prompt, { exact: true })).toHaveCount(1);
  await expect(chat.log.getByRole("article")).toHaveCount(2);
  await expect(box).toHaveValue("");
  await expect(chat.send).toBeDisabled();
  await box.fill("And the cooldown?");
  await expect(chat.send).toBeEnabled();
});

test("keeps the latest reply clear while queued work shares the composer shell", async ({
  chat,
}) => {
  const { page, feed, fixture } = chat;
  const longReply = Array.from(
    { length: 24 },
    (_, index) => `Pacing detail ${index + 1} stays visible above the composer.`,
  ).join("\n\n");

  await chat.ask("Summarize the pacing details from our conversation.", longReply);
  await expect(page.getByText("Pacing detail 24 stays visible above the composer.")).toBeVisible();
  await chat.say("Also compare it with the longer ride.");
  await expect(page.getByRole("region", { name: "Queued messages, 1", exact: true })).toBeVisible();
  await expect(page.locator(".composer-shell").locator(chat.waiting)).toBeVisible();
  await expect.poll(() => frames(chat)).toEqual(CLEAR);

  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await fixture.setViewport(760, 760);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(760);
  await expect.poll(() => frames(chat)).toEqual(CLEAR);

  feed.finishReply();
  await expect(chat.stop).toHaveCount(0);
});
