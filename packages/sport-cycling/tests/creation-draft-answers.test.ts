import { addCivilDays, dateKeyFromText, weekdayForDateKey } from "@enduragent/kernel/planning";
import { describe, expect, it } from "vitest";
import {
  buildCreationDraft,
  civilText,
  isHardKind,
  rulesFor,
  type CreationDraft,
  type CreationDraftInput,
} from "../src/creation-draft-builder.js";
import { creationPeriodization } from "../src/creation-week-sessions.js";
import {
  applySupportingEventIntent,
  supportingEventWorkoutLimitExplanation,
} from "../src/plan-change.js";

const RACE = "1998-10-10";

function raceInput(): CreationDraftInput {
  return {
    today: "1998-08-25",
    ftp: null,
    answers: {
      goal: { kind: "event", name: "Synthetic Gran Fondo", date: RACE },
      availability: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 3,
        usableWeekdays: [2, 3, 6, 7],
      },
      startTiming: { kind: "as-soon-as-possible" },
      restriction: { kind: "none" },
      commitments: { kind: "none" },
      baseline: "regular",
      success: { kind: "event-finish", choice: "finish-comfortably" },
    },
  };
}

function build(value: CreationDraftInput): CreationDraft {
  const result = buildCreationDraft(value);
  if (result.kind !== "draft") throw new Error(result.explanation);
  return result;
}

function weekday(date: string | null): number {
  return weekdayForDateKey(dateKeyFromText(date ?? "")) || 7;
}

function totals(draft: CreationDraft): number[] {
  return draft.weeks.map((week) =>
    week.workouts.reduce((minutes, workout) => minutes + workout.minutes, 0),
  );
}

function longRides(draft: CreationDraft) {
  return draft.weeks.map((week) => week.workouts.find((workout) => workout.kind === "long"));
}

describe("a Chat Plan Draft built from 6 h a week, a 3 h longest ride and Tue, Wed, Sat, Sun", () => {
  it("keeps every week within 6 hours, race included", () => {
    const draft = build(raceInput());
    expect(draft.weeks).toHaveLength(7);
    for (const total of totals(draft)) expect(total).toBeLessThanOrEqual(360);
  });

  it("uses every chosen day in a full week and no other day", () => {
    const draft = build(raceInput());
    for (const week of draft.weeks.slice(0, -1))
      expect(week.workouts.map((workout) => weekday(workout.date))).toEqual([2, 3, 6, 7]);
    for (const workout of draft.weeks.flatMap((week) => week.workouts))
      if (workout.kind !== "event") expect([2, 3, 6, 7]).toContain(weekday(workout.date));
  });

  it("never plans a ride longer than 3 hours, and builds the long ride up to 3 hours on the weekend", () => {
    const draft = build(raceInput());
    for (const workout of draft.weeks.flatMap((week) => week.workouts))
      expect(workout.minutes).toBeLessThanOrEqual(180);
    const long = longRides(draft);
    expect(Math.max(...long.map((workout) => workout?.minutes ?? 0))).toBe(180);
    expect(long[0]?.minutes).toBeLessThan(180);
    for (const workout of long.filter((ride) => ride !== undefined))
      expect([6, 7]).toContain(weekday(workout.date));
  });

  it("builds, recovers, peaks and tapers into the race", () => {
    const [w1, w2, w3, recovery, build5, peak, race] = totals(build(raceInput()));
    expect(recovery).toBeLessThan(w3 ?? 0);
    expect(build5).toBeGreaterThan(recovery ?? 0);
    expect(peak).toBeGreaterThanOrEqual(build5 ?? 0);
    expect(peak).toBeGreaterThan(w1 ?? 0);
    expect(peak).toBe(Math.max(w1 ?? 0, w2 ?? 0, w3 ?? 0, recovery ?? 0, build5 ?? 0, peak ?? 0));
    expect(race).toBeLessThan(peak ?? 0);
    const raceWeek = build(raceInput()).weeks.at(-1);
    expect(raceWeek?.workouts.some((workout) => workout.kind === "long")).toBe(false);
    expect(
      raceWeek?.workouts.every((workout) => workout.kind === "event" || workout.minutes <= 45),
    ).toBe(true);
  });

  it("schedules nothing after race day", () => {
    const draft = build(raceInput());
    const workouts = draft.weeks.flatMap((week) => week.workouts);
    expect(workouts.filter((workout) => (workout.date ?? "") > RACE)).toEqual([]);
    expect(workouts.filter((workout) => workout.date === RACE)).toEqual([
      expect.objectContaining({ kind: "event", name: "Synthetic Gran Fondo", pinned: true }),
    ]);
  });

  it("keeps the race week's flexible pool to the days before the race", () => {
    const value = raceInput();
    value.answers.availability = { mode: "flexible", weeklyHoursLimit: 6, longestWorkoutHours: 3 };
    value.answers.goal = { kind: "event", name: "Synthetic Gran Fondo", date: "1998-10-07" };
    const draft = build(value);
    const raceWeek = draft.weeks.at(-1);
    expect(raceWeek?.start).toBe("1998-10-06");
    expect(raceWeek?.workouts.filter((workout) => workout.kind !== "event")).toHaveLength(1);
    for (const week of draft.weeks.slice(0, -1)) expect(week.workouts).toHaveLength(3);
    for (const total of totals(draft)) expect(total).toBeLessThanOrEqual(360);
  });

  it("is the same Draft, with the same fingerprints, for the same answers", () => {
    const first = build(raceInput());
    const second = build(raceInput());
    expect(second).toEqual(first);
    expect(second.inputFingerprint).toBe(first.inputFingerprint);
    expect(second.outputFingerprint).toBe(first.outputFingerprint);
  });
});

function calendarWeekCounts(draft: CreationDraft): number[] {
  const counts = new Map<number, number>();
  for (const workout of draft.weeks.flatMap((week) => week.workouts)) {
    if (workout.date === null) continue;
    const key = dateKeyFromText(workout.date);
    const monday = addCivilDays(key, 1 - weekday(workout.date));
    counts.set(monday, (counts.get(monday) ?? 0) + 1);
  }
  return [...counts.values()];
}

function expectSoundDraft(value: CreationDraftInput): CreationDraft {
  const draft = build(value);
  expect(supportingEventWorkoutLimitExplanation(draft)).toBeNull();
  for (const week of draft.weeks) expect(week.workouts.length).toBeLessThanOrEqual(5);
  for (const count of calendarWeekCounts(draft)) expect(count).toBeLessThanOrEqual(5);

  const hardDates = new Set(
    draft.weeks
      .flatMap((week) => week.workouts)
      .filter((workout) => isHardKind(workout.kind) && workout.date !== null)
      .map((workout) => workout.date),
  );
  for (const date of hardDates)
    expect(
      hardDates.has(civilText(addCivilDays(dateKeyFromText(date ?? ""), 1))),
      `hard ride on ${date} and the day after`,
    ).toBe(false);

  const { answers } = value;
  const periods = creationPeriodization(
    answers,
    draft.weeks.length,
    answers.goal.kind === "event" && draft.computedWeeks <= 24,
  );
  const minutes = totals(draft);
  for (const [index, period] of periods.entries())
    if (index > 0 && period.focus === "recovery")
      expect(minutes[index], `week ${index + 1} is easier than week ${index}`).toBeLessThan(
        minutes[index - 1] ?? 0,
      );

  const todayKey = dateKeyFromText(value.today);
  const raceDate = answers.goal.kind === "event" ? answers.goal.date : null;
  for (let key = dateKeyFromText(draft.start); key <= dateKeyFromText(draft.end);) {
    const date = civilText(key);
    const rule = rulesFor(answers, key);
    key = addCivilDays(key, 1);
    if (dateKeyFromText(date) <= todayKey || date === raceDate) continue;
    const { availability } = answers;
    const usable =
      availability.mode === "flexible" || availability.usableWeekdays.includes(weekday(date));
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
      rules: {
        availability: answers.availability,
        restriction: answers.restriction,
        commitments: answers.commitments,
      },
    });
    expect(result.status, `an event on ${date}`).toBe("changed");
  }
  return draft;
}

function answersFor(
  today: string,
  availability: CreationDraftInput["answers"]["availability"],
  goal: CreationDraftInput["answers"]["goal"],
  commitments: CreationDraftInput["answers"]["commitments"] = { kind: "none" },
): CreationDraftInput {
  const value = raceInput();
  value.today = today;
  value.answers.goal = goal;
  value.answers.availability = availability;
  value.answers.commitments = commitments;
  return value;
}

const everyDay = [1, 2, 3, 4, 5, 6, 7];
const fourWeeks = { kind: "fitness", weeks: 4 } as const;
const eightWeeks = { kind: "fitness", weeks: 8 } as const;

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
        const draft = expectSoundDraft(answersFor(today, availability, goal));
        expect(draft.weeks[1]?.workouts).toHaveLength(5);
      }
    },
  );
});

describe("a Chat Plan Draft across the edges of its weeks", () => {
  it("keeps room for an event in the calendar week where days off squeeze two Plan weeks together", () => {
    const draft = expectSoundDraft(
      answersFor(
        "1998-07-09",
        { mode: "fixed", weeklyHoursLimit: 6, longestWorkoutHours: 3, usableWeekdays: everyDay },
        fourWeeks,
        {
          kind: "interpreted",
          text: "Away on 10 and 11 July",
          status: "confirmed",
          rules: [{ kind: "time-off", start: "1998-07-10", end: "1998-07-11" }],
        },
      ),
    );
    expect(Math.max(...calendarWeekCounts(draft))).toBe(5);
  });

  it("keeps room for an event in the race's calendar week, riding Mon to Sat", () => {
    expectSoundDraft(
      answersFor(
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
      answersFor(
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
    const value = answersFor(
      "1998-07-07",
      { mode: "fixed", weeklyHoursLimit: 6, longestWorkoutHours: 2, usableWeekdays: [1, 2, 3] },
      fourWeeks,
    );
    value.answers.restriction = { kind: "max-duration", hours: 0.75, endDate: "1998-07-13" };
    value.answers.ftp = { kind: "test-first" };
    const workouts = expectSoundDraft(value).weeks.flatMap((week) => week.workouts);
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
          answersFor(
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
