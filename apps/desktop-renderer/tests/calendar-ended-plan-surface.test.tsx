import { renderLocalized as render } from "./language-harness";
import type { LanguageTag, PlanCalendarEndedPlan } from "@enduragent/coach-contract";
import { LANGUAGE_OPTIONS } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { LanguageProvider } from "@enduragent/i18n/react";
import { act, render as renderPlain, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CALENDAR_START } from "../src/calendar/controller";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { NoPlanText } from "../src/ui/calendar/NoPlanText";
import { calendarRead } from "./calendar-fixture";

const TODAY = 19980107;
const MONDAY = 19980105;
const KEPT_ID = "0".repeat(25) + "9";

function show(endedPlan: PlanCalendarEndedPlan | null) {
  act(() => {
    useEnduragentStore.setState({
      calendar: {
        kind: "ready",
        read: { ...calendarRead(TODAY, null), endedPlan },
        range: { firstRowStart: MONDAY, rowCount: 3 },
        refresh: "idle",
      },
    });
  });
  render(<CalendarView />);
}

function noPlanCard(): HTMLElement {
  const heading = screen.getByRole("heading", { level: 2 });
  const card = heading.closest("section");
  if (card === null) throw new TypeError("The no-Plan card is not shown");
  return card;
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({ calendar: CALENDAR_START });
  });
});

describe("the Calendar after End Plan", () => {
  it("says the Plan ended, how many workouts left intervals.icu and how many stayed, and shows the kept one", () => {
    show({
      summary: { removed: 5, kept: 1 },
      kept: [
        { planWorkoutId: KEPT_ID, dateKey: 19980109, name: "My own long ride", durationS: 5_400 },
      ],
    });

    const card = noPlanCard();
    expect(within(card).getByRole("heading", { name: "Plan ended" })).toBeVisible();
    expect(
      within(card).getByText("5 workouts removed from intervals.icu; 1 kept as your own."),
    ).toBeVisible();
    expect(within(card).getByRole("button", { name: "Start a Plan in Chat" })).toBeEnabled();
    expect(screen.queryByText("No Plan yet")).toBeNull();

    const tile = document.querySelector<HTMLElement>(`[data-kept-workout-id="${KEPT_ID}"]`);
    if (tile === null) throw new TypeError("The kept workout is not on the Calendar");
    expect(tile.closest('[data-date-key="19980109"]')).not.toBeNull();
    expect(within(tile).getByText("My own long ride")).toBeVisible();
    expect(within(tile).getByText("1h 30m")).toBeVisible();
    expect(within(tile).getByText("Kept as your own")).toBeVisible();

    const [thisWeek] = screen.getAllByRole("rowheader");
    expect(thisWeek).toHaveTextContent("1h 30m planned");
    expect(thisWeek).not.toHaveTextContent("Nothing planned");
  });

  it.each([
    [{ removed: 1, kept: 0 }, "1 workout removed from intervals.icu."],
    [{ removed: 2, kept: 1 }, "2 workouts removed from intervals.icu; 1 kept as your own."],
    [{ removed: 0, kept: 2 }, "Nothing removed from intervals.icu; 2 kept as your own."],
    [{ removed: 0, kept: 0 }, "Nothing removed from intervals.icu."],
  ])("reads %o as one plain sentence", (summary, sentence) => {
    show({ summary, kept: [] });

    expect(within(noPlanCard()).getByText(sentence)).toBeVisible();
    expect(screen.getAllByRole("rowheader")[1]).toHaveTextContent("Nothing planned");
  });

  it("shows a kept workout with no known length without a length or Nothing planned on its week", () => {
    show({
      summary: { removed: 2, kept: 1 },
      kept: [{ planWorkoutId: KEPT_ID, dateKey: 19980109, name: "My own ride", durationS: null }],
    });

    const tile = document.querySelector<HTMLElement>(`[data-kept-workout-id="${KEPT_ID}"]`);
    if (tile === null) throw new TypeError("The kept workout is not on the Calendar");
    expect(tile).toHaveTextContent("My own rideKept as your own");
    const [thisWeek] = screen.getAllByRole("rowheader");
    expect(thisWeek).not.toHaveTextContent("planned");
    expect(thisWeek).not.toHaveTextContent("0m");
  });

  it("says only that the Plan ended while its workouts are still coming off intervals.icu", () => {
    show({ summary: null, kept: [] });

    const card = noPlanCard();
    expect(within(card).getByRole("heading", { name: "Plan ended" })).toBeVisible();
    expect(card).not.toHaveTextContent("removed");
    expect(document.querySelector("[data-kept-workout-id]")).toBeNull();
  });

  it("keeps the first-run card when no Plan was ever ended", () => {
    show(null);

    expect(within(noPlanCard()).getByRole("heading", { name: "No Plan yet" })).toBeVisible();
    expect(screen.queryByText("Plan ended")).toBeNull();
  });
});

async function sentence(
  tag: LanguageTag,
  locale: string,
  summary: { readonly removed: number; readonly kept: number },
): Promise<string> {
  const phrasebook = await createPhrasebook({ tag, locale });
  const view = renderPlain(
    <LanguageProvider tag={tag} locale={locale} phrasebook={phrasebook}>
      <NoPlanText ended={{ summary, kept: [] }} />
    </LanguageProvider>,
  );
  const text = view.container.querySelector("p")?.textContent ?? "";
  view.unmount();
  return text;
}

describe("the End Plan sentence in each language", () => {
  it.each(LANGUAGE_OPTIONS)(
    "gives every count its own words and keeps the number in $tag",
    async ({ tag, defaultLocale }) => {
      const english = await sentence("en", "en-US", { removed: 5, kept: 2 });
      const counts = [1, 2, 5, 22];
      const found = await Promise.all(
        counts.map((count) => sentence(tag, defaultLocale, { removed: count, kept: count })),
      );

      for (const [index, text] of found.entries()) {
        expect(text).toContain(String(counts[index]));
        expect(text).not.toMatch(/\{\{|plan\.calendar|_one|_other/u);
      }
      if (tag !== "en") expect(found[2]).not.toBe(english);
    },
  );

  it("uses Polish one, few and many forms", async () => {
    expect(await sentence("pl", "pl-PL", { removed: 1, kept: 1 })).toBe(
      "1 trening usunięty z intervals.icu; 1 zostaje jako twój.",
    );
    expect(await sentence("pl", "pl-PL", { removed: 2, kept: 3 })).toBe(
      "2 treningi usunięte z intervals.icu; 3 zostają jako twoje.",
    );
    expect(await sentence("pl", "pl-PL", { removed: 5, kept: 22 })).toBe(
      "5 treningów usuniętych z intervals.icu; 22 zostają jako twoje.",
    );
  });

  it("uses German one and other forms", async () => {
    expect(await sentence("de", "de-DE", { removed: 1, kept: 1 })).toBe(
      "1 Training aus intervals.icu entfernt; 1 als deins behalten.",
    );
    expect(await sentence("de", "de-DE", { removed: 3, kept: 2 })).toBe(
      "3 Trainings aus intervals.icu entfernt; 2 als deine behalten.",
    );
  });
});
