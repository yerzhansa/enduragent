import {
  DAY_MS,
  daysAgo,
  expect,
  test,
  utcDay,
  type SeededTurn,
} from "./fixtures/coach-history-desktop.js";

function previousMonthDay(now: number, day: number): Date {
  const today = new Date(now);
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, day, 12));
}

function seededTurns(now: number): readonly SeededTurn[] {
  const quiet = new Set([utcDay(previousMonthDay(now, 11)), utcDay(previousMonthDay(now, 12))]);
  const turns: SeededTurn[] = [];
  for (let days = 75; days >= 1; days -= 1) {
    const morning = daysAgo(now, days, 7);
    if (quiet.has(utcDay(morning))) continue;
    for (const at of [morning, daysAgo(now, days, 18)]) {
      turns.push({
        at,
        athlete: `How did the ride on ${utcDay(at)} at ${at.getUTCHours()}:00 look to you?`,
        coach: `The ride on ${utcDay(at)} was steady. Keep tomorrow easy and refuel within an hour so your legs come back fresh.`,
      });
    }
  }
  return turns;
}

test.use({ seededHistory: { turns: seededTurns(Date.now()) } });

test("jump to a date shows days with messages and puts the picked day at the top", async ({
  coachHistory,
}) => {
  test.setTimeout(180_000);
  const { page, conversation, shot } = coachHistory;
  const now = Date.now();
  const target = utcDay(previousMonthDay(now, 10));
  const quietDay = utcDay(previousMonthDay(now, 11));
  const jumpButton = page.getByRole("button", { name: "Jump to a date" });

  await expect(jumpButton, "the Coach header has a Jump to a date button").toBeVisible();
  await expect(
    conversation.getByText(`How did the ride on ${utcDay(new Date(now - DAY_MS))} at 18:00`),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    conversation.getByText(`How did the ride on ${target} at 7:00`),
    "the picked day is not loaded before jumping",
  ).toHaveCount(0);

  await jumpButton.click();
  const dialog = page.getByRole("dialog", { name: "Jump to a date" });
  await expect(dialog).toBeVisible();
  const today = new Date(now).getUTCDate();
  await expect(dialog.getByRole("button", { name: /, today$/u })).toHaveCount(1);
  await expect(
    dialog.getByRole("button", { name: new RegExp(`(^|\\D)${today}(\\D|$)`, "u") }),
  ).not.toHaveAttribute("aria-disabled", "true");
  const daysInMonth = new Date(
    Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 0),
  ).getUTCDate();
  if (today < daysInMonth) {
    await expect(
      dialog.getByRole("button", { name: new RegExp(`(^|\\D)${today + 1}(\\D|$)`, "u") }),
      "days after today are disabled",
    ).toHaveAttribute("aria-disabled", "true");
  }

  await dialog.getByRole("button", { name: "Previous month" }).click();
  await expect(
    dialog.getByText(
      new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(
        previousMonthDay(now, 10),
      ),
    ),
    "the month grid names the month it shows",
  ).toBeVisible();
  const day = (number: number) =>
    dialog.getByRole("button", { name: new RegExp(`(^|\\D)${number}(\\D|$)`, "u") });
  await expect(day(10), "a day with messages has a dot").toHaveAccessibleName(/has messages$/u, {
    timeout: 10_000,
  });
  await expect(day(11), "a quiet day has no dot").not.toHaveAccessibleName(/has messages/u);
  await expect(day(11)).not.toHaveAttribute("aria-disabled", "true");
  expect(quietDay.endsWith("-11")).toBe(true);
  await shot("01-jump-to-date-previous-month");

  await day(10).click();
  await expect(dialog).toHaveCount(0);
  const divider = conversation.locator(`[data-timeline-day="${target}"]`);
  await expect(divider, "the window around the picked day loads").toHaveCount(1, {
    timeout: 15_000,
  });
  await expect
    .poll(
      () =>
        page.evaluate((day) => {
          const scroller = document.querySelector<HTMLElement>("main.conversation");
          const row = document.querySelector<HTMLElement>(`[data-timeline-day="${day}"]`);
          if (scroller === null || row === null) return Number.POSITIVE_INFINITY;
          const padding = Number.parseFloat(getComputedStyle(scroller).paddingTop);
          return Math.abs(
            row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - padding,
          );
        }, target),
      { message: "the picked day's divider sits at the top of the conversation" },
    )
    .toBeLessThanOrEqual(2);
  await expect(conversation.getByText(`How did the ride on ${target} at 7:00`)).toBeInViewport();
  await page.waitForTimeout(300);
  await shot("02-jumped-to-the-day");
});
