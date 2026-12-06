import { addCivilDays, dateKeyFromText, weekdayForDateKey } from "@enduragent/kernel/planning";
import { describe, expect, it } from "vitest";
import type { CreationBuildInput } from "../src/creation-build-input.js";
import { isHardKind, type CreationDraft } from "../src/creation-draft-builder.js";
import {
  rulesFor,
  type CreationAvailability,
  type CreationLimitRule,
  type CreationLimits,
} from "../src/creation-limits.js";
import { civilText } from "../src/creation-week-sessions.js";
import {
  applySupportingEventIntent,
  supportingEventWorkoutLimitExplanation,
} from "../src/plan-change.js";
import { allWorkouts, built, v2Input, weekMinutes } from "./helpers/creation-build-input.js";

const RACE = "1998-10-10";

const RACE_WEEK: CreationAvailability = {
  mode: "fixed",
  weeklyHoursLimit: 6,
  longestWorkoutHours: 3,
  usableWeekdays: [2, 3, 6, 7],
};

function startedOn(
  today: string,
  availability: CreationAvailability,
  goal: CreationBuildInput["goal"],
  rules: CreationLimitRule[] = [],
): CreationBuildInput {
  return v2Input({
    today,
    goal,
    week: { ...availability, baseline: "regular" },
    limits: { rules },
    overrides: { start: today },
  });
}

function raceInput(availability: CreationAvailability = RACE_WEEK, date = RACE) {
  return startedOn("1998-08-25", availability, {
    kind: "event",
    name: "Synthetic Gran Fondo",
    date,
  });
}

function weekday(date: string | null): number {
  return weekdayForDateKey(dateKeyFromText(date ?? "")) || 7;
}

function totals(draft: CreationDraft): number[] {
  return draft.weeks.map(weekMinutes);
}

function longRides(draft: CreationDraft) {
  return draft.weeks.map((week) => week.workouts.find((workout) => workout.kind === "long"));
}

describe("a Chat Plan Draft built from 6 h a week, a 3 h longest ride and Tue, Wed, Sat, Sun", () => {
  it("keeps every week within 6 hours, race included", () => {
    const draft = built(raceInput());
    expect(draft.weeks).toHaveLength(7);
    for (const total of totals(draft)) expect(total).toBeLessThanOrEqual(360);
  });

  it("uses every chosen day in a full week and no other day", () => {
    const draft = built(raceInput());
    for (const week of draft.weeks.slice(0, -1))
      expect(week.workouts.map((workout) => weekday(workout.date))).toEqual([2, 3, 6, 7]);
    for (const workout of allWorkouts(draft))
      if (workout.kind !== "event") expect([2, 3, 6, 7]).toContain(weekday(workout.date));
  });

  it("never plans a ride longer than 3 hours, and builds the long ride up to 3 hours on the weekend", () => {
    const draft = built(raceInput());
    for (const workout of allWorkouts(draft)) expect(workout.minutes).toBeLessThanOrEqual(180);
    const long = longRides(draft);
    expect(Math.max(...long.map((workout) => workout?.minutes ?? 0))).toBe(180);
    expect(long[0]?.minutes).toBeLessThan(180);
    for (const workout of long.filter((ride) => ride !== undefined))
      expect([6, 7]).toContain(weekday(workout.date));
  });

  it("builds, recovers, peaks and tapers into the race", () => {
    const [w1, w2, w3, recovery, build5, peak, race] = totals(built(raceInput()));
    expect(recovery).toBeLessThan(w3 ?? 0);
    expect(build5).toBeGreaterThan(recovery ?? 0);
    expect(peak).toBeGreaterThanOrEqual(build5 ?? 0);
    expect(peak).toBeGreaterThan(w1 ?? 0);
    expect(peak).toBe(Math.max(w1 ?? 0, w2 ?? 0, w3 ?? 0, recovery ?? 0, build5 ?? 0, peak ?? 0));
    expect(race).toBeLessThan(peak ?? 0);
    const raceWeek = built(raceInput()).weeks.at(-1);
    expect(raceWeek?.workouts.some((workout) => workout.kind === "long")).toBe(false);
    expect(
      raceWeek?.workouts.every((workout) => workout.kind === "event" || workout.minutes <= 45),
    ).toBe(true);
  });

  it("schedules nothing after race day", () => {
    const workouts = allWorkouts(built(raceInput()));
    expect(workouts.filter((workout) => (workout.date ?? "") > RACE)).toEqual([]);
    expect(workouts.filter((workout) => workout.date === RACE)).toEqual([
      expect.objectContaining({ kind: "event", name: "Synthetic Gran Fondo", pinned: true }),
    ]);
  });

  it("keeps the race week's flexible pool to the days before the race", () => {
    const draft = built(
      raceInput({ mode: "flexible", weeklyHoursLimit: 6, longestWorkoutHours: 3 }, "1998-10-07"),
    );
    const raceWeek = draft.weeks.at(-1);
    expect(raceWeek?.start).toBe("1998-10-06");
    expect(raceWeek?.workouts.filter((workout) => workout.kind !== "event")).toHaveLength(1);
    for (const week of draft.weeks.slice(0, -1)) expect(week.workouts).toHaveLength(3);
    for (const total of totals(draft)) expect(total).toBeLessThanOrEqual(360);
  });

  it("is the same Draft, with the same fingerprints, for the same input", () => {
    const first = built(raceInput());
    const second = built(raceInput());
    expect(second).toEqual(first);
    expect(second.inputFingerprint).toBe(first.inputFingerprint);
    expect(second.outputFingerprint).toBe(first.outputFingerprint);
  });
});

function calendarWeekCounts(draft: CreationDraft): number[] {
  const counts = new Map<number, number>();
  for (const workout of allWorkouts(draft)) {
    if (workout.date === null) continue;
    const key = dateKeyFromText(workout.date);
    const monday = addCivilDays(key, 1 - weekday(workout.date));
    counts.set(monday, (counts.get(monday) ?? 0) + 1);
  }
  return [...counts.values()];
}

function expectSoundDraft(value: CreationBuildInput): CreationDraft {
  const draft = built(value);
  expect(supportingEventWorkoutLimitExplanation(draft)).toBeNull();
  for (const week of draft.weeks) expect(week.workouts.length).toBeLessThanOrEqual(5);
  for (const count of calendarWeekCounts(draft)) expect(count).toBeLessThanOrEqual(5);

  const hardDates = new Set(
    allWorkouts(draft)
      .filter((workout) => isHardKind(workout.kind) && workout.date !== null)
      .map((workout) => workout.date),
  );
  for (const date of hardDates)
    expect(
      hardDates.has(civilText(addCivilDays(dateKeyFromText(date ?? ""), 1))),
      `hard ride on ${date} and the day after`,
    ).toBe(false);

  const minutes = totals(draft);
  for (const [index, week] of draft.weeks.entries())
    if (index > 0 && week.phase?.easier === true)
      expect(minutes[index], `week ${index + 1} is easier than week ${index}`).toBeLessThan(
        minutes[index - 1] ?? 0,
      );

  const limits: CreationLimits = { availability: value.week, rules: value.limits.rules };
  const todayKey = dateKeyFromText(value.today);
  const raceDate = value.goal.kind === "event" ? value.goal.date : null;
  for (let key = dateKeyFromText(draft.start); key <= dateKeyFromText(draft.end);) {
    const date = civilText(key);
    const rule = rulesFor(limits, key);
    key = addCivilDays(key, 1);
    if (dateKeyFromText(date) <= todayKey || date === raceDate) continue;
    const { week } = value;
    const usable = week.mode === "flexible" || week.usableWeekdays.includes(weekday(date));
    if (!usable || rule.unavailable || rule.minutes <= 0) continue;
    const result = applySupportingEventIntent({
      draft,
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: "Club ride",
        date,
        role: "Training",
      },
      eventId: "club",
      todayDateKey: todayKey,
      rules: limits,
    });
    expect(result.status, `an event on ${date}`).toBe("changed");
  }
  return draft;
}

const everyDay = [1, 2, 3, 4, 5, 6, 7];
const fourWeeks = { kind: "focus", focus: "general", weeks: 4 } as const;
const eightWeeks = { kind: "focus", focus: "general", weeks: 8 } as const;

describe("a Chat Plan Draft for an athlete who can ride every day", () => {
  it.each([
    "1998-08-24",
    "1998-08-25",
    "1998-08-26",
    "1998-08-27",
    "1998-08-28",
    "1998-08-29",
    "1998-08-30",
  ])(
    "plans at most 5 rides a week from a start on %s, so an event can still be added on any day",
    (today) => {
      for (const goal of [
        eightWeeks,
        { kind: "event", name: "Synthetic Gran Fondo", date: RACE },
      ] as const) {
        const availability = {
          mode: "fixed",
          weeklyHoursLimit: 10,
          longestWorkoutHours: 3,
          usableWeekdays: everyDay,
        } as const;
        const draft = expectSoundDraft(startedOn(today, availability, goal));
        expect(draft.weeks[1]?.workouts).toHaveLength(5);
      }
    },
  );
});

describe("a Chat Plan Draft across the edges of its weeks", () => {
  it("keeps room for an event in the calendar week where days off squeeze two Plan weeks together", () => {
    const draft = expectSoundDraft(
      startedOn(
        "1998-07-09",
        { mode: "fixed", weeklyHoursLimit: 6, longestWorkoutHours: 3, usableWeekdays: everyDay },
        fourWeeks,
        [{ kind: "time-off", start: "1998-07-10", end: "1998-07-11" }],
      ),
    );
    expect(Math.max(...calendarWeekCounts(draft))).toBe(5);
  });

  it("keeps room for an event in the race's calendar week, riding Mon to Sat", () => {
    expectSoundDraft(
      startedOn(
        "1998-07-09",
        {
          mode: "fixed",
          weeklyHoursLimit: 5,
          longestWorkoutHours: 1.5,
          usableWeekdays: [1, 2, 3, 4, 5, 6],
        },
        { kind: "event", name: "Synthetic Gran Fondo", date: "1998-09-20" },
      ),
    );
  });

  it("never puts hard rides on back-to-back days where one Plan week meets the next", () => {
    expectSoundDraft(
      startedOn(
        "1998-07-07",
        {
          mode: "fixed",
          weeklyHoursLimit: 6,
          longestWorkoutHours: 2,
          usableWeekdays: [1, 2, 3, 4],
        },
        eightWeeks,
      ),
    );
  });

  it("eases the hard ride the day before an FTP test that lands at the start of the next week", () => {
    const value = startedOn(
      "1998-07-07",
      { mode: "fixed", weeklyHoursLimit: 6, longestWorkoutHours: 2, usableWeekdays: [1, 2, 3] },
      { kind: "event", name: "Hill climb", date: "1998-08-02" },
      [{ kind: "max-duration", minutes: 45, end: "1998-07-13" }],
    );
    expect(
      allWorkouts(built(value)).find((workout) => workout.date === "1998-07-13"),
    ).toMatchObject({ kind: "hard", minutes: 45 });
    const workouts = allWorkouts(
      expectSoundDraft({
        ...value,
        overrides: { ...value.overrides, ftp: { kind: "test-first" } },
      }),
    );
    expect(workouts.find((workout) => workout.kind === "ftp-test")?.date).toBe("1998-07-14");
    expect(workouts.find((workout) => workout.date === "1998-07-13")).toMatchObject({
      kind: "endurance",
      name: "Endurance ride",
      minutes: 45,
    });
  });

  it.each([6, 8, 10])(
    "makes every easier week lighter than the week before it at %s h a week and a 1.5 h longest ride",
    (hours) => {
      for (const mode of ["fixed", "flexible"] as const)
        expectSoundDraft(
          startedOn(
            "1998-07-06",
            mode === "fixed"
              ? {
                  mode,
                  weeklyHoursLimit: hours,
                  longestWorkoutHours: 1.5,
                  usableWeekdays: [1, 2, 3],
                }
              : { mode, weeklyHoursLimit: hours, longestWorkoutHours: 1.5 },
            eightWeeks,
          ),
        );
    },
  );
});
