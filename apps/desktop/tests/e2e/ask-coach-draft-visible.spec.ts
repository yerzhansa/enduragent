import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  openWorkoutCard,
  rideKey,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

const TEST_REQUEST = "Please add a 20-minute FTP test to my Plan, so we can check my FTP.";
const RIDE_QUESTION = /^What do you make of my ride “Synthetic road ride” on [^\n]+\?$/u;

interface ComposerView {
  readonly value: string;
  readonly focused: boolean;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
  readonly questionTop: number;
  readonly questionBottom: number;
}

async function composerView(page: Page, question: string): Promise<ComposerView> {
  return page.evaluate((text) => {
    const input = document.querySelector("textarea#message");
    if (!(input instanceof HTMLTextAreaElement)) throw new TypeError("composer missing");
    const start = input.value.lastIndexOf(text);
    if (text.length === 0 || start < 0) throw new TypeError("the question is not in the draft");
    const style = getComputedStyle(input);
    const mirror = document.createElement("div");
    for (const property of [
      "boxSizing",
      "borderTopWidth",
      "borderRightWidth",
      "borderBottomWidth",
      "borderLeftWidth",
      "borderStyle",
      "paddingTop",
      "paddingRight",
      "paddingBottom",
      "paddingLeft",
      "fontFamily",
      "fontSize",
      "fontWeight",
      "fontStyle",
      "fontFeatureSettings",
      "fontVariationSettings",
      "letterSpacing",
      "lineHeight",
      "tabSize",
      "textTransform",
      "textIndent",
      "wordSpacing",
    ] as const) {
      mirror.style[property] = style[property];
    }
    Object.assign(mirror.style, {
      position: "absolute",
      visibility: "hidden",
      top: "0",
      left: "-10000px",
      width: `${input.clientWidth + input.clientLeft * 2}px`,
      whiteSpace: "pre-wrap",
      overflowWrap: "break-word",
    });
    mirror.textContent = input.value.slice(0, start);
    const marker = document.createElement("span");
    marker.textContent = input.value.slice(start, start + text.length);
    mirror.append(marker, input.value.slice(start + text.length));
    document.body.append(mirror);
    const box = mirror.getBoundingClientRect();
    const rects = Array.from(marker.getClientRects());
    mirror.remove();
    return {
      value: input.value,
      focused: document.activeElement === input,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
      scrollTop: input.scrollTop,
      clientHeight: input.clientHeight,
      scrollHeight: input.scrollHeight,
      questionTop: Math.min(...rects.map((rect) => rect.top)) - box.top - input.clientTop,
      questionBottom: Math.max(...rects.map((rect) => rect.bottom)) - box.top - input.clientTop,
    };
  }, question);
}

const IN_VIEW = { atEnd: true, questionVisible: true, focused: true, caretAtEnd: true };

function inView(view: ComposerView) {
  return {
    atEnd: view.scrollTop + view.clientHeight >= view.scrollHeight - 1,
    questionVisible:
      view.questionTop >= view.scrollTop - 1 &&
      view.questionBottom <= view.scrollTop + view.clientHeight + 1,
    focused: view.focused,
    caretAtEnd:
      view.selectionStart === view.value.length && view.selectionEnd === view.value.length,
  };
}

async function expectQuestionInView(page: Page, question: string) {
  let view = await composerView(page, question);
  await expect
    .poll(async () => {
      view = await composerView(page, question);
      return inView(view);
    })
    .toEqual(IN_VIEW)
    .catch(() => undefined);
  expect
    .soft(
      inView(view),
      `the button-made question is not in view in the composer: scrollTop ${view.scrollTop}, clientHeight ${view.clientHeight}, scrollHeight ${view.scrollHeight}, question ${view.questionTop}–${view.questionBottom}, caret ${view.selectionStart}–${view.selectionEnd} of ${view.value.length}`,
    )
    .toEqual(IN_VIEW);
}

async function expectTranscriptAtLatest(page: Page) {
  await expect
    .configure({ soft: true })
    .poll(
      () =>
        page.evaluate(() => {
          const host = document.querySelector("main.conversation");
          if (!(host instanceof HTMLElement)) throw new TypeError("conversation missing");
          return host.scrollHeight - host.scrollTop - host.clientHeight;
        }),
      { message: "the transcript does not show the latest message" },
    )
    .toBeLessThanOrEqual(1);
}

async function scrollTranscriptToTop(page: Page) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  await page.evaluate(() => {
    const host = document.querySelector("main.conversation");
    if (!(host instanceof HTMLElement)) throw new TypeError("conversation missing");
    host.scrollTop = 0;
  });
  await expect(page.getByText("Earlier question 1 about my training week.")).toBeInViewport();
  await expect(page.getByText(/^Earlier answer 8\./u)).not.toBeInViewport();
}

async function watchSentTextShownTwice(page: Page, text: string): Promise<() => Promise<boolean>> {
  await page.evaluate((sent) => {
    const probe = window as unknown as { sentTextShownTwice?: boolean };
    probe.sentTextShownTwice = false;
    const shownIn = (selector: string) =>
      [...document.querySelectorAll(selector)].some((node) => node.textContent?.includes(sent));
    new MutationObserver(() => {
      if (shownIn(".chat-message__text") && shownIn(".chat-queue__text")) {
        probe.sentTextShownTwice = true;
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }, text);
  return () =>
    page.evaluate(
      () => (window as unknown as { sentTextShownTwice?: boolean }).sentTextShownTwice === true,
    );
}

async function recorded(scenario: Scenario, testInfo: TestInfo, run: () => Promise<void>) {
  const context = scenario.browser.contexts()[0];
  if (context === undefined) throw new TypeError("Playwright did not find the Electron context");
  const stop = await recordScreencast(context, scenario.page, { testInfo });
  try {
    await run();
  } finally {
    await stop(testInfo.outputPath("video.webm")).catch(() => undefined);
  }
}

async function openActivityReview(page: Page) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

async function askAboutRide(page: Page): Promise<string> {
  await openActivityReview(page);
  await page.getByRole("button", { name: "Ask the coach about this ride", exact: true }).click();
  const composer = page.locator("textarea#message");
  await expect(composer).toBeVisible();
  const question = (await composer.inputValue()).split("\n\n").at(-1) ?? "";
  expect(question).toMatch(RIDE_QUESTION);
  return question;
}

test.describe("Ask the coach after another button made the Chat draft", () => {
  test("shows the ride question, the caret and the latest message after Plan a 20-minute test made the draft", async ({
    playwright,
  }, testInfo) => {
    const today = 19980301;
    const scenario = await launch(
      playwright,
      async (backend) => {
        const seed = await backend.seedActiveTraining();
        if (seed.planId === null) throw new TypeError("Training Plan was not activated");
        await backend.calendarIdle();
        backend.setCivilDate(isoDay(today));
        await backend.seedCalendarRide({
          key: rideKey(1),
          dateKey: addCivilDays(today, -1),
          name: "Synthetic road ride",
          movingS: 3_600,
          distanceM: 28_000,
        });
        backend.icuFtp.settings = {
          id: 77,
          ftp: 268,
          indoorFtp: null,
          updated: `${isoDay(addCivilDays(today, -60))}T08:00:00.120+00:00`,
        };
        await backend.syncFtp();
        await backend.landIcuEstimates(
          Array.from({ length: 14 }, (_, offset) => addCivilDays(today, -offset)),
          291,
        );
        backend.icuFtp.settings = {
          id: 77,
          ftp: 282,
          indoorFtp: null,
          updated: `${isoDay(addCivilDays(today, -20))}T18:02:00.345+00:00`,
        };
        await backend.syncFtp();
        for (let index = 1; index <= 8; index += 1) {
          backend.addPastTurn({
            turnId: `turn-earlier-${index}`,
            completedAt: `${isoDay(addCivilDays(today, index - 10))}T08:00:00.000Z`,
            athleteText: `Earlier question ${index} about my training week.`,
            coachText: `Earlier answer ${index}. Keep the easy rides easy and sleep well before the long ride.`,
          });
        }
        return isoDay(today);
      },
      "light",
      { keepsDraftText: true },
    );
    try {
      await recorded(scenario, testInfo, async () => {
        const page = scenario.page;
        const composer = page.locator("textarea#message");
        await expect(composer).toBeVisible();
        await expect(page.getByText(/^Earlier answer 8\./u)).toBeInViewport();
        await scrollTranscriptToTop(page);

        await openActivityReview(page);
        await page.locator("[data-ride-ftp]").getByRole("button", { name: "FTP history" }).click();
        await page
          .getByRole("complementary", { name: "FTP" })
          .getByRole("region", { name: "The coach’s FTP proposal" })
          .getByRole("button", { name: "Plan a 20-minute test" })
          .click();
        await expect(composer).toHaveValue(TEST_REQUEST);
        await expect(
          page.locator("[data-plan-change-composer-bar]"),
          "Plan a 20-minute test put Chat into Plan-change mode",
        ).toHaveCount(0);
        expect(scenario.backend.chatSubmissions, "Plan a 20-minute test sent a message").toBe(0);
        await expectQuestionInView(page, TEST_REQUEST);
        await expectTranscriptAtLatest(page);
        await snap(scenario, "ask-coach-test-request");

        await scrollTranscriptToTop(page);
        const question = await askAboutRide(page);
        await expect(composer).toHaveValue(`${TEST_REQUEST}\n\n${question}`);
        await snap(scenario, "ask-coach-ride-question");
        await expectQuestionInView(page, question);
        await expectTranscriptAtLatest(page);
        expect(scenario.backend.chatSubmissions, "asking the coach sent a message").toBe(0);
      });
    } finally {
      await close(scenario);
    }
  });

  test("shows the ride question after the Calendar Ask made a Plan-change draft, and sends it to Chat", async ({
    playwright,
  }, testInfo) => {
    const monday = 19980105;
    const earlierDraft = "Should I add an easy spin before the weekend?";
    const scenario = await launch(
      playwright,
      async (backend) => {
        const seed = await backend.seedActiveTraining();
        if (seed.planId === null) throw new TypeError("Training Plan was not activated");
        await backend.calendarIdle();
        await backend.recordSuccessfulSync(Date.parse(`${isoDay(monday)}T06:00:00Z`));
        await backend.seedCalendarRide({
          key: rideKey(1),
          dateKey: addCivilDays(monday, -1),
          name: "Synthetic road ride",
          movingS: 3_600,
          distanceM: 28_000,
        });
        return isoDay(monday);
      },
      "light",
      { keepsDraftText: true, turnStartDelayMs: 1_000 },
    );
    try {
      await recorded(scenario, testInfo, async () => {
        const page = scenario.page;
        const composer = page.locator("textarea#message");
        const changeBar = page.locator("[data-plan-change-composer-bar]");
        await expect(composer).toBeVisible();
        await composer.fill(earlierDraft);

        await openCalendar(scenario);
        await openWorkoutCard(page, page.locator("[data-workout-id]").first());
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
          .click();
        await expect(composer).toHaveValue(
          /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u,
        );
        await expect(changeBar).toContainText("Your earlier draft comes back after this change.");
        await expectQuestionInView(page, await composer.inputValue());
        await snap(scenario, "ask-coach-calendar-change");

        const question = await askAboutRide(page);
        await expect(composer, "the ride question did not go after the earlier draft").toHaveValue(
          `${earlierDraft}\n\n${question}`,
        );
        await expect(changeBar, "the ride question stayed in Plan-change mode").toHaveCount(0);
        await expectQuestionInView(page, question);
        await snap(scenario, "ask-coach-calendar-then-ride");

        const previews = () =>
          scenario.backend.creationRequests.filter(
            (request) => request.method === "plan_change.preview",
          ).length;
        const shownTwice = await watchSentTextShownTwice(page, question);
        await page.getByRole("button", { name: "Send message", exact: true }).click();
        const conversation = page.getByRole("log", { name: "Coach conversation" });
        await expect(conversation.getByText(question)).toBeVisible();
        await snap(scenario, "ask-coach-ride-question-sent");
        await expect(composer, "the composer kept the sent ride question").toHaveValue("");
        await expect.poll(() => scenario.backend.chatSubmissions).toBeGreaterThanOrEqual(1);
        await expect(conversation.getByText(question)).toHaveCount(1);
        await expect(
          page.getByRole("region", { name: /^Queued messages, /u }),
          "the sent ride question stayed in Queued messages",
        ).toHaveCount(0);
        expect(
          await shownTwice(),
          "the sent ride question showed in the conversation and in Queued messages at once",
        ).toBe(false);
        expect(previews(), "the ride question went into a Plan-change request").toBe(0);
      });
    } finally {
      await close(scenario);
    }
  });
});
