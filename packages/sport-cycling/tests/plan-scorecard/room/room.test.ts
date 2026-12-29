import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import type { Effort, Weekday } from "../../../src/plan-scorecard/plan.js";
import {
  hardRidePlacesIn,
  hardRidesThatFit,
} from "../../../src/plan-scorecard/room/hard-ride-places.js";
import {
  EVENT_DAY_IS_A_DAY_LIKE_ANY_OTHER,
  roomForAPlannedRide,
  roomInAWeek,
  roomPerRide,
  weekRoom,
} from "../../../src/plan-scorecard/room/week-room.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { SATURDAY, SUNDAY, THURSDAY, TUESDAY, WEDNESDAY } from "../plans/written-plan.js";
import { daysOff, easy, groupRideRule, RIDER, riders, upToOn } from "../quality/run-check.js";

const MONDAY = 1;
const FRIDAY = 5;
const WEEK = { start: "1999-01-04", end: "1999-01-10" };
const FLEXIBLE = { kind: "flexible" } as const;
const onDays = (...weekdays: readonly Weekday[]) => ({ kind: "chosen", weekdays }) as const;
const blocked = (weekday: Weekday): AthleteRule => ({ kind: "weekday-blocked", weekday });
const noHardOn = (weekday: Weekday): AthleteRule => ({ kind: "weekday-without-hard", weekday });

const rider = (answers: Partial<AthleteCard> = {}): AthleteCard => ({
  ...RIDER,
  longestRideMinutes: 180,
  weeklyMinutesLimit: 600,
  rideDays: onDays(TUESDAY, SATURDAY),
  ...answers,
});

const roomFor = (
  answers: Partial<AthleteCard>,
  eventDate: string | null = EVENT_DAY_IS_A_DAY_LIKE_ANY_OTHER,
) => weekRoom(WEEK, rider(answers), PROVISIONAL_THRESHOLDS, eventDate);

const heldBy = (...given: Parameters<typeof roomFor>) =>
  roomFor(...given).days.map(({ date, holds, minutes }) => `${date.slice(-2)} ${holds} ${minutes}`);

describe("the room of a day", () => {
  it("is the longest ride on each ride day that is not blocked", () => {
    expect(heldBy({})).toEqual(["05 training 180", "09 training 180"]);
    expect(heldBy({ rules: [blocked(TUESDAY)] })).toEqual(["09 training 180"]);
    expect(heldBy({ rules: [daysOff("1999-01-09")] })).toEqual(["05 training 180"]);
    expect(heldBy({ rideDays: FLEXIBLE })).toHaveLength(7);
  });

  it("is never more than the smallest limit of the day", () => {
    const rules = [upToOn(TUESDAY, 60), upToOn(TUESDAY, 45), upToOn(SATURDAY, 240)];
    expect(heldBy({ rules })).toEqual(["05 training 45", "09 training 180"]);
    expect(heldBy({ rules: [upToOn(TUESDAY, 0)] })).toEqual(["09 training 180"]);
  });

  it("belongs to the group ride, also on a day without other rides", () => {
    const rules = [groupRideRule(TUESDAY, 90), groupRideRule(THURSDAY, 240)];
    const all = ["05 group-ride 90", "07 group-ride 180", "09 training 180"];
    expect(heldBy({ rules })).toEqual(all);
    expect(heldBy({ rules: [...rules, groupRideRule(TUESDAY, 30)] })).toEqual(all);
    expect(heldBy({ rules: [...rules, upToOn(TUESDAY, 60)] })[0]).toBe("05 group-ride 60");
    expect(heldBy({ rules: [...rules, blocked(TUESDAY)] })).toEqual(all.slice(1));
  });
});

describe("the event", () => {
  const rules = [groupRideRule(THURSDAY, 60)];

  it("takes its day whole and ends the riding of the plan", () => {
    expect(heldBy({ rules }, "1999-01-07")).toEqual(["05 training 180", "07 event 180"]);
    expect(heldBy({}, "1999-01-06")).toEqual(["05 training 180", "06 event 180"]);
    expect(heldBy({ rules: [blocked(WEDNESDAY)] }, "1999-01-06")).toEqual(["05 training 180"]);
  });

  it("changes nothing where its day is a day like any other", () => {
    const all = ["05 training 180", "07 group-ride 60", "09 training 180"];
    expect(heldBy({ rules }, EVENT_DAY_IS_A_DAY_LIKE_ANY_OTHER)).toEqual(all);
  });

  it("takes one ride of the week, but none of its hours", () => {
    const { mostPlannedRides, mostPlannedMinutes } = roomFor({ rules }, "1999-01-10");
    expect([mostPlannedRides, mostPlannedMinutes]).toEqual([3, 540]);
  });
});

describe("the room of a week", () => {
  it("is five rides and the weekly hours, and the group rides take from both", () => {
    const plannedIn = (rules: readonly AthleteRule[]) => {
      const { mostPlannedRides, mostPlannedMinutes } = roomFor({ rules });
      return [mostPlannedRides, mostPlannedMinutes];
    };
    const clubs = ([1, 2, 3, 4, 5, 6] as const).map((weekday) => groupRideRule(weekday, 120));
    expect(plannedIn([])).toEqual([5, 600]);
    expect(plannedIn(clubs.slice(0, 2))).toEqual([3, 360]);
    expect(plannedIn(clubs)).toEqual([0, 0]);
  });

  it("counts the longest days first, and never more hours than the athlete has", () => {
    const week = {
      rideDays: FLEXIBLE,
      rules: [groupRideRule(MONDAY, 30), ...([2, 3, 4] as const).map((day) => upToOn(day, 50))],
    };
    const perRide = roomPerRide(roomFor(week));
    expect(perRide).toEqual([180, 180, 180, 50, 30]);
    expect(roomInAWeek(perRide, rider(week))).toBe(600);
    expect(roomInAWeek(perRide, rider({ weeklyMinutesLimit: 700 }))).toBe(620);
  });

  it("holds one planned ride as long as its longest free day and the hours that are left", () => {
    const longest = (answers: Partial<AthleteCard>) => roomForAPlannedRide(roomFor(answers));
    const rules = [groupRideRule(SUNDAY, 180)];
    expect(longest({ rules: [upToOn(SATURDAY, 90)] })).toBe(180);
    expect(longest({ rules, weeklyMinutesLimit: 300 })).toBe(120);
    expect(longest({ rules, weeklyMinutesLimit: 120 })).toBe(0);
    expect(longest({ rideDays: onDays(SUNDAY), rules })).toBe(0);
  });
});

describe("the places for hard rides", () => {
  const placesFor = (answers: Partial<AthleteCard>, weeks = 1, week = 0) => {
    const { plan, athlete } = riders(
      Array.from({ length: weeks }, () => [easy(60)]),
      rider(answers),
    );
    const { dates, most, hardGroupRides } = hardRidePlacesIn(
      plan.weeks[week],
      plan,
      athlete,
      PROVISIONAL_THRESHOLDS,
    );
    return { dates: dates.map((date) => date.slice(-2)), most, hardGroupRides };
  };
  const clubOn = (weekday: Weekday, effort: Effort = "hard") => groupRideRule(weekday, 60, effort);
  const daily = { rideDays: FLEXIBLE };
  const eventOn = (date: string) => ({ goal: { kind: "event", date } }) as const;

  it("are free days that may be hard and are long enough for a hard ride", () => {
    expect(placesFor({}).dates).toEqual(["05", "09"]);
    expect(placesFor({ rules: [noHardOn(TUESDAY)] }).dates).toEqual(["09"]);
    expect(placesFor({ rules: [upToOn(TUESDAY, 7)] }).dates).toEqual(["09"]);
    expect(placesFor({ rules: [upToOn(TUESDAY, 8)] }).dates).toEqual(["05", "09"]);
    expect(placesFor({ rules: [clubOn(TUESDAY, "easy")] }).dates).toEqual(["09"]);
  });

  it("are two days away from each hard group ride, also from one in the next week", () => {
    const beside = placesFor({ ...daily, rules: [clubOn(WEDNESDAY)] });
    expect(beside).toEqual({ dates: ["04", "08", "09", "10"], most: 4, hardGroupRides: 1 });
    expect(placesFor({ ...daily, rules: [clubOn(WEDNESDAY), noHardOn(WEDNESDAY)] })).toMatchObject({
      dates: ["04", "05", "07", "08", "09", "10"],
      hardGroupRides: 0,
    });
    const sundays = { rideDays: onDays(SUNDAY), rules: [clubOn(MONDAY)] };
    expect([0, 1].map((week) => placesFor(sundays, 2, week).dates)).toEqual([[], ["17"]]);
    const mondays = { rideDays: onDays(MONDAY), rules: [clubOn(SUNDAY)] };
    expect([0, 1].map((week) => placesFor(mondays, 2, week).dates)).toEqual([["04"], []]);
  });

  it("end on the day before the event, which takes one ride of its week", () => {
    const rules = [1, 2, 3].map((day) => clubOn(day as Weekday, "easy"));
    const beforeTheEvent = placesFor({ ...daily, ...eventOn("1999-01-09"), rules });
    expect(beforeTheEvent).toMatchObject({ dates: ["07", "08"], most: 1 });
    const isBlocked = [...rules, blocked(SATURDAY)];
    expect(placesFor({ ...daily, ...eventOn("1999-01-09"), rules: isBlocked })).toMatchObject({
      dates: ["07", "08"],
      most: 2,
    });
  });

  it("are no more than the athlete, five rides and the hours allow", () => {
    const mostWith = (answers: Partial<AthleteCard>) => placesFor({ ...daily, ...answers }).most;
    expect(mostWith({ maxHardSessionsPerWeek: 2 })).toBe(2);
    expect(mostWith({ maxHardSessionsPerWeek: 2, rules: [clubOn(TUESDAY)] })).toBe(1);
    expect(mostWith({ maxHardSessionsPerWeek: 1, rules: [clubOn(2), clubOn(FRIDAY)] })).toBe(0);
    expect(mostWith({ weeklyMinutesLimit: 76, rules: [clubOn(TUESDAY)] })).toBe(2);
    expect(mostWith({ weeklyMinutesLimit: 75, rules: [clubOn(TUESDAY)] })).toBe(1);
  });

  it("fit when they are two days apart, also from one week to the next", () => {
    const fit = (weeks: readonly (readonly [readonly string[], number])[], most?: number) =>
      hardRidesThatFit(
        weeks.map(([dates, mostInTheWeek]) => ({
          dates: dates.map((day) => `1999-01-${day}`),
          most: mostInTheWeek,
        })),
        PROVISIONAL_THRESHOLDS,
        most,
      );
    expect(fit([[["04", "05", "06", "07", "08"], 9]])).toBe(3);
    expect(fit([[["04", "05", "06", "07", "08"], 2]])).toBe(2);
    expect(fit([[["04", "05", "06", "07", "08"], 9]], 1)).toBe(1);
    expect(
      fit([
        [["10"], 1],
        [["11"], 1],
      ]),
    ).toBe(1);
    expect(
      fit([
        [["10"], 1],
        [["11", "12"], 1],
      ]),
    ).toBe(2);
  });
});
