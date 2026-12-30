import { renderLocalized as render } from "./language-harness";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PlanCalendarRide, PlanCalendarRidePlanDetail } from "@enduragent/coach-contract";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import {
  RIDE_DETAIL_NONE,
  type RideDetailState,
} from "../src/activity-review/ride-detail-controller";
import { RIDE_REVIEW_NONE, type RideReviewState } from "../src/activity-review/review-controller";
import { useEnduragentStore } from "../src/state/store";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { planWorkout, ride, rideId, rides } from "./activity-review-fixture";
import {
  FTP,
  IN_BAND,
  MAIN_ROWS,
  MAIN_SLOTS,
  NOT_DONE,
  byLaps,
  done,
  plannedSteps,
  repeats,
  slot,
  stepsDetail,
  wholeRide,
} from "./planned-done-fixture";

const WORKOUT = planWorkout(2, 19980819, "Threshold 4×8", 4_800);
const RIDE = rideId("b");

function confirmedRide(extra: Partial<PlanCalendarRide> = {}): PlanCalendarRide {
  return ride("b", 19980819, {
    name: "Threshold 4×8",
    durationS: 4_440,
    distanceM: 38_200,
    load: 96,
    averagePowerW: 214,
    weightedPowerW: 229,
    averageHeartRateBpm: 152,
    perceivedExertion: 7,
    intervalsActivityId: "i199801",
    match: { kind: "confirmed", ...WORKOUT, outcome: "done-differently", by: "you" },
    ftp: {
      kind: "known",
      watts: FTP,
      use: "outdoor",
      setBy: "unknown",
      setOnDateKey: null,
      outdoorWatts: null,
    },
    ...extra,
  });
}

function show(
  detail: PlanCalendarRidePlanDetail | RideDetailState,
  rideExtra: Partial<PlanCalendarRide> = {},
): void {
  const state: RideDetailState =
    "activityId" in detail || detail.kind === "none"
      ? detail
      : { kind: "ready", activityId: RIDE, detail, waitedForLaps: false };
  act(() => {
    useEnduragentStore.setState({
      activityReview: {
        kind: "ready",
        read: rides([confirmedRide(rideExtra)]),
        selectedId: RIDE,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
      },
      rideDetail: state,
    });
  });
}

function rows(): string[][] {
  const table = screen.getByRole("table", { name: "Planned against done" });
  return within(table)
    .getAllByRole("row")
    .map((row) =>
      [...row.querySelectorAll("th, td")].map((cell) =>
        (cell.textContent ?? "")
          .replace(/\u2060/gu, "")
          .replace(/\s+/gu, " ")
          .trim(),
      ),
    );
}

const HEADER = ["Planned against done", "Planned", "Done", "Difference"];

function lapsStatus(): Element | null {
  return document.querySelector("[data-laps-status]");
}

const NO_POWER: Partial<PlanCalendarRide> = {
  load: null,
  averagePowerW: null,
  weightedPowerW: null,
};

const NO_DATA: Partial<PlanCalendarRide> = { ...NO_POWER, averageHeartRateBpm: null };

function unmeasured(patch: Parameters<typeof stepsDetail>[0] = {}) {
  return stepsDetail({
    whole: wholeRide({ doneLoad: null, doneAveragePowerW: null }),
    alignedBy: byLaps(
      MAIN_SLOTS.map((entry) =>
        entry.done.kind === "done"
          ? {
              ...entry,
              done: { ...entry.done, averagePowerW: null, power: { kind: "not-judged" } },
            }
          : entry,
      ),
      MAIN_ROWS.map((row) => (row.kind === "repeat" ? { ...row, averagePowerW: null } : row)),
      { kind: "none", reason: "no-power" },
    ),
    ...patch,
  });
}

const NO_POWER_OVER_TIME =
  "intervals.icu has this ride’s average power but not its power over time, so only its length is compared.";

function ftpTestWithoutStream(doneAveragePowerW: number | null) {
  return unmeasured({
    whole: wholeRide({
      plannedS: 2_940,
      plannedLoad: 60,
      doneS: 2_940,
      doneLoad: null,
      doneAveragePowerW,
      length: { kind: "as-planned" },
    }),
    steps: plannedSteps(
      [
        { part: "warm-up", seconds: 840, target: { kind: "ramp", from: 45, to: 65 } },
        { part: "main", seconds: 1_200, target: { kind: "max" } },
        { part: "cool-down", seconds: 900, target: { kind: "steady", percent: 45 } },
      ],
      FTP,
    ),
    alignedBy: byLaps(
      [
        slot(0, 840, done(840, null)),
        slot(1, 1_200, done(1_200, null)),
        slot(2, 900, done(900, null)),
      ],
      [
        { kind: "step", slot: 0 },
        { kind: "step", slot: 1 },
        { kind: "step", slot: 2 },
      ],
      { kind: "none", reason: "no-power" },
    ),
  });
}

function timeDetail(
  reason: "reading" | "failed" | "one-lap" | "no-laps" | "laps-dont-match" | "no-file",
  power = true,
) {
  const main = stepsDetail();
  return stepsDetail({
    alignedBy: {
      kind: "time",
      reason,
      chart:
        power && main.alignedBy.kind === "laps"
          ? main.alignedBy.chart
          : { kind: "none", reason: "no-power" },
    },
  });
}

function mergedReps(watts: readonly number[]) {
  const work = {
    part: "interval",
    seconds: 30,
    target: { kind: "range", low: 94, high: 99 },
  } as const;
  const rest = { part: "recovery", seconds: 30, target: { kind: "steady", percent: 50 } } as const;
  const minutes = watts.length * 60;
  return stepsDetail({
    whole: wholeRide({
      plannedS: minutes,
      plannedLoad: 20,
      doneS: minutes,
      doneLoad: 20,
      length: { kind: "as-planned" },
    }),
    steps: plannedSteps(repeats(watts.length, work, rest), FTP),
    alignedBy: byLaps(
      watts.flatMap((power, rep) => [
        slot(rep * 2, 30, done(30, power, IN_BAND)),
        slot(rep * 2 + 1, 30, done(30, 140)),
      ]),
      [
        {
          kind: "repeat",
          role: "work",
          reps: watts.map((_, rep) => ({ rep: rep + 1, slot: rep * 2 })),
          averagePowerW: 258,
        },
        {
          kind: "repeat",
          role: "rest",
          reps: watts.map((_, rep) => ({ rep: rep + 1, slot: rep * 2 + 1 })),
          averagePowerW: 140,
        },
      ],
    ),
  });
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      activityReview: ACTIVITY_REVIEW_START,
      rideDetail: RIDE_DETAIL_NONE,
      rideReview: RIDE_REVIEW_NONE,
    });
  });
});

describe("planned against done on a confirmed ride", () => {
  it("shows G12's rows, the lap-aligned chart, the FTP line and eight facts, in that order", () => {
    show(stepsDetail());
    render(<ActivityReviewView />);

    expect(rows()).toEqual([
      HEADER,
      ["Warm-up", "20 min, 147 → 201 W", "20 min, 176 W", "As planned"],
      ["Reps 1 to 3", "8 min at 252–265 W", "8 min at 258, 261, 263 W", "As planned"],
      ["Rep 4", "8 min at 252–265 W", "6 min 10 s at 255 W", "1 min 50 s short"],
      ["Recoveries", "3 × 4 min easy", "3 × 4 min, 148 W", "As planned"],
      ["Cool-down", "16 min easy", "11 min, 131 W", "5 min short"],
      ["Whole ride", "1h 20m · Load 104", "1h 14m · Load 96", "6 min short"],
    ]);
    const chart = screen.getByRole("img", {
      name: "Chart: planned steps shaded with done power as a line.",
    });
    const figure = chart.closest("figure");
    expect(figure).toHaveTextContent("Planned steps and your power, lined up by lap");
    expect(figure).toHaveTextContent("Shaded: planned · line: done");
    expect(figure).toHaveTextContent("1:50 short");
    expect(figure).toHaveTextContent(
      "Steps line up with your laps, so a long warm-up or a stop doesn’t shift the reps.",
    );
    const facts = document.querySelector<HTMLElement>('dl[aria-label="Ride facts"]');
    if (facts === null) throw new Error("The ride facts are missing");
    expect([...facts.querySelectorAll("dt")].map((term) => term.textContent)).toEqual([
      "Riding time",
      "Distance",
      "Load",
      "Average power",
      "Weighted average power",
      "Average heart rate",
      "Perceived exertion",
      "Best efforts",
    ]);
    expect(facts).toHaveTextContent("Weighted average power229 W");
    expect(within(facts).getByRole("link", { name: "Open in intervals.icu" })).toHaveAttribute(
      "href",
      "https://intervals.icu/activities/i199801",
    );
    expect(document.body).not.toHaveTextContent(/Normalized power/u);
    const order = [
      "table",
      "[data-ride-chart]",
      "[data-ride-ftp]",
      'dl[aria-label="Ride facts"]',
    ].map((selector) => document.querySelector(selector));
    for (const [index, element] of order.entries()) {
      const next = order[index + 1];
      if (element === null || next === undefined || next === null) continue;
      expect(element.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(order.every((element) => element !== null)).toBe(true);
  });

  it("marks a lap whose missing power readings lower its average, and explains it in an info tooltip", () => {
    const dropout = MAIN_SLOTS.map((entry, index) =>
      index === 3
        ? slot(
            3,
            480,
            done(480, 196, { powerReadingsMissing: true, power: { kind: "below", watts: 56 } }),
          )
        : entry,
    );
    show(
      stepsDetail({
        alignedBy: byLaps(dropout, [
          { kind: "step", slot: 0 },
          { kind: "repeat", role: "work", reps: [{ rep: 1, slot: 1 }], averagePowerW: 258 },
          { kind: "repeat", role: "work", reps: [{ rep: 2, slot: 3 }], averagePowerW: 196 },
          { kind: "repeat", role: "work", reps: [{ rep: 3, slot: 5 }], averagePowerW: 263 },
          ...MAIN_ROWS.slice(2),
        ]),
      }),
    );
    render(<ActivityReviewView />);

    expect(rows()[3]).toEqual([
      "Rep 2",
      "8 min at 252–265 W",
      "8 min at 196 W* some power readings missing",
      "56 W below",
    ]);
    expect(document.querySelectorAll("[data-missing-power]")).toHaveLength(1);
    expect(document.querySelector("[data-planned-done]")).toHaveTextContent(
      "* Some seconds have no power reading.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Missing power readings" }));
    expect(
      screen.getByText(
        "Seconds with no power reading count as 0 W, so this average is lower than you rode.",
      ),
    ).toBeInTheDocument();
  });

  it("marks a shared row when one of its laps has missing power readings, and nothing without them", () => {
    show(stepsDetail());
    render(<ActivityReviewView />);

    expect(document.querySelector("[data-missing-power]")).toBeNull();
    expect(document.querySelector("[data-planned-done-missing-power]")).toBeNull();

    const missing = (at: number, seconds: number, watts: number) =>
      MAIN_SLOTS.map((entry, index) =>
        index === at
          ? slot(at, seconds, done(seconds, watts, { ...IN_BAND, powerReadingsMissing: true }))
          : entry,
      );
    show(stepsDetail({ alignedBy: byLaps(missing(3, 480, 256), MAIN_ROWS) }));

    expect(rows()[2]).toEqual([
      "Reps 1 to 3",
      "8 min at 252–265 W",
      "8 min at 258, 256, 263 W* some power readings missing",
      "As planned",
    ]);

    show(stepsDetail({ alignedBy: byLaps(missing(4, 240, 120), MAIN_ROWS) }));

    expect(rows()[4]).toEqual([
      "Recoveries",
      "3 × 4 min easy",
      "3 × 4 min, 148 W* some power readings missing",
      "As planned",
    ]);
    expect(document.querySelectorAll("[data-missing-power]")).toHaveLength(1);
    expect(document.querySelector("[data-planned-done-missing-power]")).not.toBeNull();
  });

  it("draws the done line up to where a short step stopped, never across its gap", () => {
    show(stepsDetail());
    render(<ActivityReviewView />);

    const chart = document.querySelector("[data-ride-chart]");
    const gap = chart?.querySelector('[data-chart-mark="short"] rect');
    if (chart === null || chart === undefined || gap === null || gap === undefined) {
      throw new Error("The chart has no gap for rep 4");
    }
    const stop = Number(gap.getAttribute("x"));
    const next = stop + Number(gap.getAttribute("width"));
    const lines = [...chart.querySelectorAll("polyline")].map((line) =>
      (line.getAttribute("points") ?? "").split(" ").map((point) => Number(point.split(",")[0])),
    );
    const crossing = lines.flatMap((xs) =>
      xs.slice(1).flatMap((x, index) => {
        const before = xs[index] ?? x;
        return before < next && x > stop ? [[before, x]] : [];
      }),
    );

    expect(crossing).toEqual([]);
    expect(lines).toHaveLength(2);
    expect(lines[0]?.at(-1)).toBeLessThanOrEqual(stop);
    expect(lines[1]?.[0]).toBeGreaterThanOrEqual(next);
  });

  it("words a long step, both off, and steps the ride never reached", () => {
    const warmUp = {
      part: "warm-up",
      seconds: 600,
      target: { kind: "range", low: 45, high: 65 },
    } as const;
    const work = {
      part: "interval",
      seconds: 300,
      target: { kind: "range", low: 94, high: 99 },
    } as const;
    const rest = {
      part: "recovery",
      seconds: 180,
      target: { kind: "steady", percent: 50 },
    } as const;
    const coolDown = {
      part: "cool-down",
      seconds: 600,
      target: { kind: "steady", percent: 45 },
    } as const;
    const slots = [
      slot(0, 600, done(600, 150)),
      slot(1, 300, done(300, 259, IN_BAND)),
      slot(2, 180, done(180, 148)),
      slot(3, 300, done(300, 262, IN_BAND)),
      slot(4, 180, done(180, 148)),
      slot(5, 300, done(380, 262, { ...IN_BAND, length: { kind: "long", seconds: 80 } })),
      slot(6, 180, done(180, 148)),
      slot(
        7,
        300,
        done(260, 236, {
          length: { kind: "short", seconds: 40 },
          power: { kind: "below", watts: 16 },
        }),
      ),
      slot(8, 180, NOT_DONE),
      slot(9, 300, NOT_DONE),
      slot(10, 180, NOT_DONE),
      slot(11, 600, NOT_DONE),
    ];
    show(
      stepsDetail({
        whole: wholeRide({
          plannedS: 3_600,
          plannedLoad: 70,
          doneS: 2_400,
          doneLoad: 45,
          length: { kind: "short", seconds: 1_200 },
        }),
        steps: plannedSteps([warmUp, ...repeats(5, work, rest), coolDown], FTP),
        alignedBy: byLaps(slots, [
          { kind: "step", slot: 0 },
          {
            kind: "repeat",
            role: "work",
            reps: [
              { rep: 1, slot: 1 },
              { rep: 2, slot: 3 },
            ],
            averagePowerW: 261,
          },
          { kind: "repeat", role: "work", reps: [{ rep: 3, slot: 5 }], averagePowerW: 262 },
          { kind: "repeat", role: "work", reps: [{ rep: 4, slot: 7 }], averagePowerW: 236 },
          { kind: "repeat", role: "work", reps: [{ rep: 5, slot: 9 }], averagePowerW: null },
          {
            kind: "repeat",
            role: "rest",
            reps: [
              { rep: 1, slot: 2 },
              { rep: 2, slot: 4 },
              { rep: 3, slot: 6 },
            ],
            averagePowerW: 148,
          },
          { kind: "repeat", role: "rest", reps: [{ rep: 4, slot: 8 }], averagePowerW: null },
          { kind: "repeat", role: "rest", reps: [{ rep: 5, slot: 10 }], averagePowerW: null },
          { kind: "step", slot: 11 },
        ]),
      }),
    );
    render(<ActivityReviewView />);

    expect(rows()).toEqual([
      HEADER,
      ["Warm-up", "10 min, 121–174 W", "10 min, 150 W", "As planned"],
      ["Reps 1 and 2", "5 min at 252–265 W", "5 min at 259, 262 W", "As planned"],
      ["Rep 3", "5 min at 252–265 W", "6 min 20 s at 262 W", "1 min 20 s long"],
      ["Rep 4", "5 min at 252–265 W", "4 min 20 s at 236 W", "40 s short · 16 W below"],
      ["Rep 5", "5 min at 252–265 W", "Not done", "Not done"],
      ["Recoveries", "3 × 3 min easy", "3 × 3 min, 148 W", "As planned"],
      ["Recovery 4", "3 min easy", "Not done", "Not done"],
      ["Recovery 5", "3 min easy", "Not done", "Not done"],
      ["Cool-down", "10 min easy", "Not done", "Not done"],
      ["Whole ride", "1h 0m · Load 70", "40 min · Load 45", "20 min short"],
    ]);
    const chart = document.querySelector("[data-ride-chart]");
    expect(chart).toHaveTextContent("+1:20");
    expect(chart).toHaveTextContent("0:40 short");
    const marked = [...document.querySelectorAll("tbody tr")].map(
      (row) => row.querySelector('[aria-hidden="true"]') !== null,
    );
    expect(marked).toEqual([false, false, true, true, true, false, true, true, true, true]);
  });

  it("lists each merged rep's power up to six reps, and from seven shows the lowest to highest", () => {
    show(mergedReps([258, 252, 264, 255, 260, 257]));
    render(<ActivityReviewView />);

    expect(rows()[1]).toEqual([
      "Reps 1 to 6",
      "30 s at 252–265 W",
      "30 s at 258, 252, 264, 255, 260, 257 W",
      "As planned",
    ]);

    show(mergedReps([258, 252, 264, 255, 260, 257, 261]));

    expect(rows()[1]).toEqual([
      "Reps 1 to 7",
      "30 s at 252–265 W",
      "30 s at 252–264 W",
      "As planned",
    ]);

    show(mergedReps(Array.from({ length: 20 }, () => 255)));

    expect(rows()[1]).toEqual(["Reps 1 to 20", "30 s at 252–265 W", "30 s at 255 W", "As planned"]);
  });

  it.each([
    ["failed", "The laps in your file couldn’t be read, so only the whole ride is compared."],
    ["one-lap", "Your file has one lap for the whole ride, so only the whole ride is compared."],
    ["no-laps", "No laps could be found in your file, so only the whole ride is compared."],
    [
      "laps-dont-match",
      "Your laps don’t match the planned steps, so only the whole ride is compared.",
    ],
  ] as const)(
    "compares only the whole ride when the laps answer %s, and says why",
    (reason, line) => {
      show(timeDetail(reason));
      render(<ActivityReviewView />);

      expect(rows()).toEqual([
        HEADER,
        ["Whole ride", "1h 20m · Load 104", "1h 14m · Load 96", "6 min short"],
      ]);
      expect(screen.getByText(line)).toBeInTheDocument();
      expect(lapsStatus()?.textContent).toBe("");
      const figure = document.querySelector('[data-ride-chart="time"]');
      expect(figure?.querySelector("strong")).toHaveTextContent(
        "Planned steps and your power, by time from the start",
      );
      expect(figure?.querySelector("figcaption")).toHaveTextContent(
        "Not lined up by lap, so a stop or a long warm-up shifts the line.",
      );
      expect(figure).not.toHaveTextContent("your power, lined up by lap");
      expect(figure).not.toHaveTextContent(/your laps don’t match/u);
    },
  );

  it("says it is reading the laps under the table, with no chart yet", () => {
    show({ kind: "ready", activityId: RIDE, detail: timeDetail("reading"), waitedForLaps: true });
    render(<ActivityReviewView />);

    expect(rows()).toEqual([
      HEADER,
      ["Whole ride", "1h 20m · Load 104", "1h 14m · Load 96", "6 min short"],
    ]);
    expect(document.querySelector('[data-planned-done-line="reading"]')).toHaveTextContent(
      "Reading the laps in your file…",
    );
    expect(screen.queryByRole("img", { name: /^Chart:/u })).toBeNull();
  });

  it("keeps one polite live region while a ride opens, and says when its laps are read and how the read ended", () => {
    show({ kind: "loading", activityId: RIDE });
    render(<ActivityReviewView />);
    const status = lapsStatus();
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status?.textContent).toBe("");

    for (const [detail, said] of [
      [timeDetail("reading"), "Reading the laps in your file…"],
      [stepsDetail(), "Planned steps and your power, lined up by lap"],
      [timeDetail("reading"), "Reading the laps in your file…"],
      [
        timeDetail("failed"),
        "The laps in your file couldn’t be read, so only the whole ride is compared.",
      ],
    ] as const) {
      show({ kind: "ready", activityId: RIDE, detail, waitedForLaps: true });
      expect(lapsStatus()).toBe(status);
      expect(status?.textContent).toBe(said);
    }
  });

  it("says the table's title, not the chart's, when the laps line up but no chart is drawn", () => {
    show({ kind: "loading", activityId: RIDE });
    render(<ActivityReviewView />);

    for (const chart of [
      { kind: "none", reason: "no-ftp" },
      { kind: "none", reason: "too-many-steps" },
    ] as const) {
      show({ kind: "ready", activityId: RIDE, detail: timeDetail("reading"), waitedForLaps: true });
      show({
        kind: "ready",
        activityId: RIDE,
        detail: stepsDetail({ alignedBy: byLaps(MAIN_SLOTS, MAIN_ROWS, chart) }),
        waitedForLaps: true,
      });

      expect(document.querySelector("[data-ride-chart]")).toBeNull();
      expect(lapsStatus()?.textContent).toBe("Planned against done");
    }
  });

  it("says nothing aloud about the laps of a ride read before it was shown", () => {
    show(timeDetail("no-laps"));
    render(<ActivityReviewView />);

    expect(lapsStatus()?.textContent).toBe("");
    expect(
      screen.getByText("No laps could be found in your file, so only the whole ride is compared."),
    ).toBeInTheDocument();
  });

  it("shows only the summary for a ride with no file: no table and no chart", () => {
    show(timeDetail("no-file"));
    render(<ActivityReviewView />);

    expect(screen.queryByRole("table")).toBeNull();
    expect(document.querySelector("[data-ride-chart]")).toBeNull();
    expect(document.querySelector('dl[aria-label="Ride facts"]')).not.toBeNull();
  });

  it("shows targets in % with no chart when the ride's FTP is unknown", () => {
    const main = stepsDetail();
    const slots = main.alignedBy.kind === "laps" ? main.alignedBy.slots : [];
    const allFour = slots.map((entry, index) =>
      index === 7 ? slot(7, 480, done(480, 255, IN_BAND)) : entry,
    );
    show(
      stepsDetail({
        ftpWatts: null,
        steps: plannedSteps(main.steps, null),
        alignedBy: byLaps(
          allFour.map((entry) =>
            entry.done.kind === "done"
              ? { ...entry, done: { ...entry.done, power: { kind: "not-judged" } } }
              : entry,
          ),
          [
            { kind: "step", slot: 0 },
            {
              kind: "repeat",
              role: "work",
              reps: [1, 3, 5, 7].map((slotIndex, index) => ({ rep: index + 1, slot: slotIndex })),
              averagePowerW: 259,
            },
            {
              kind: "repeat",
              role: "rest",
              reps: [2, 4, 6].map((slotIndex, index) => ({ rep: index + 1, slot: slotIndex })),
              averagePowerW: 148,
            },
            { kind: "step", slot: 8 },
          ],
          { kind: "none", reason: "no-ftp" },
        ),
      }),
      { ftp: { kind: "unknown" } },
    );
    render(<ActivityReviewView />);

    expect(rows().slice(1, 3)).toEqual([
      ["Warm-up", "20 min, 55 → 75%", "20 min, 176 W", "As planned"],
      ["Reps 1 to 4", "8 min at 94–99%", "8 min at 258, 261, 263, 255 W", "As planned"],
    ]);
    expect(screen.queryByRole("img", { name: /^Chart:/u })).toBeNull();
    expect(screen.getAllByText("No FTP is known for this ride.")).toHaveLength(1);
  });

  it("shows only time in heart-rate zones when the ride has no power: no per-step table and no As planned", () => {
    show(
      stepsDetail({
        whole: wholeRide({ plannedS: 9_000, doneS: 8_640, length: { kind: "as-planned" } }),
        alignedBy: {
          kind: "time",
          reason: "laps-dont-match",
          chart: { kind: "none", reason: "no-power" },
        },
        heartRate: { fromZone: 2, toZone: 2, percent: 70 },
      }),
    );
    const view = render(<ActivityReviewView />);

    const heartRate = screen.getByRole("region", { name: "Heart rate, no power" });
    expect(heartRate).toHaveTextContent(
      "Planned: 2h 30m in Zone 2. Done: 2h 24m, 70% in heart-rate Zone 2.",
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("As planned")).toBeNull();
    expect(document.body).not.toHaveTextContent(/\d+\u2060?–\u2060?\d+ W/u);

    show(
      stepsDetail({
        alignedBy: {
          kind: "time",
          reason: "laps-dont-match",
          chart: { kind: "none", reason: "no-power" },
        },
        heartRate: { fromZone: 3, toZone: 4, percent: 41 },
      }),
    );
    view.rerender(<ActivityReviewView />);
    expect(screen.getByRole("region", { name: "Heart rate, no power" })).toHaveTextContent(
      "Planned: 1h 20m in Zones 3 to 4. Done: 1h 14m, 41% in heart-rate Zones 3 to 4.",
    );
  });

  it("gives the FTP without 'Targets use' under the heart-rate card, which shows no targets", () => {
    const ftpLine = () => document.querySelector("[data-ride-ftp]");
    show(stepsDetail());
    const view = render(<ActivityReviewView />);
    expect(ftpLine()).toHaveTextContent("Targets use FTP 268 W from intervals.icu.");

    show(
      stepsDetail({
        alignedBy: byLaps(MAIN_SLOTS, MAIN_ROWS, { kind: "none", reason: "no-power" }),
        heartRate: { fromZone: 2, toZone: 2, percent: 70 },
      }),
    );
    view.rerender(<ActivityReviewView />);
    expect(screen.getByRole("region", { name: "Heart rate, no power" })).toBeVisible();
    expect(ftpLine()?.firstElementChild).toHaveTextContent(/^FTP 268 W from intervals\.icu\.$/u);
    expect(ftpLine()?.contains(screen.getByRole("button", { name: "FTP history" }))).toBe(true);

    show(stepsDetail());
    view.rerender(<ActivityReviewView />);
    expect(ftpLine()).toHaveTextContent("Targets use FTP 268 W from intervals.icu.");
  });

  it.each([
    ["while the detail loads", { kind: "loading", activityId: RIDE }],
    ["when the detail can't be read", { kind: "unavailable", activityId: RIDE }],
    [
      "for a workout with no steps",
      { kind: "no-steps", planWorkoutId: WORKOUT.planWorkoutId, whole: wholeRide() },
    ],
    ["for a ride with no file but a power stream", timeDetail("no-file")],
    ["while the laps are read, before any target is drawn", timeDetail("reading")],
    [
      "when the laps don't line up and the steps are too many to draw",
      stepsDetail({
        alignedBy: {
          kind: "time",
          reason: "one-lap",
          chart: { kind: "none", reason: "too-many-steps" },
        },
      }),
    ],
  ] as const)(
    "gives the FTP without 'Targets use' %s, as no targets are on screen",
    (_, detail) => {
      show(detail);
      render(<ActivityReviewView />);

      expect(screen.queryByText(/\d+\u2060?–\u2060?\d+ W/u)).toBeNull();
      expect(document.querySelector("[data-ride-ftp]")?.firstElementChild).toHaveTextContent(
        /^FTP 268 W from intervals\.icu\.$/u,
      );
    },
  );

  it.each([
    ["the steps line up with the laps", stepsDetail()],
    [
      "the steps line up but are too many to draw",
      stepsDetail({
        alignedBy: byLaps(MAIN_SLOTS, MAIN_ROWS, { kind: "none", reason: "too-many-steps" }),
      }),
    ],
    ["the steps are drawn by time", timeDetail("laps-dont-match")],
  ] as const)("says 'Targets use' when %s", (_, detail) => {
    show(detail);
    render(<ActivityReviewView />);

    expect(document.querySelector("[data-ride-ftp]")).toHaveTextContent(
      "Targets use FTP 268 W from intervals.icu.",
    );
  });

  it.each([
    [
      "no power or heart rate",
      { averageHeartRateBpm: null },
      "This ride has no power or heart rate, so only its length is compared.",
    ],
    [
      "heart rate but no heart-rate zone times",
      { averageHeartRateBpm: 138 },
      "With no power and no heart-rate zones in intervals.icu, only this ride’s length is compared.",
    ],
  ] as const)(
    "compares only the length of a ride with %s, even when its laps fit",
    (_, rideExtra, line) => {
      show(unmeasured(), { ...NO_POWER, ...rideExtra });
      render(<ActivityReviewView />);

      expect(rows()).toEqual([
        HEADER,
        ["Whole ride", "1h 20m · Load 104", "1h 14m", "6 min short"],
      ]);
      expect(document.querySelector("[data-planned-done-line]")).toHaveTextContent(line);
      expect(screen.queryByText("As planned")).toBeNull();
      expect(document.body).not.toHaveTextContent(/\d+\u2060?–\u2060?\d+ W/u);
      expect(document.querySelector("[data-ride-chart]")).toBeNull();
      expect(screen.queryByRole("region", { name: "Heart rate, no power" })).toBeNull();
      expect(document.querySelector("[data-ride-ftp]")?.firstElementChild).toHaveTextContent(
        /^FTP 268 W from intervals\.icu\.$/u,
      );
    },
  );

  it("reads the laps of a ride with no power or heart rate, then says aloud that only its length is compared", () => {
    show({ kind: "loading", activityId: RIDE }, NO_DATA);
    render(<ActivityReviewView />);

    show(
      {
        kind: "ready",
        activityId: RIDE,
        detail: unmeasured({
          alignedBy: {
            kind: "time",
            reason: "reading",
            chart: { kind: "none", reason: "no-power" },
          },
        }),
        waitedForLaps: true,
      },
      NO_DATA,
    );
    expect(document.querySelector('[data-planned-done-line="reading"]')).toHaveTextContent(
      "Reading the laps in your file…",
    );
    expect(lapsStatus()?.textContent).toBe("Reading the laps in your file…");

    show({ kind: "ready", activityId: RIDE, detail: unmeasured(), waitedForLaps: true }, NO_DATA);
    expect(lapsStatus()?.textContent).toBe(
      "This ride has no power or heart rate, so only its length is compared.",
    );

    show({ kind: "ready", activityId: RIDE, detail: unmeasured(), waitedForLaps: false }, NO_DATA);
    expect(lapsStatus()?.textContent).toBe("");
  });

  it("compares only the length of an FTP test with no power, and says an FTP test needs power", () => {
    const detail = ftpTestWithoutStream(null);
    show(detail, NO_POWER);
    const view = render(<ActivityReviewView />);

    expect(rows()).toEqual([HEADER, ["Whole ride", "49 min · Load 60", "49 min", "As planned"]]);
    expect(document.querySelector("[data-planned-done-line]")).toHaveTextContent(
      "An FTP test needs power, so heart rate can’t set your FTP.",
    );
    expect(
      screen.getAllByText("An FTP test needs power, so heart rate can’t set your FTP."),
    ).toHaveLength(1);

    show(detail, { ...NO_POWER, averageHeartRateBpm: null });
    view.rerender(<ActivityReviewView />);
    expect(document.querySelector("[data-planned-done-line]")).toHaveTextContent(
      "This ride has no power or heart rate, so only its length is compared.",
    );
  });

  it.each([
    ["with heart rate", 152],
    ["without heart rate", null],
  ] as const)(
    "compares only the length of a ride with average power but no power over time, %s, and says so aloud",
    (_, averageHeartRateBpm) => {
      show({ kind: "loading", activityId: RIDE }, { averageHeartRateBpm });
      render(<ActivityReviewView />);
      show(
        {
          kind: "ready",
          activityId: RIDE,
          detail: unmeasured({ whole: wholeRide() }),
          waitedForLaps: true,
        },
        { averageHeartRateBpm },
      );

      expect(rows()).toEqual([
        HEADER,
        ["Whole ride", "1h 20m · Load 104", "1h 14m · Load 96", "6 min short"],
      ]);
      expect(document.querySelector("[data-planned-done-line]")).toHaveTextContent(
        NO_POWER_OVER_TIME,
      );
      expect(lapsStatus()?.textContent).toBe(NO_POWER_OVER_TIME);
      expect(document.querySelector('dl[aria-label="Ride facts"]')).toHaveTextContent(
        /Average power214\sW/u,
      );
      expect(screen.queryByText("As planned")).toBeNull();
      expect(document.body).not.toHaveTextContent(/\d+\u2060?–\u2060?\d+ W/u);
      expect(document.querySelector("[data-ride-chart]")).toBeNull();
      expect(screen.queryByRole("region", { name: "Heart rate, no power" })).toBeNull();
      expect(document.querySelector("[data-ride-ftp]")?.firstElementChild).toHaveTextContent(
        /^FTP 268 W from intervals\.icu\.$/u,
      );
    },
  );

  it("shows the length line only once the verdict's state is read, never before the waiting card", () => {
    const detail = ftpTestWithoutStream(231);
    show(detail, { ...NO_POWER, averagePowerW: 231 });
    const review = (blocked: "none" | "waiting-for-file"): RideReviewState => ({
      kind: "ready",
      activityId: RIDE,
      review: {
        activityId: RIDE,
        verdict: { state: "not-written" },
        replies: 0,
        blocked,
        fileCheckedAtMs: null,
        note: null,
      },
      asking: "idle",
      note: "idle",
    });
    act(() => {
      useEnduragentStore.setState({ rideReview: { kind: "loading", activityId: RIDE } });
    });
    const view = render(<ActivityReviewView />);
    expect(document.querySelector("[data-planned-done-line]")).toBeNull();
    act(() => {
      useEnduragentStore.setState({ rideReview: review("waiting-for-file") });
    });
    view.rerender(<ActivityReviewView />);
    expect(document.querySelector("[data-planned-done-line]")).toBeNull();
    expect(screen.getByRole("region", { name: "Waiting for this ride’s file" })).toBeVisible();
    act(() => {
      useEnduragentStore.setState({ rideReview: review("none") });
    });
    view.rerender(<ActivityReviewView />);
    expect(document.querySelector("[data-planned-done-line]")).toHaveTextContent(
      NO_POWER_OVER_TIME,
    );
  });

  it("gives an FTP test with average power but no power over time the average power line, not the FTP test line", () => {
    const detail = ftpTestWithoutStream(231);
    show(detail, { ...NO_POWER, averagePowerW: 231 });
    const view = render(<ActivityReviewView />);

    expect(rows()).toEqual([HEADER, ["Whole ride", "49 min · Load 60", "49 min", "As planned"]]);
    expect(document.querySelector("[data-planned-done-line]")).toHaveTextContent(
      NO_POWER_OVER_TIME,
    );
    expect(
      screen.queryByText("An FTP test needs power, so heart rate can’t set your FTP."),
    ).toBeNull();

    show(detail, { ...NO_POWER, averagePowerW: 231, averageHeartRateBpm: null });
    view.rerender(<ActivityReviewView />);
    expect(document.querySelector("[data-planned-done-line]")).toHaveTextContent(
      NO_POWER_OVER_TIME,
    );
  });

  it("says when a workout has too many steps to draw", () => {
    show(
      stepsDetail({
        alignedBy: {
          kind: "time",
          reason: "one-lap",
          chart: { kind: "none", reason: "too-many-steps" },
        },
      }),
    );
    render(<ActivityReviewView />);
    expect(screen.getByText("This workout has too many steps to draw.")).toBeInTheDocument();
  });

  it("compares the whole ride for a workout with no steps", () => {
    show({
      kind: "no-steps",
      planWorkoutId: WORKOUT.planWorkoutId,
      whole: wholeRide({ plannedLoad: null, doneLoad: null }),
    });
    render(<ActivityReviewView />);

    expect(rows()).toEqual([HEADER, ["Whole ride", "1h 20m", "1h 14m", "6 min short"]]);
  });

  it("adds nothing before the match is confirmed, while the detail loads, or for another ride", () => {
    for (const state of [
      { kind: "not-confirmed" } as const,
      { kind: "loading", activityId: RIDE } as const,
      { kind: "unavailable", activityId: RIDE } as const,
      {
        kind: "ready",
        activityId: rideId("z"),
        detail: stepsDetail(),
        waitedForLaps: true,
      } as const,
    ]) {
      show(state);
      const view = render(<ActivityReviewView />);
      expect(screen.queryByRole("table")).toBeNull();
      expect(document.querySelector("[data-ride-chart]")).toBeNull();
      view.unmount();
    }
  });

  it("shows weighted average power as not recorded for an intervals.icu ride without it", () => {
    show({ kind: "not-confirmed" }, { weightedPowerW: null });
    render(<ActivityReviewView />);

    const facts = document.querySelector<HTMLElement>('dl[aria-label="Ride facts"]');
    if (facts === null) throw new Error("The ride facts are missing");
    expect(facts).toHaveTextContent("Weighted average powerNot recorded");
    expect(within(facts).getByRole("link", { name: "Open in intervals.icu" })).toBeVisible();
  });

  it("leaves out the two intervals.icu facts for a ride that isn't from intervals.icu", () => {
    show(
      { kind: "not-confirmed" },
      { fromIntervals: false, weightedPowerW: null, intervalsActivityId: null },
    );
    render(<ActivityReviewView />);

    const facts = document.querySelector('dl[aria-label="Ride facts"]');
    expect([...(facts?.querySelectorAll("dt") ?? [])].map((term) => term.textContent)).toEqual([
      "Riding time",
      "Distance",
      "Load",
      "Average power",
      "Average heart rate",
      "Perceived exertion",
    ]);
    expect(facts).not.toHaveTextContent("Not recorded");
  });
});
