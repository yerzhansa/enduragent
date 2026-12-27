import type { Locator, Page } from "@playwright/test";
import { fakeFeedbackMailbox } from "../helpers/fake-feedback-mailbox.js";
import { expect, STUB_KEY, STUB_REPLY, test } from "./fixtures/open-on-coach-desktop.js";

const NOTE = "The power chart is hard to read when a workout has many short steps.";
const SENT = "Thanks — we received your note.";
const FAILED = "Couldn't send that note. It's still in the box — try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function entry(page: Page): Locator {
  return page.getByRole("button", { name: "Feedback", exact: true });
}

async function openForm(page: Page): Promise<Locator> {
  await entry(page).click();
  const form = page.getByRole("dialog", { name: "Send feedback" });
  await expect(form).toBeVisible();
  return form;
}

function note(form: Locator): Locator {
  return form.getByRole("textbox", { name: "Your note" });
}

function press(form: Locator, name: string): Locator {
  return form.getByRole("button", { name, exact: true });
}

async function connectStubKey(page: Page): Promise<void> {
  const card = page.locator('[data-coach-card="setup"]');
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  await card.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = card.locator('[data-setup-panel="api-key"]');
  await panel.locator("#onboarding-llm-provider-coach").click();
  await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
  await panel.locator("#credential-deepseek-coach").fill(STUB_KEY);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(card.locator('[data-setup-row="ai"]')).toHaveCount(0, { timeout: 30_000 });
}

test.describe("The Feedback form", () => {
  test("a sent note is confirmed", async ({ openOnCoach }) => {
    const { page } = openOnCoach;
    const mailbox = await fakeFeedbackMailbox(openOnCoach.application);
    const form = await openForm(page);
    await expect(note(form), "the note field has the focus").toBeFocused();
    await expect(press(form, "Send"), "nothing to send yet").toBeDisabled();

    await note(form).fill(`  ${NOTE}\n`);
    await mailbox.hold();
    await press(form, "Send").click();
    await expect(press(form, "Sending…")).toBeVisible();
    await expect(press(form, "Cancel")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(form, "Escape does not close a form that is sending").toBeVisible();
    await mailbox.release();

    await expect(form.getByRole("status")).toHaveText(SENT);
    await expect(press(form, "Close")).toBeFocused();
    expect(await mailbox.received()).toEqual([
      { channel: "desktop", id: expect.stringMatching(UUID), text: NOTE },
    ]);
    await openOnCoach.shot("sent");

    await page.keyboard.press("Enter");
    await expect(form).toHaveCount(0);
    await expect(entry(page), "the focus is back on the button").toBeFocused();
    await expect(note(await openForm(page)), "a sent note is gone").toHaveValue("");
  });

  test("a failed note stays in the form", async ({ openOnCoach }) => {
    const { page } = openOnCoach;
    const mailbox = await fakeFeedbackMailbox(openOnCoach.application);
    await mailbox.answerWith(503);
    const form = await openForm(page);
    await note(form).fill(NOTE);
    await press(form, "Send").click();
    await expect(form.getByRole("alert")).toHaveText(FAILED);
    await expect(note(form)).toHaveValue(NOTE);
    expect((await mailbox.received()).length, "the note did leave for the mailbox").toBeGreaterThan(
      0,
    );
    await openOnCoach.shot("failed");

    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
    await expect(entry(page), "the focus is back on the button").toBeFocused();
    const again = await openForm(page);
    await expect(note(again), "closing the form keeps an unsent note").toHaveValue(NOTE);

    await mailbox.answerWith(204);
    await press(again, "Send").click();
    await expect(again.getByRole("status")).toHaveText(SENT);
    expect((await mailbox.received()).at(-1)).toMatchObject({ text: NOTE });
  });

  test("the form works with no AI", async ({ openOnCoach }) => {
    const { page } = openOnCoach;
    const mailbox = await fakeFeedbackMailbox(openOnCoach.application);
    await expect(
      page.locator('[data-coach-card="setup"] [data-setup-row="ai"]'),
      "setup is not finished: no AI is connected",
    ).toBeVisible();
    const form = await openForm(page);
    await note(form).fill(NOTE);
    await press(form, "Send").click();
    await expect(form.getByRole("status")).toHaveText(SENT);
    expect(await mailbox.received()).toHaveLength(1);
  });

  test("the Coach gets no message", async ({ openOnCoach }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    const mailbox = await fakeFeedbackMailbox(openOnCoach.application);
    await connectStubKey(page);
    await expect
      .poll(() => usageEvents.map(({ event }) => event), { timeout: 30_000 })
      .toContain("provider_connected");
    const eventsBefore = usageEvents.length;

    const form = await openForm(page);
    await note(form).fill(NOTE);
    await press(form, "Send").click();
    await expect(form.getByRole("status")).toHaveText(SENT);
    await press(form, "Close").click();
    expect(await mailbox.received()).toHaveLength(1);

    const conversation = page.getByRole("log", { name: "Coach conversation" });
    await page.locator("#message").fill("How’s my form this week?");
    await page.locator("#message").press("Enter");
    await expect(
      conversation.getByText(STUB_REPLY, { exact: true }),
      "a Chat message does reach the Coach",
    ).toBeVisible({ timeout: 30_000 });
    expect(modelRequests.some((request) => request.body.includes("How’s my form this week?"))).toBe(
      true,
    );
    expect(modelRequests.filter((request) => request.body.includes(NOTE))).toEqual([]);
    await expect(conversation).not.toContainText(NOTE);

    await expect
      .poll(() => usageEvents.slice(eventsBefore).map(({ event }) => event), { timeout: 30_000 })
      .toContain("coach_reply_finished");
    const after = usageEvents.slice(eventsBefore);
    expect(
      after.map(({ event }) => event).filter((event) => event !== "control_used"),
      "the note is counted as opened and sent, and only the Chat message reaches the Coach",
    ).toEqual(["feedback_opened", "feedback_sent", "message_sent", "coach_reply_finished"]);
    expect(JSON.stringify(after), "no event carries the note").not.toContain(NOTE);
  });
});
