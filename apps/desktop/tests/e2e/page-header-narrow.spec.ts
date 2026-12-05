import { expect, test, type Page } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { close, isoDay, launch, minutesOf, rideKey, snap } from "../helpers/calendar-app.js";

interface ButtonMetrics {
  readonly text: string;
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
  readonly clippedTop: boolean;
  readonly clippedBottom: boolean;
  readonly clippedLeft: boolean;
  readonly clippedRight: boolean;
}

interface HeaderMetrics {
  readonly viewportWidth: number;
  readonly pageWidth: number;
  readonly header: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
    readonly width: number;
    readonly height: number;
  };
  readonly title: {
    readonly text: string;
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
    readonly width: number;
    readonly height: number;
    readonly lineCount: number;
  };
  readonly subtitle: {
    readonly text: string;
    readonly slotWidth: number;
    readonly textWidth: number;
    readonly textHeight: number;
    readonly visuallyHidden: boolean;
    readonly truncated: boolean;
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly describedByMatches: boolean;
  } | null;
  readonly buttons: readonly ButtonMetrics[];
}

const MAX_FRAMES_FOR_HEADER_TO_SETTLE = 10;

async function waitForDrawnFrameSeenByResizeObserver(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const observer = new ResizeObserver(() => {
          observer.disconnect();
          resolve();
        });
        observer.observe(document.documentElement);
      }),
  );
}

async function waitUntilHeaderMatchesAcrossTwoDrawnFrames(
  page: Page,
  width: number,
): Promise<void> {
  await waitForDrawnFrameSeenByResizeObserver(page);
  let previous = JSON.stringify(await inspectPageHeader(page));
  for (let frame = 0; frame < MAX_FRAMES_FOR_HEADER_TO_SETTLE; frame += 1) {
    await waitForDrawnFrameSeenByResizeObserver(page);
    const current = JSON.stringify(await inspectPageHeader(page));
    if (current === previous) return;
    previous = current;
  }
  throw new Error(
    `The page header at ${width}px still changed after ${MAX_FRAMES_FOR_HEADER_TO_SETTLE} drawn frames`,
  );
}

async function resizeTo(
  page: Page,
  fixture: { setViewport(width: number, height: number): Promise<void> },
  width: number,
  height: number,
): Promise<void> {
  await fixture.setViewport(width, height);
  await page.setViewportSize({ width, height });
  await expect.poll(() => page.evaluate(() => window.innerWidth), { timeout: 5_000 }).toBe(width);
  await waitUntilHeaderMatchesAcrossTwoDrawnFrames(page, width);
}

async function inspectPageHeader(page: Page): Promise<HeaderMetrics> {
  return page.evaluate(() => {
    const section =
      [...document.querySelectorAll<HTMLElement>("section[aria-label], section.chat-surface")].find(
        (candidate) => candidate.getBoundingClientRect().width > 0,
      ) ?? null;
    if (section === null) throw new Error("Visible page section not found");
    const header = section.firstElementChild as HTMLElement | null;
    if (header === null) throw new Error("Page header not found");
    const hRect = header.getBoundingClientRect();
    const pageWidth = Math.round(section.getBoundingClientRect().width * 10) / 10;
    const h1 = header.querySelector("h1");
    if (h1 === null) throw new Error("Page header title not found");
    const h1Rect = h1.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(h1);
    const h1Lines = new Set(
      [...range.getClientRects()]
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => Math.round(rect.top)),
    ).size;

    const subtitleSlot =
      header.querySelector<HTMLElement>("[data-page-subtitle]") ??
      header.querySelector<HTMLElement>(":scope > span");
    const subtitleTextEl =
      header.querySelector<HTMLElement>("[data-page-subtitle-text]") ?? subtitleSlot;

    let subtitle: HeaderMetrics["subtitle"] = null;
    if (subtitleSlot !== null && subtitleTextEl !== null) {
      const slotRect = subtitleSlot.getBoundingClientRect();
      const textRect = subtitleTextEl.getBoundingClientRect();
      const style = getComputedStyle(subtitleTextEl);
      const visuallyHidden =
        style.display === "none" ||
        style.visibility === "hidden" ||
        (textRect.width <= 1.5 && textRect.height <= 1.5) ||
        style.clipPath === "inset(50%)";
      const describedById = section.getAttribute("aria-describedby");
      const describedByMatches =
        describedById !== null && describedById.length > 0 && subtitleTextEl.id === describedById;
      subtitle = {
        text: subtitleTextEl.textContent?.trim() ?? "",
        slotWidth: Math.round(slotRect.width * 10) / 10,
        textWidth: Math.round(textRect.width * 10) / 10,
        textHeight: Math.round(textRect.height * 10) / 10,
        visuallyHidden,
        truncated: !visuallyHidden && subtitleTextEl.scrollWidth > subtitleTextEl.clientWidth + 1,
        scrollWidth: subtitleTextEl.scrollWidth,
        clientWidth: subtitleTextEl.clientWidth,
        describedByMatches,
      };
    }

    const buttons: ButtonMetrics[] = [...header.querySelectorAll("button")].map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        text: button.textContent?.trim() || button.getAttribute("aria-label") || "",
        top: Math.round(rect.top * 10) / 10,
        bottom: Math.round(rect.bottom * 10) / 10,
        left: Math.round(rect.left * 10) / 10,
        right: Math.round(rect.right * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
        clippedTop: rect.top < hRect.top - 0.5,
        clippedBottom: rect.bottom > hRect.bottom + 0.5,
        clippedLeft: rect.left < hRect.left - 0.5,
        clippedRight: rect.right > hRect.right + 0.5,
      };
    });

    return {
      viewportWidth: window.innerWidth,
      pageWidth,
      header: {
        top: Math.round(hRect.top * 10) / 10,
        bottom: Math.round(hRect.bottom * 10) / 10,
        left: Math.round(hRect.left * 10) / 10,
        right: Math.round(hRect.right * 10) / 10,
        width: Math.round(hRect.width * 10) / 10,
        height: Math.round(hRect.height * 10) / 10,
      },
      title: {
        text: h1.textContent?.trim() ?? "",
        top: Math.round(h1Rect.top * 10) / 10,
        bottom: Math.round(h1Rect.bottom * 10) / 10,
        left: Math.round(h1Rect.left * 10) / 10,
        right: Math.round(h1Rect.right * 10) / 10,
        width: Math.round(h1Rect.width * 10) / 10,
        height: Math.round(h1Rect.height * 10) / 10,
        lineCount: h1Lines,
      },
      subtitle,
      buttons,
    };
  });
}

function assertSingleRowHeader(metrics: HeaderMetrics, label: string): void {
  const at = `${label} (${metrics.viewportWidth}px window, ${metrics.pageWidth}px page)`;
  expect(metrics.header.height, `${at}: header must stay 52 px high`).toBeCloseTo(52, 0);
  expect(
    metrics.title.lineCount,
    `${at}: page title "${metrics.title.text}" wrapped onto multiple lines`,
  ).toBe(1);
  expect(
    metrics.title.height,
    `${at}: page title "${metrics.title.text}" exceeded single-line height`,
  ).toBeLessThanOrEqual(24);
  for (const button of metrics.buttons) {
    expect(button.clippedTop, `${at}: button "${button.text}" clipped above the header`).toBe(
      false,
    );
    expect(button.clippedBottom, `${at}: button "${button.text}" clipped below the header`).toBe(
      false,
    );
    expect(button.clippedLeft, `${at}: button "${button.text}" clipped past the left edge`).toBe(
      false,
    );
    expect(
      button.clippedRight,
      `${at}: button "${button.text}" overflowed past the right edge`,
    ).toBe(false);
    expect(button.height, `${at}: button "${button.text}" wrapped vertically`).toBeLessThanOrEqual(
      36,
    );
  }
  if (metrics.buttons.length > 1) {
    const firstTop = metrics.buttons[0]!.top;
    for (const button of metrics.buttons.slice(1)) {
      expect(
        Math.abs(button.top - firstTop),
        `${at}: button "${button.text}" stacked onto a second row instead of staying inline`,
      ).toBeLessThanOrEqual(2);
    }
  }
  if (metrics.buttons.length > 0) {
    expect(
      metrics.buttons[0]!.left,
      `${at}: action buttons overlapped the page title`,
    ).toBeGreaterThanOrEqual(metrics.title.right);
  }
  if (metrics.subtitle !== null && !metrics.subtitle.visuallyHidden) {
    expect(
      metrics.subtitle.textHeight,
      `${at}: subtitle wrapped onto multiple lines`,
    ).toBeLessThanOrEqual(20);
  }
}

test.describe("One-row page headers in narrow windows", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`keeps Activity review, Calendar, Settings, Past chats, and Chat headers on one 52 px row at 1280, 860, and 760 wide (${theme})`, async ({
      playwright,
    }) => {
      test.setTimeout(90_000);
      const scenario = await launch(
        playwright,
        async (backend) => {
          const seed = await backend.seedActiveTraining();
          if (seed.planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          const first = (await backend.physicalWorkouts(seed.planId))
            .flatMap((workout) =>
              workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
            )
            .sort((left, right) => left.dateKey - right.dateKey)[0];
          if (first === undefined) throw new TypeError("Training Plan has no workouts");
          const today = addCivilDays(first.dateKey, 21);
          backend.setCivilDate(isoDay(today));
          const seconds = Math.round(minutesOf(first.structureJson) * 60);
          await backend.seedCalendarRide({
            key: rideKey(1),
            dateKey: first.dateKey,
            name: "Synthetic road ride with long description",
            movingS: seconds,
            distanceM: seconds * 7,
            match: { planId: seed.planId, planWorkoutId: first.id, decision: "confirmed" },
          });
          await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
          return isoDay(today);
        },
        theme,
      );
      try {
        const { page, fixture } = scenario;
        const nav = page.getByRole("navigation", { name: "Main navigation" });

        await nav.getByRole("button", { name: "Activity review", exact: true }).click();
        await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();

        const wideReview = await inspectPageHeader(page);
        assertSingleRowHeader(wideReview, "Activity review");
        expect(wideReview.subtitle).not.toBeNull();
        expect(wideReview.subtitle!.visuallyHidden).toBe(false);
        expect(wideReview.subtitle!.text).toContain("Synthetic road ride with long description");
        await snap(scenario, `header-activity-review-1280-${theme}`);

        await resizeTo(page, fixture, 860, 820);
        const mediumReview = await inspectPageHeader(page);
        await snap(scenario, `header-activity-review-860-${theme}`);
        assertSingleRowHeader(mediumReview, "Activity review");
        expect(mediumReview.subtitle).not.toBeNull();
        expect(
          mediumReview.subtitle!.visuallyHidden,
          `Activity review (860px window, ${mediumReview.pageWidth}px page): subtitle hid with ${mediumReview.subtitle!.slotWidth}px left`,
        ).toBe(false);
        expect(mediumReview.subtitle!.truncated).toBe(true);
        expect(mediumReview.subtitle!.text).toContain("Synthetic road ride with long description");
        expect(mediumReview.subtitle!.describedByMatches).toBe(true);

        await resizeTo(page, fixture, 760, 820);
        const narrowReview = await inspectPageHeader(page);
        await snap(scenario, `header-activity-review-760-${theme}`);
        assertSingleRowHeader(narrowReview, "Activity review");
        expect(narrowReview.subtitle).not.toBeNull();
        expect(
          narrowReview.subtitle!.visuallyHidden,
          "Activity review (760px): subtitle should hide visually when less than ~120 px remain",
        ).toBe(true);
        expect(
          narrowReview.subtitle!.text,
          "Activity review (760px): hidden subtitle must keep its full text in the DOM",
        ).toContain("Synthetic road ride with long description");
        expect(
          narrowReview.subtitle!.describedByMatches,
          "Activity review (760px): hidden subtitle must stay linked to the page region accessible description",
        ).toBe(true);

        await nav.getByRole("button", { name: "Calendar", exact: true }).click();
        await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
        for (const width of [1280, 860, 760] as const) {
          await resizeTo(page, fixture, width, 820);
          const calendarMetrics = await inspectPageHeader(page);
          assertSingleRowHeader(calendarMetrics, "Calendar");
          expect(calendarMetrics.subtitle).not.toBeNull();
          expect(calendarMetrics.subtitle!.describedByMatches).toBe(true);
          if (width === 760) await snap(scenario, `header-calendar-760-${theme}`);
        }

        await nav.getByRole("button", { name: "Settings", exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
        await resizeTo(page, fixture, 760, 820);
        const settingsMetrics = await inspectPageHeader(page);
        assertSingleRowHeader(settingsMetrics, "Settings");

        await nav.getByRole("button", { name: "Past chats", exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Past chats" })).toBeVisible();
        await resizeTo(page, fixture, 760, 820);
        const archiveMetrics = await inspectPageHeader(page);
        assertSingleRowHeader(archiveMetrics, "Past chats");

        await nav.getByRole("button", { name: "Coach", exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Coach" })).toBeVisible();
        await resizeTo(page, fixture, 760, 820);
        const chatMetrics = await inspectPageHeader(page);
        assertSingleRowHeader(chatMetrics, "Coach");
      } finally {
        await close(scenario);
      }
    });
  }
});
