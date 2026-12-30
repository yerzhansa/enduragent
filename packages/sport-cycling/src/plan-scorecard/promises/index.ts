import type { PlanCheck } from "../result.js";
import { blockedDays } from "./blocked-days.js";
import { datesInsideWeek } from "./dates-inside-week.js";
import { dayMinutes } from "./day-minutes.js";
import { daysWithoutHard } from "./days-without-hard.js";
import { easierWeeksLighter } from "./easier-weeks-lighter.js";
import { eventOnItsDay } from "./event-on-its-day.js";
import { fitnessTestFirst } from "./fitness-test-first.js";
import { flexibleRidesFit } from "./flexible-rides-fit.js";
import { groupRidesKept } from "./group-rides-kept.js";
import { hardDaySpacing } from "./hard-day-spacing.js";
import { hardSessionsPerWeek } from "./hard-sessions-per-week.js";
import { holdsARide } from "./holds-a-ride.js";
import { lengthAsAsked } from "./length-as-asked.js";
import { longestRide } from "./longest-ride.js";
import { minutesMatchSteps } from "./minutes-match-steps.js";
import { nothingAfterEvent } from "./nothing-after-event.js";
import { oneRideADay } from "./one-ride-a-day.js";
import { ridesPerCalendarWeek } from "./rides-per-calendar-week.js";
import { ridesPerWeek } from "./rides-per-week.js";
import { startAsChosen } from "./start-as-chosen.js";
import { usableDays } from "./usable-days.js";
import { weeklyHours } from "./weekly-hours.js";
import { weeksInOrder } from "./weeks-in-order.js";

export const PROMISE_CHECKS: readonly PlanCheck[] = [
  weeksInOrder,
  datesInsideWeek,
  minutesMatchSteps,
  holdsARide,
  lengthAsAsked,
  startAsChosen,
  fitnessTestFirst,
  weeklyHours,
  longestRide,
  dayMinutes,
  blockedDays,
  usableDays,
  flexibleRidesFit,
  daysWithoutHard,
  hardDaySpacing,
  hardSessionsPerWeek,
  oneRideADay,
  ridesPerWeek,
  ridesPerCalendarWeek,
  easierWeeksLighter,
  groupRidesKept,
  eventOnItsDay,
  nothingAfterEvent,
];
