import type { AthleteCard } from "../athlete.js";
import { datesOf } from "../civil-date.js";
import { blockedBy, eventDateIn } from "../day-limits.js";
import type { AthletePlan } from "../distance/structure-apart.js";
import { fitnessTestFirst } from "../promises/fitness-test-first.js";
import { startAsChosen } from "../promises/start-as-chosen.js";
import type { MeasureUnit } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import {
  groupRideMinutes,
  isHardGroupRide,
  longestPossibleRide,
  minutesAllowedOn,
  mostHardSessions,
  mostRiding,
  weeksWithRoom,
} from "./athlete-room.js";
import { leastStep } from "./features.js";
import type { WhyNot } from "./pair-rule.js";

type WorthOfADay = (card: AthleteCard, date: string) => number;

function datesToRide({ card, plan }: AthletePlan): string[] {
  const event = eventDateIn(plan, card);
  return plan.weeks.flatMap(datesOf).filter((date) => event === null || date < event);
}

function noDayGains(worth: WorthOfADay, reason: string): WhyNot {
  return ({ before, after }) => {
    const gains = (date: string) => worth(after.card, date) > worth(before.card, date);
    return datesToRide(after).some(gains) ? null : reason;
  };
}

export const noDayForAGroupRide = noDayGains(
  (card, date) => Number(groupRideMinutes(card, date) > 0),
  "No date of the plan can take the group ride on its new weekday.",
);

export const noDayForALongerGroupRide = noDayGains(
  groupRideMinutes,
  "No date of the plan allows a longer group ride on that weekday.",
);

export const noDayForAHardGroupRide = noDayGains(
  (card, date) => Number(isHardGroupRide(card, date)),
  "No date of the plan can take one more hard group ride on that weekday.",
);

function roomHardlyGrows(
  roomFor: (athlete: AthletePlan, thresholds: Thresholds) => number,
  unit: MeasureUnit,
  reason: string,
): WhyNot {
  return ({ before, after }, thresholds) => {
    const [was, is] = [before, after].map(({ card }) =>
      roomFor({ card, plan: after.plan }, thresholds),
    );
    return is < was + leastStep(unit, was, thresholds) ? reason : null;
  };
}

export const noRoomForMoreRiding = roomHardlyGrows(
  mostRiding,
  "minutes",
  "The athlete's days, limits and hours can hold almost no more riding than before.",
);

export const noRoomForALongerRide = roomHardlyGrows(
  longestPossibleRide,
  "minutes",
  "The athlete's days, limits and hours can hold almost no longer ride than before.",
);

export const noRoomForMoreHardSessions = roomHardlyGrows(
  mostHardSessions,
  "sessions",
  "The days of the plan can hold no more hard sessions than under the old limit.",
);

export const noDayMayBeHard: WhyNot = ({ after }, thresholds) =>
  mostHardSessions(after, thresholds) === 0 ? "No day of the plan may hold a hard ride." : null;

const noDayCloses: WhyNot = ({ before, after }) =>
  weeksWithRoom(before)
    .flat()
    .some(({ date }) => blockedBy(after.card, date) !== null)
    ? null
    : "The new dates close no day to ride of the plan.";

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

const startOf = ({ plan }: AthletePlan) => plan.weeks.at(0)?.start ?? "";

export const startIsPromised: WhyNot = ({ before, after }, thresholds) =>
  startOf(after) <= startOf(before) &&
  startAsChosen.run(after.plan, after.card, thresholds).result === "pass"
    ? "The start that the app promises for the new answer is not later than the old one."
    : null;

export const startsOnAnotherDay: WhyNot = ({ before, after }) =>
  startOf(before) === startOf(after)
    ? null
    : "The two plans start on different days, so other weeks fall under the athlete's limits.";

export const noDayToRideCloses: WhyNot = (plans, thresholds) =>
  startsOnAnotherDay(plans, thresholds) ?? noDayCloses(plans, thresholds);
