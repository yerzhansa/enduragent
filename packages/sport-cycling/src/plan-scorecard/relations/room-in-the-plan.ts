import type { AthleteCard } from "../athlete.js";
import { datesOf, dayNumber, weekdayOf } from "../civil-date.js";
import {
  blockedBy,
  eventDateIn,
  groupRidesOn,
  hardBlockedBy,
  minutesLimitOn,
} from "../day-limits.js";
import type { AthletePlan } from "../distance/structure-apart.js";
import { fitnessTestFirst } from "../promises/fitness-test-first.js";
import { startAsChosen } from "../promises/start-as-chosen.js";
import type { Thresholds } from "../thresholds/index.js";
import type { WhyNot } from "./pair-rule.js";

type WorthOfADay = (card: AthleteCard, date: string) => number;

const NEVER = Number.NEGATIVE_INFINITY;

function minutesAllowedOn(card: AthleteCard, date: string): number {
  if (blockedBy(card, date) !== null) return 0;
  return Math.min(
    card.longestRideMinutes,
    minutesLimitOn(card, date)?.minutes ?? Number.POSITIVE_INFINITY,
  );
}

function datesToRide({ card, plan }: AthletePlan): string[][] {
  const event = eventDateIn(plan, card);
  return plan.weeks.map((week) => datesOf(week).filter((date) => event === null || date < event));
}

const groupRideMinutes: WorthOfADay = (card, date) =>
  Math.min(
    minutesAllowedOn(card, date),
    Math.max(0, ...groupRidesOn(card, weekdayOf(date)).map(({ minutes }) => minutes)),
  );

const holdsAGroupRide: WorthOfADay = (card, date) => Number(groupRideMinutes(card, date) > 0);

const holdsAHardGroupRide: WorthOfADay = (card, date) =>
  Number(
    holdsAGroupRide(card, date) > 0 &&
      hardBlockedBy(card, date) === null &&
      groupRidesOn(card, weekdayOf(date)).some(({ effort }) => effort === "hard"),
  );

function noDayGains(worth: WorthOfADay, reason: string): WhyNot {
  return ({ before, after }) => {
    const gains = (date: string) => worth(after.card, date) > worth(before.card, date);
    return datesToRide(after).flat().some(gains) ? null : reason;
  };
}

export const noDayCloses: WhyNot = ({ before, after }) => {
  const event = eventDateIn(before.plan, before.card);
  const closes = (date: string) =>
    (event === null || date <= event) &&
    blockedBy(before.card, date) === null &&
    blockedBy(after.card, date) !== null;
  return before.plan.weeks.flatMap((week) => datesOf(week)).some(closes)
    ? null
    : "The new dates close no day of the plan.";
};

export const noDayForAGroupRide = noDayGains(
  holdsAGroupRide,
  "No date of the plan can take the group ride on its new weekday.",
);

export const noDayForALongerGroupRide = noDayGains(
  groupRideMinutes,
  "No date of the plan allows a longer group ride on that weekday.",
);

export const noDayForAHardGroupRide = noDayGains(
  holdsAHardGroupRide,
  "No date of the plan can take one more hard group ride on that weekday.",
);

function mostHardDaysIn(
  dates: readonly string[],
  card: AthleteCard,
  { intensity, promises }: Thresholds,
): number {
  const { rideDays } = card;
  let last = NEVER;
  let days = 0;
  for (const date of dates) {
    const weekday = weekdayOf(date);
    const mayRide =
      rideDays.kind === "flexible" ||
      rideDays.weekdays.includes(weekday) ||
      groupRidesOn(card, weekday).length > 0;
    if (
      mayRide &&
      hardBlockedBy(card, date) === null &&
      minutesAllowedOn(card, date) >= intensity.hardSessionMinutes.value &&
      dayNumber(date) - last >= promises.daysBetweenHardSessions.value
    ) {
      last = dayNumber(date);
      days += 1;
    }
  }
  return days;
}

const mostHardDaysAWeek = (after: AthletePlan, thresholds: Thresholds) =>
  Math.max(0, ...datesToRide(after).map((dates) => mostHardDaysIn(dates, after.card, thresholds)));

export const noDayMayBeHard: WhyNot = ({ after }, thresholds) =>
  mostHardDaysAWeek(after, thresholds) === 0 ? "No day of the plan may hold a hard ride." : null;

export const noWeekHoldsMoreHardDays: WhyNot = ({ before, after }, thresholds) => {
  const allowed = before.card.maxHardSessionsPerWeek ?? Number.POSITIVE_INFINITY;
  return mostHardDaysAWeek(after, thresholds) <= allowed
    ? "No week of the plan has days for more hard sessions than the old limit."
    : null;
};

export const eventDayIsClosed: WhyNot = ({ after }) => {
  const { goal } = after.card;
  return goal.kind === "event" && minutesAllowedOn(after.card, goal.date) === 0
    ? "The athlete blocked the day of the event."
    : null;
};

export const noDayForATest: WhyNot = ({ after }, thresholds) => {
  const promised = fitnessTestFirst.run(after.plan, after.card, thresholds);
  return promised.result === "not-applicable" ? promised.reason : null;
};

export const startIsPromised: WhyNot = ({ before, after }, thresholds) =>
  startAsChosen.run(after.plan, after.card, thresholds).result === "pass" &&
  before.plan.weeks.at(0)?.start === after.plan.weeks.at(0)?.start
    ? "Both answers lead to the same first week with a day to ride."
    : null;

export const startsOnAnotherDay: WhyNot = ({ before, after }) =>
  before.plan.weeks.at(0)?.start === after.plan.weeks.at(0)?.start
    ? null
    : "The two plans start on different days, so other weeks fall under the athlete's limits.";
