import { expect } from "@playwright/test";
import { fakeCoachTest } from "../helpers/fake-coach-test.js";

const MESSAGE = "Explain why this week has two rest days";
const PARTIAL_REPLY = "Two rest days give your legs time";
const STOPPED_COPY = "Response stopped, and the part already written is kept.";

const test = fakeCoachTest();

test("a second Stop press stops the reply after the coach refused the first", async ({
  chat,
}, testInfo) => {
  const { page, feed, stop } = chat;
  await chat.ask(MESSAGE, PARTIAL_REPLY);
  await expect(page.getByText(PARTIAL_REPLY, { exact: true })).toBeVisible();

  feed.answer(({ kind }) =>
    kind === "stop" ? { status: "refused", reason: "stop-failed" } : undefined,
  );
  await stop.click();
  await expect.poll(() => feed.actions.filter(({ kind }) => kind === "stop")).toHaveLength(1);
  await expect(stop, "Stop leaves the screen after the coach refused it").toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("refused.png") });

  feed.answer(null);
  await stop.click();
  await expect(
    chat.notice.getByText(STOPPED_COPY),
    "The athlete presses Stop a second time and the reply keeps going",
  ).toBeVisible();
  expect(feed.actions.filter(({ kind }) => kind === "stop")).toHaveLength(2);
  await expect(stop).toHaveCount(0);
  await expect(page.getByText(PARTIAL_REPLY, { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("stopped.png") });
});

test("Stop stops the reply when the coach accepts the first press", async ({ chat }, testInfo) => {
  const { page, feed } = chat;
  await chat.ask(MESSAGE, PARTIAL_REPLY);
  await expect(page.getByText(PARTIAL_REPLY, { exact: true })).toBeVisible();
  await chat.stop.click();

  await expect(chat.notice.getByText(STOPPED_COPY)).toBeVisible();
  expect(feed.actions.filter(({ kind }) => kind === "stop")).toHaveLength(1);
  await page.screenshot({ path: testInfo.outputPath("stopped.png") });
});
