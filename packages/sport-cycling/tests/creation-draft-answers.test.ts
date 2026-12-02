import { addCivilDays, dateKeyFromText, weekdayForDateKey } from "@enduragent/kernel/planning";
import { describe, expect, it } from "vitest";
import {
  buildCreationDraft,
  civilText,
  type CreationDraft,
  type CreationDraftInput,
} from "../src/creation-draft-builder.js";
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
        { kind: "fitness", weeks: 8 },
        { kind: "event", name: "Synthetic Gran Fondo", date: RACE },
      ] as const) {
        const value = raceInput();
        value.today = today;
        value.answers.goal = goal;
        value.answers.availability = {
          mode: "fixed",
          weeklyHoursLimit: 10,
          longestWorkoutHours: 3,
          usableWeekdays: [1, 2, 3, 4, 5, 6, 7],
        };
        const draft = build(value);
        expect(supportingEventWorkoutLimitExplanation(draft)).toBeNull();
        for (const week of draft.weeks) expect(week.workouts.length).toBeLessThanOrEqual(5);
        expect(draft.weeks[1]?.workouts).toHaveLength(5);
        const { availability, restriction, commitments } = value.answers;
        for (const week of draft.weeks.slice(0, -1)) {
          for (let offset = 0; offset < 7; offset++) {
            const date = civilText(addCivilDays(dateKeyFromText(week.start), offset));
            if (date === today) continue;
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
              todayDateKey: dateKeyFromText(today),
              rules: { availability, restriction, commitments },
            });
            expect(result.status, `${goal.kind} Plan, event on ${date}`).toBe("changed");
          }
        }
      }
    },
  );
});
