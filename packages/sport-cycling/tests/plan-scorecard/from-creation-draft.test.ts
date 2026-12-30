import { describe, expect, it } from "vitest";
import type { CreationLimitRule } from "../../src/creation-limits.js";
import { athleteCardOf, planOf } from "../../src/plan-scorecard/from-creation-draft.js";
import type { PlanSession } from "../../src/plan-scorecard/plan.js";
import type { WorkoutBlock, WorkoutStep } from "../../src/workout-steps.js";
import { built, v2Input } from "../helpers/creation-build-input.js";

const RULES: readonly CreationLimitRule[] = [
  { kind: "weekday-duration", day: 2, minutes: 75 },
  { kind: "weekday-unavailable", day: 1 },
  { kind: "hard-weekday", day: 7 },
  { kind: "fixed-ride", day: 6, minutes: 90, effort: "hard" },
  { kind: "time-off", start: "1999-01-04", end: "1999-01-08" },
  { kind: "date-duration", date: "1999-01-12", minutes: 40 },
  { kind: "no-training", start: "1999-01-20" },
  { kind: "no-hard-training", end: "1999-01-10" },
  { kind: "max-duration", minutes: 120 },
];

const sessions = (input = v2Input()): readonly PlanSession[] =>
  planOf(built(input)).weeks.flatMap((week) => week.sessions);

describe("the athlete card made from the builder's input", () => {
  it("keeps every kind of limit rule", () => {
    expect(athleteCardOf(v2Input({ limits: { rules: RULES } })).rules).toEqual([
      { kind: "weekday-minutes", weekday: 2, minutes: 75 },
      { kind: "weekday-blocked", weekday: 1 },
      { kind: "weekday-without-hard", weekday: 7 },
      { kind: "group-ride", weekday: 6, minutes: 90, effort: "hard" },
      { kind: "dates-blocked", from: "1999-01-04", to: "1999-01-08" },
      { kind: "dates-minutes", from: "1999-01-12", to: "1999-01-12", minutes: 40 },
      { kind: "dates-blocked", from: "1999-01-20", to: null },
      { kind: "dates-without-hard", from: null, to: "1999-01-10" },
      { kind: "dates-minutes", from: null, to: null, minutes: 120 },
    ]);
  });

  it("turns hours into minutes and leaves out what the builder never asks", () => {
    expect(athleteCardOf(v2Input())).toEqual({
      weeklyMinutesLimit: 420,
      longestRideMinutes: 180,
      rideDays: { kind: "chosen", weekdays: [2, 4, 6, 7] },
      rules: [],
      maxHardSessionsPerWeek: null,
      goal: { kind: "focus", focus: "general", weeks: 8 },
      recentRiding: "regular",
      ftpWatts: 248,
      today: "1998-12-05",
      weekStartsOn: 1,
      testFirst: false,
    });
  });

  it("carries the date of the event", () => {
    const goal = { kind: "event", name: "Valley Gran Fondo", date: "1999-02-27" } as const;
    expect(athleteCardOf(v2Input({ goal })).goal).toEqual({ kind: "event", date: "1999-02-27" });
  });

  it("refuses a day that is no weekday", () => {
    expect(() => athleteCardOf(v2Input({ firstDay: 8 }))).toThrow("A weekday is 1 to 7, not 8.");
  });

  it("carries the chosen start and the wish to test first", () => {
    const overrides = { start: "1998-12-07", ftp: { kind: "test-first" } } as const;
    expect(athleteCardOf(v2Input({ overrides, firstDay: 7 }))).toMatchObject({
      weekStartsOn: 7,
      chosenStart: "1998-12-07",
      testFirst: true,
      ftpWatts: null,
    });
  });

  it.each([
    [undefined, 248],
    [{ kind: "intervals-ftp" }, 248],
    [{ kind: "eftp", watts: 231 }, 231],
    [{ kind: "typed", watts: 260 }, 260],
    [{ kind: "test-first" }, null],
    [{ kind: "by-feel" }, null],
  ] as const)("reads the FTP choice %o", (ftp, watts) => {
    const overrides = ftp === undefined ? {} : { ftp };
    expect(athleteCardOf(v2Input({ overrides })).ftpWatts).toBe(watts);
  });
});

describe("the plan made from the builder's draft", () => {
  it("keeps every week and session, with steps that repeat written out", () => {
    const draft = built(v2Input());
    const plan = planOf(draft);
    expect(plan.weeks.map(({ number, start, end }) => ({ number, start, end }))).toEqual(
      draft.weeks.map(({ number, start, end }) => ({ number, start, end })),
    );
    expect(plan.weeks.map((week) => week.sessions.map(({ id }) => id))).toEqual(
      draft.weeks.map((week) => week.workouts.map(({ id }) => id)),
    );
    const intervals = sessions().find(({ name }) => name === "Controlled effort");
    expect(intervals?.steps?.length).toBeGreaterThan(5);
  });

  it("gives each session its role", () => {
    const input = v2Input({
      goal: { kind: "event", name: "Valley Gran Fondo", date: "1999-02-27" },
      limits: { rules: [{ kind: "fixed-ride", day: 6, minutes: 90, effort: "hard" }] },
      overrides: { ftp: { kind: "test-first" } },
    });
    const byRole = new Map(sessions(input).map((session) => [session.role, session]));
    expect([...byRole.keys()].sort()).toEqual(["event", "fitness-test", "group-ride", "training"]);
    expect(byRole.get("group-ride")).toMatchObject({ steps: null, statedEffort: "hard" });
    expect(byRole.get("event")).toMatchObject({ steps: null, statedEffort: null });
    expect(byRole.get("fitness-test")?.statedEffort).toBeNull();
  });

  it("keeps an easy group ride easy", () => {
    const rule = { kind: "fixed-ride", day: 6, minutes: 90, effort: "easy" } as const;
    const groupRides = sessions(v2Input({ limits: { rules: [rule] } })).filter(
      ({ role }) => role === "group-ride",
    );
    expect(new Set(groupRides.map(({ statedEffort }) => statedEffort))).toEqual(new Set(["easy"]));
  });

  it("is called after the event or the focus", () => {
    const goal = { kind: "event", name: "Valley Gran Fondo", date: "1999-02-27" } as const;
    expect(planOf(built(v2Input({ goal }))).title).toBe("Valley Gran Fondo");
    expect(planOf(built(v2Input())).title).toBe("general");
    const draft = built(v2Input());
    const older = (outcome?: string) =>
      planOf({ ...draft, goal: { kind: "fitness", weeks: 8, outcome } }).title;
    expect([older("Ride every week"), older()]).toEqual(["Ride every week", "fitness"]);
  });

  it("copies what the draft says and corrects nothing", () => {
    const draft = built(v2Input({ overrides: { ftp: { kind: "test-first" } } }));
    const changed = {
      ...draft,
      weeks: draft.weeks.map((week) => ({
        ...week,
        workouts: week.workouts.map((workout) => ({
          ...workout,
          minutes: workout.minutes + 7,
          pinned: true,
        })),
      })),
    };
    const minutes = (from: typeof draft) =>
      from.weeks.flatMap((week) => week.workouts.map((workout) => workout.minutes));
    const read = planOf(changed).weeks.flatMap((week) => week.sessions);
    expect(read.map((session) => session.minutes)).toEqual(minutes(draft).map((each) => each + 7));
    expect(read.filter(({ role }) => role === "fitness-test")).toHaveLength(1);
  });

  it("keeps every kind of target, with both ends of a ramp", () => {
    const draft = built(v2Input());
    const [week] = draft.weeks;
    const [workout] = week.workouts;
    if (workout.content === undefined) throw new Error("The first workout has no steps.");
    const step = (seconds: number, target: WorkoutStep["target"]): WorkoutBlock => ({
      kind: "step",
      step: { part: "main", seconds, target },
    });
    const blocks = [
      step(600, { kind: "ramp", from: 45, to: 75 }),
      step(90, { kind: "steady", percent: 62 }),
      step(300, { kind: "range", low: 88, high: 94 }),
      step(1200, { kind: "max" }),
    ];
    const content = { ...workout.content, blocks };
    const changed = { ...draft, weeks: [{ ...week, workouts: [{ ...workout, content }] }] };
    expect(planOf(changed).weeks[0].sessions[0].steps).toEqual([
      { minutes: 10, target: { kind: "ramp", from: 45, to: 75 } },
      { minutes: 1.5, target: { kind: "steady", percent: 62 } },
      { minutes: 5, target: { kind: "range", low: 88, high: 94 } },
      { minutes: 20, target: { kind: "all-out" } },
    ]);
  });

  it("keeps the reason the plan gives for a ride", () => {
    const claims = sessions().map(({ claimedPurpose }) => claimedPurpose);
    const workouts = built(v2Input()).weeks.flatMap((week) => week.workouts);
    expect(claims).toEqual(workouts.map(({ content }) => content?.why ?? null));
    expect(claims.some((claim) => claim !== null)).toBe(true);
  });

  it("leaves the day out when the week is flexible", () => {
    const { usableWeekdays: _days, ...week } = {
      usableWeekdays: [],
      weeklyHoursLimit: 7,
      longestWorkoutHours: 3,
      baseline: "regular",
    } as const;
    const flexible = sessions(v2Input({ week: { mode: "flexible", ...week } }));
    expect(flexible.length).toBeGreaterThan(0);
    expect(flexible.every(({ date }) => date === null)).toBe(true);
  });

  it("marks the phase and the easier weeks as claims", () => {
    const { weeks } = planOf(built(v2Input()));
    expect(weeks.filter(({ claimedEasier }) => claimedEasier).map(({ number }) => number)).toEqual(
      built(v2Input())
        .weeks.filter(({ phase }) => phase?.easier)
        .map(({ number }) => number),
    );
    expect(weeks.every(({ claimedPhase }) => claimedPhase !== null)).toBe(true);
  });

  it("claims nothing for a week without a phase", () => {
    const draft = built(v2Input());
    const weeks = draft.weeks.map(({ phase: _phase, ...week }) => week);
    for (const { claimedPhase, claimedEasier } of planOf({ ...draft, weeks }).weeks)
      expect([claimedPhase, claimedEasier]).toEqual([null, null]);
  });
});
