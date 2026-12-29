import { eventDateIn } from "../day-limits.js";
import type { AthletePlan } from "../distance/structure-apart.js";
import { hardRidePlacesIn, hardRidesThatFit } from "../room/hard-ride-places.js";
import {
  minutesIn,
  roomForAPlannedRide,
  roomInAWeek,
  roomPerPlannedRide,
  roomPerRide,
  weekRoom,
  type WeekRoom,
} from "../room/week-room.js";
import type { Thresholds } from "../thresholds/index.js";

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export function weeksWithRoom({ card, plan }: AthletePlan, thresholds: Thresholds): WeekRoom[] {
  const eventDate = eventDateIn(plan, card);
  return plan.weeks.map((week) => weekRoom(week, card, thresholds, eventDate));
}

export const mostRiding = (athlete: AthletePlan, thresholds: Thresholds): number =>
  sum(
    weeksWithRoom(athlete, thresholds).map((room) => roomInAWeek(roomPerRide(room), athlete.card)),
  );

export const mostGroupRiding = (athlete: AthletePlan, thresholds: Thresholds): number =>
  sum(
    weeksWithRoom(athlete, thresholds).map(({ groupRides }) =>
      Math.min(athlete.card.weeklyMinutesLimit, minutesIn(groupRides)),
    ),
  );

export const mostRidingBesideGroupRides = (athlete: AthletePlan, thresholds: Thresholds): number =>
  sum(
    weeksWithRoom(athlete, thresholds).map((room) =>
      Math.min(room.mostPlannedMinutes, sum(roomPerPlannedRide(room))),
    ),
  );

export function longestPossibleRide(athlete: AthletePlan, thresholds: Thresholds): number {
  const { weeklyMinutesLimit } = athlete.card;
  const upTo = (thresholds.relations.longRideUpTo.value * weeklyMinutesLimit) / 100;
  const longest = weeksWithRoom(athlete, thresholds).flatMap((room) => [
    ...room.groupRides.map(({ minutes }) => Math.min(minutes, weeklyMinutesLimit)),
    Math.min(roomForAPlannedRide(room), upTo),
  ]);
  return Math.max(0, ...longest);
}

const placesForHardRides = ({ card, plan }: AthletePlan, thresholds: Thresholds) =>
  plan.weeks.map((week) => hardRidePlacesIn(week, plan, card, thresholds));

export const mostHardSessionsBesideGroupRides = (
  athlete: AthletePlan,
  thresholds: Thresholds,
): number => hardRidesThatFit(placesForHardRides(athlete, thresholds), thresholds);

export function mostHardSessions(athlete: AthletePlan, thresholds: Thresholds): number {
  const places = placesForHardRides(athlete, thresholds);
  return (
    sum(places.map(({ hardGroupRides }) => hardGroupRides)) + hardRidesThatFit(places, thresholds)
  );
}
