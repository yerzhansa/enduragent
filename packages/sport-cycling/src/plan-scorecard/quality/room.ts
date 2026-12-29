import type { AthleteCard } from "../athlete.js";
import { weekdayOf } from "../civil-date.js";
import {
  EVENT_DAY_IS_A_DAY_LIKE_ANY_OTHER,
  roomForAPlannedRide,
  roomPerRide,
  weekRoom,
  type Days,
} from "../room/week-room.js";
import type { Thresholds } from "../thresholds/index.js";

export interface RoomOfDays {
  readonly roomPerDay: readonly number[];
  readonly roomOnWeekday: ReadonlyMap<number, number>;
}

export const roomForALongRide = (days: Days, athlete: AthleteCard, thresholds: Thresholds) =>
  roomForAPlannedRide(weekRoom(days, athlete, thresholds, EVENT_DAY_IS_A_DAY_LIKE_ANY_OTHER));

export function roomOfDays(days: Days, athlete: AthleteCard, thresholds: Thresholds): RoomOfDays {
  const room = weekRoom(days, athlete, thresholds, EVENT_DAY_IS_A_DAY_LIKE_ANY_OTHER);
  return {
    roomPerDay: roomPerRide(room),
    roomOnWeekday: new Map(room.days.map(({ date, minutes }) => [weekdayOf(date), minutes])),
  };
}
