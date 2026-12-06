import { renderLocalized as render } from "./language-harness";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  PlanCalendarRaceRole,
  PlanCalendarRacePower,
  PlanCalendarRide,
  PlanCalendarRideWorkout,
} from "@enduragent/coach-contract";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { FTP_PANEL_START, type FtpPanelState } from "../src/activity-review/ftp-controller";
import { RIDE_REVIEW_NONE, type RideReviewState } from "../src/activity-review/review-controller";
import { RIDE_DETAIL_NONE } from "../src/activity-review/ride-detail-controller";
import type { ActivityReviewActions } from "../src/state/activity-review-slice";
import { useEnduragentStore } from "../src/state/store";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { inPlan, planWorkout, ride, rideId, rides } from "./activity-review-fixture";
import { wholeRide } from "./planned-done-fixture";

const RACE_DAY = 19980816;
const LATER = 19980820;
const RACE = rideId("r");
const OLDER = rideId("o");
const NAME = "Local cycling event";
const HOURLY: PlanCalendarRacePower = {
  bar: "hour",
  unit: "percent-of-ftp",
  bars: [
    { startS: 0, endS: 3_600, value: 76 },
    { startS: 3_600, endS: 7_200, value: 75 },
    { startS: 7_200, endS: 10_800, value: 73 },
    { startS: 10_800, endS: 14_400, value: 68 },
    { startS: 14_400, endS: 17_520, value: 64 },
  ],
};

function event(race: PlanCalendarRaceRole): PlanCalendarRideWorkout {
  return { ...planWorkout(5, RACE_DAY, NAME, 3_600), race };
}

function raceRide(race: PlanCalendarRaceRole = "goal"): PlanCalendarRide {
  return inPlan(
    ride("r", RACE_DAY, {
      name: NAME,
      durationS: 17_520,
      ftp: {
        kind: "known",
        watts: 288,
        use: "outdoor",
        setBy: "you",
        setOnDateKey: 19980719,
        outdoorWatts: null,
      },
      match: { kind: "confirmed", ...event(race), outcome: "race", by: "you" },
    }),
  );
}

function olderRide(): PlanCalendarRide {
  return inPlan(
    ride("o", 19980814, {
      name: "Openers",
      durationS: 1_800,
      match: {
        kind: "confirmed",
        ...planWorkout(6, 19980814, "Openers", 1_800),
        outcome: "done-as-planned",
        by: "you",
      },
    }),
  );
}

const FTP_READY: FtpPanelState = {
  kind: "ready",
  read: {
    status: "ftp",
    todayDateKey: RACE_DAY,
    current: { watts: 288, dateKey: 19980719, source: "intervals" },
    history: [{ watts: 288, dateKey: 19980719, source: "intervals" }],
    estimates: [],
    chart: { startDateKey: 19980301, endDateKey: RACE_DAY, steps: [] },
    proposal: { kind: "none" },
    outcome: "none",
  },
  open: false,
  busy: null,
  notice: "none",
  sheetRead: "fresh",
};

function reviewOf(activityId: string): RideReviewState {
  return {
    kind: "ready",
    activityId,
    review: {
      activityId,
      verdict: { state: "not-written" },
      replies: 0,
      blocked: "none",
      fileCheckedAtMs: null,
      note: null,
    },
    asking: "idle",
    note: "idle",
  };
}

function actions(): ActivityReviewActions {
  return {
    openRide: vi.fn(),
    refresh: vi.fn(),
    select: vi.fn(),
    change: vi.fn(),
    otherDay: vi.fn(),
    closeChoices: vi.fn(),
    confirm: vi.fn(),
    extra: vi.fn(),
    rematch: vi.fn(),
    showInCalendar: vi.fn(),
    writeAgain: vi.fn(),
    saveNote: vi.fn(),
    askCoach: vi.fn(),
    checkNow: vi.fn(),
  };
}

function show(
  list: readonly PlanCalendarRide[],
  options: {
    readonly selected?: string;
    readonly today?: number;
    readonly power?: PlanCalendarRacePower | null;
    readonly role?: PlanCalendarRaceRole;
    readonly nextWorkout?: PlanCalendarRideWorkout | null;
  } = {},
): ActivityReviewActions {
  const selected = options.selected ?? RACE;
  const bound = actions();
  act(() => {
    useEnduragentStore.setState({
      activityReview: {
        kind: "ready",
        read: rides(list, { weeks: 4 }, options.today ?? RACE_DAY, options.nextWorkout ?? null),
        selectedId: selected,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
      },
      activityReviewActions: bound,
      ftpPanel: FTP_READY,
      rideReview: reviewOf(selected),
      rideDetail:
        options.power === undefined
          ? RIDE_DETAIL_NONE
          : {
              kind: "ready",
              activityId: selected,
              detail: {
                kind: "race",
                planWorkoutId: event("goal").planWorkoutId,
                role: options.role ?? "goal",
                whole: wholeRide({
                  plannedS: 3_600,
                  plannedLoad: null,
                  doneS: 17_520,
                  doneLoad: 305,
                  doneAveragePowerW: 205,
                  length: { kind: "long", seconds: 13_920 },
                }),
                power: options.power,
              },
              waitedForLaps: false,
            },
    });
  });
  return bound;
}

function detail(): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-ride-detail]`);
  if (found === null) throw new Error("No ride detail");
  return found;
}

function sentences(figure: HTMLElement): string[] {
  return [...(figure.querySelector("figcaption")?.children ?? [])].map(
    (part) => part.textContent ?? "",
  );
}

function chart(): HTMLElement {
  return screen.getByRole("figure", { name: /^Power each/u });
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      activityReview: ACTIVITY_REVIEW_START,
      activityReviewActions: null,
      ftpPanel: FTP_PANEL_START,
      rideReview: RIDE_REVIEW_NONE,
      rideDetail: RIDE_DETAIL_NONE,
    });
  });
});

describe("the race page", () => {
  it("names the race's role above its title: the Plan's goal, Important or Training", () => {
    const view = render(<ActivityReviewView />);
    for (const [race, eyebrow] of [
      ["goal", "Race · your Plan’s goal"],
      ["important", "Race · Important"],
      ["training", "Race · Training"],
    ] as const) {
      show([raceRide(race)]);
      view.rerender(<ActivityReviewView />);
      const header = detail().querySelector("header");
      expect(header).toHaveTextContent(
        `Sun 16 Aug, 6:55 AM · Road ride · from intervals.icu${eyebrow}${NAME}`,
      );
    }
    show([olderRide()], { selected: OLDER });
    view.rerender(<ActivityReviewView />);
    expect(detail().querySelector("header")).not.toHaveTextContent("Race ·");
  });

  it("draws the power each hour as % of FTP in place of the table, every bar brand", () => {
    show([raceRide()], { power: HOURLY });
    render(<ActivityReviewView />);
    expect(screen.queryByRole("table", { name: "Planned against done" })).toBeNull();
    const figure = chart();
    expect(figure.querySelector("strong")).toHaveTextContent("Power each hour, % of FTP");
    const plot = within(figure).getByRole("img");
    expect(plot).toHaveAccessibleName(
      "Power each hour, % of FTP: 0–1 h 76 percent, 1–2 h 75 percent, 2–3 h 73 percent, 3–4 h 68 percent, 4 h–end 64 percent",
    );
    const bars = figure.querySelectorAll("[data-race-bar]");
    expect(bars).toHaveLength(5);
    for (const bar of bars) expect(bar).toHaveClass("bg-brand");
    expect([...bars].map((bar) => bar.textContent)).toEqual(["76%", "75%", "73%", "68%", "64%"]);
    expect(plot).toHaveTextContent(/^50%76%75%73%68%64%0–1 h1–2 h2–3 h3–4 h4 h–end$/u);
    expect(sentences(figure)).toEqual([
      "Average power in each hour of the race.",
      "Laps and best efforts are in intervals.icu.",
      "Open in intervals.icu",
    ]);
    expect(within(figure).getByRole("link", { name: "Open in intervals.icu" })).toHaveAttribute(
      "href",
      "https://intervals.icu/activities/i1998",
    );
  });

  it("backs the chart with a screen-reader table of each part and its power", () => {
    show([raceRide()], { power: HOURLY });
    render(<ActivityReviewView />);
    const table = within(chart()).getByRole("table", { name: "Power each hour, % of FTP" });
    expect(table).toHaveClass("sr-only");
    expect(
      within(table)
        .getAllByRole("row")
        .map((row) => row.textContent),
    ).toEqual([
      "Part of the raceAverage power",
      "0–1 h76%",
      "1–2 h75%",
      "2–3 h73%",
      "3–4 h68%",
      "4 h–end64%",
    ]);
  });

  it("uses 20-minute bars for a race under 2 hours", () => {
    show([raceRide()], {
      power: {
        bar: "twenty-minutes",
        unit: "percent-of-ftp",
        bars: [
          { startS: 0, endS: 1_200, value: 82 },
          { startS: 1_200, endS: 2_400, value: 80 },
          { startS: 2_400, endS: 3_300, value: 77 },
        ],
      },
    });
    render(<ActivityReviewView />);
    const figure = chart();
    expect(figure.querySelector("strong")).toHaveTextContent("Power each 20 minutes, % of FTP");
    expect(within(figure).getByRole("img")).toHaveAccessibleName(
      "Power each 20 minutes, % of FTP: 0–20 min 82 percent, 20–40 min 80 percent, 40 min–end 77 percent",
    );
    expect(sentences(figure)).toEqual([
      "Average power in each 20 minutes of the race.",
      "Laps and best efforts are in intervals.icu.",
      "Open in intervals.icu",
    ]);
  });

  it("shows watts when no FTP is known for the ride, and says why", () => {
    show([raceRide()], {
      power: {
        bar: "hour",
        unit: "watts",
        bars: [
          { startS: 0, endS: 3_600, value: 219 },
          { startS: 3_600, endS: 7_200, value: 216 },
          { startS: 7_200, endS: 9_000, value: 210 },
        ],
      },
    });
    render(<ActivityReviewView />);
    const figure = chart();
    expect(figure.querySelector("strong")).toHaveTextContent(/^Power each hour$/u);
    expect(within(figure).getByRole("img")).toHaveAccessibleName(
      "Power each hour: 0–1 h 219 watts, 1–2 h 216 watts, 2 h–end 210 watts",
    );
    expect(within(figure).getByRole("img")).toHaveTextContent(
      /^\d+ W219 W216 W210 W0–1 h1–2 h2 h–end$/u,
    );
    expect(sentences(figure).slice(0, 2)).toEqual([
      "No FTP is known for this ride, so power is in watts.",
      "Average power in each hour of the race.",
    ]);
  });

  it("leaves a part with no power undrawn and says so", () => {
    show([raceRide()], {
      power: {
        bar: "hour",
        unit: "percent-of-ftp",
        bars: [
          { startS: 0, endS: 3_600, value: 76 },
          { startS: 3_600, endS: 7_200, value: null },
          { startS: 7_200, endS: 9_000, value: 70 },
        ],
      },
    });
    render(<ActivityReviewView />);
    const figure = chart();
    expect(figure.querySelectorAll("[data-race-bar]")).toHaveLength(2);
    expect(within(figure).getByRole("img")).toHaveAccessibleName(
      "Power each hour, % of FTP: 0–1 h 76 percent, 1–2 h no power, 2 h–end 70 percent",
    );
    expect(within(figure).getByRole("table")).toHaveTextContent("1–2 hNo power");
  });

  it("labels every other part of a race longer than eight hours, and still lists every part", () => {
    show([raceRide()], {
      power: {
        bar: "hour",
        unit: "percent-of-ftp",
        bars: Array.from({ length: 12 }, (_, hour) => ({
          startS: hour * 3_600,
          endS: (hour + 1) * 3_600,
          value: 70 - hour,
        })),
      },
    });
    render(<ActivityReviewView />);
    const figure = chart();
    const plot = within(figure).getByRole("img");
    expect(plot).toHaveTextContent(/^50%69%67%65%63%61%59%1–2 h3–4 h5–6 h7–8 h9–10 h11 h–end$/u);
    expect(figure.querySelectorAll("[data-race-bar]")).toHaveLength(12);
    expect(plot.getAttribute("aria-label")).toContain("0–1 h 70 percent, 1–2 h 69 percent");
    expect(within(figure).getAllByRole("row")).toHaveLength(13);
  });

  it("draws no chart and no table for a race with no power", () => {
    show([raceRide()], { power: null });
    render(<ActivityReviewView />);
    expect(screen.queryByRole("figure", { name: /^Power each/u })).toBeNull();
    expect(screen.queryByRole("table", { name: "Planned against done" })).toBeNull();
  });

  it("keeps the plain FTP line on a race, with no targets", () => {
    show([raceRide()], { power: HOURLY });
    render(<ActivityReviewView />);
    const line = detail().querySelector("[data-ride-ftp]");
    expect(line).toHaveTextContent("FTP 288 W, set by you in intervals.icu on 19 Jul.FTP history");
  });

  it("puts the note line above Your note on a race page only", () => {
    show([raceRide("training")], { power: HOURLY });
    const view = render(<ActivityReviewView />);
    const line = screen.getByText(
      "Place and official time aren’t in the ride file. Add them to your note if you want the coach to know.",
    );
    expect(line).toHaveClass("text-ink-2");
    const note = detail().querySelector("[data-ride-note]");
    expect(line.compareDocumentPosition(note ?? line)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(line.nextElementSibling).toBe(note);

    show([olderRide()], { selected: OLDER });
    view.rerender(<ActivityReviewView />);
    expect(screen.queryByText(/Place and official time/u)).toBeNull();
  });
});

describe("Next on the race page", () => {
  it("says the Plan ended today on race day, between the FTP line and the facts", () => {
    show([raceRide(), olderRide()], { power: HOURLY });
    render(<ActivityReviewView />);
    const next = screen.getByRole("region", { name: "Next" });
    expect(next).toHaveTextContent(
      "NextThe Plan ended today. Ride easy until your legs feel fresh, then pick your next goal with the coach.Plan the next goal",
    );
    expect(next.previousElementSibling).toHaveAttribute("data-ride-ftp");
    expect(next.nextElementSibling).toHaveAccessibleName("Ride facts");
  });

  it("names the race day once opened later", () => {
    show([raceRide()], { today: LATER });
    render(<ActivityReviewView />);
    expect(screen.getByRole("region", { name: "Next" })).toHaveTextContent(
      "The Plan ended on Sun 16 Aug. Ride easy until your legs feel fresh, then pick your next goal with the coach.",
    );
  });

  it("puts the next-goal question in a Chat draft and sends nothing", async () => {
    const user = userEvent.setup();
    const bound = show([raceRide()]);
    render(<ActivityReviewView />);
    await user.click(screen.getByRole("button", { name: "Plan the next goal" }));
    expect(bound.askCoach).toHaveBeenCalledExactlyOnceWith(
      `I finished ${NAME}. Help me pick my next goal.`,
    );
  });

  it("has no race Next on a Supporting Event, with a Plan Workout left, or on an older ride", () => {
    show([raceRide("important")]);
    const view = render(<ActivityReviewView />);
    expect(detail()).toHaveTextContent("Race · Important");
    expect(screen.queryByRole("region", { name: "Next" })).toBeNull();

    show([raceRide("important")], { nextWorkout: planWorkout(7, LATER, "Recovery spin", 2_700) });
    view.rerender(<ActivityReviewView />);
    expect(screen.getByRole("region", { name: "Next" })).toHaveTextContent(
      "Thursday: Recovery spin, 45m.",
    );

    show([raceRide()], { nextWorkout: planWorkout(7, LATER, "Recovery spin", 2_700) });
    view.rerender(<ActivityReviewView />);
    expect(screen.getByRole("region", { name: "Next" })).toHaveTextContent(
      "Thursday: Recovery spin, 45m.",
    );
    expect(screen.queryByRole("button", { name: "Plan the next goal" })).toBeNull();

    show([raceRide(), inPlan(ride("n", LATER, { name: "Easy spin" }))], {
      today: LATER,
    });
    view.rerender(<ActivityReviewView />);
    expect(screen.queryByRole("button", { name: "Plan the next goal" })).toBeNull();
  });
});

describe("the race-day match", () => {
  it("asks about the race with Race day in place of the placeholder length", () => {
    show([
      inPlan(
        ride("r", RACE_DAY, {
          name: NAME,
          durationS: 17_520,
          match: { kind: "suggested", ...event("goal") },
        }),
      ),
    ]);
    render(<ActivityReviewView />);
    const card = screen.getByRole("region", { name: "Planned workout match" });
    expect(card).toHaveTextContent("Is this Sunday’s Local cycling event?");
    expect(card).toHaveTextContent(`Planned workout · Sun 16 · Event${NAME}Race day`);
    expect(card).not.toHaveTextContent("1h 0m");
  });

  it("lists an event among the other workouts by its day and name only", async () => {
    const user = userEvent.setup();
    const bound = show(
      [
        inPlan(
          ride("x", 19980815, {
            match: { kind: "none" },
            otherWorkouts: [event("training"), planWorkout(8, 19980817, "Endurance", 3_600)],
          }),
        ),
      ],
      { selected: rideId("x") },
    );
    act(() => {
      const state = useEnduragentStore.getState().activityReview;
      if (state.kind === "ready") {
        useEnduragentStore.setState({ activityReview: { ...state, choices: "other-day" } });
      }
    });
    render(<ActivityReviewView />);
    await user.click(screen.getByRole("button", { name: `Sun 16 · ${NAME}` }));
    expect(bound.rematch).toHaveBeenCalledExactlyOnceWith(event("training").planWorkoutId);
    expect(
      screen.getByRole("button", { name: /^Mon 17 · Endurance · 1h\s0m$/u }),
    ).toBeInTheDocument();
  });
});
