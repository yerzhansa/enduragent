import { expect, type Locator } from "@playwright/test";
import { fakeCoachTest, type FakeCoachChat } from "../helpers/fake-coach-test.js";

const MESSAGE = "Give me easy rides and a checklist";
const HEADING = "Easy rides this week";
const HELD_MARKER = `## ${HEADING}\n\n- Coffee-stop spin\n-`;
const AFTER_MARKER = [
  " Flat riverside roll\n\n",
  "1. Check the format\n",
  "2. Check the list\n\n",
  "Read more at [example.com](https://example.com).",
] as const;
const LONG_REPLY = Array.from({ length: 40 }, (_, index) =>
  index % 8 === 0
    ? `## Block ${index / 8 + 1}\n\n`
    : `- Ride ${index} easy, keep cadence smooth and fuel every forty minutes.\n`,
);

const test = fakeCoachTest();

function replyText({ coachMessages }: FakeCoachChat): Locator {
  return coachMessages.last().locator(".chat-message__text");
}

async function replyStyles(text: Locator) {
  return text.evaluate((host) => {
    const resolve = (value: string): string => {
      const probe = document.createElement("span");
      probe.style.color = value;
      host.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const ul = host.querySelector("ul");
    const ol = host.querySelector("ol");
    const link = host.querySelector("a");
    if (ul === null || ol === null || link === null) {
      throw new Error("The coach reply did not render a bulleted list, a numbered list and a link");
    }
    const linkStyle = getComputedStyle(link);
    return {
      ulMarker: getComputedStyle(ul).listStyleType,
      olMarker: getComputedStyle(ol).listStyleType,
      ulInset: getComputedStyle(ul).paddingInlineStart,
      markerColor: getComputedStyle(ul.querySelector("li")!, "::marker").color,
      linkColor: linkStyle.color,
      linkWeight: linkStyle.fontWeight,
      linkDecoration: linkStyle.textDecorationLine,
      linkOffset: linkStyle.textUnderlineOffset,
      brand: resolve("var(--brand)"),
      ink: resolve("var(--ink)"),
      ink2: resolve("var(--ink-2)"),
    };
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`a finished coach reply shows list markers and a visible link in ${colorScheme} mode`, async ({
    chat,
  }, testInfo) => {
    const { page, feed } = chat;
    await page.emulateMedia({ colorScheme });
    await chat.ask(MESSAGE);
    feed.finishReply([HELD_MARKER, ...AFTER_MARKER].join(""));
    const text = replyText(chat);
    await expect(text.getByRole("link", { name: "example.com" })).toBeVisible();
    await expect(chat.stop).toHaveCount(0);

    const styles = await replyStyles(text);
    expect(styles.ulMarker, "Bulleted list items show no bullet").toBe("disc");
    expect(styles.olMarker, "Numbered list items show no number").toBe("decimal");
    expect(styles.ulInset, "Lists lose their inset").toBe("24px");
    expect(styles.markerColor, "List markers are not the secondary ink").toBe(styles.ink2);
    expect(styles.linkColor, "The link looks like body text, not a link").toBe(styles.brand);
    expect(styles.linkWeight, "The link looks like bold text").toBe("400");
    expect(styles.linkDecoration, "The link is not underlined").toBe("underline");
    expect(styles.linkOffset).toBe("2px");

    await text.getByRole("link", { name: "example.com" }).hover();
    await expect
      .poll(() => text.getByRole("link").evaluate((link) => getComputedStyle(link).color))
      .toBe(styles.ink);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: testInfo.outputPath(`reply-${colorScheme}.png`) });
  });
}

test("a streaming coach reply is formatted as it arrives and does not reflow when it finishes", async ({
  chat,
}, testInfo) => {
  const { page, feed } = chat;
  await chat.ask(MESSAGE, HELD_MARKER);
  const text = replyText(chat);
  await expect(
    text.getByRole("heading", { name: HEADING }),
    "The streaming reply shows raw '## ' markdown instead of a heading",
  ).toBeVisible();
  await expect(text.locator("li"), "The streaming reply shows raw '- ' items").toHaveCount(1);
  await expect(text).not.toContainText("##");
  await expect(
    text,
    "A half-typed list marker shows as a stray '-' before its item arrives",
  ).not.toHaveText(/-\s*$/u);
  await page.screenshot({ path: testInfo.outputPath("streaming-held-marker.png") });

  for (const delta of AFTER_MARKER) feed.write(delta);
  await expect(text.getByRole("link", { name: "example.com" })).toBeVisible();
  await expect(text.locator("li")).toHaveCount(4);
  const drawn = () =>
    replyText(chat).evaluate((host) => ({
      html: host.innerHTML,
      height: host.getBoundingClientRect().height,
    }));
  const streamed = await drawn();

  feed.finishReply();
  await expect(chat.stop).toHaveCount(0);
  const finished = await drawn();
  expect(finished.html, "The reply re-renders into different markup when it finishes").toBe(
    streamed.html,
  );
  expect(finished.height, "The reply jumps in height when it finishes").toBe(streamed.height);
  await page.screenshot({ path: testInfo.outputPath("finished.png") });
});

test("a long streaming coach reply keeps the newest line in view", async ({ chat }, testInfo) => {
  const { page, feed, log } = chat;
  await chat.ask(MESSAGE);
  for (const delta of LONG_REPLY) feed.write(delta);
  const text = replyText(chat);
  await expect(text.locator("li")).toHaveCount(35);
  expect(await log.evaluate((view) => view.scrollHeight > view.clientHeight)).toBe(true);
  await expect
    .poll(() => log.evaluate((view) => view.scrollHeight - view.scrollTop - view.clientHeight), {
      message: "The transcript stops following the streaming reply",
    })
    .toBeLessThanOrEqual(1);
  await expect(text.locator("li").last()).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("long-streaming.png") });
});
