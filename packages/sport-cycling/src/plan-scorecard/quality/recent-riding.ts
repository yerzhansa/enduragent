import type { AthleteCard } from "../athlete.js";

export const RECENT_LOAD = "the athlete's weekly load in recent weeks";

export const isBackFromTimeOff = ({ weeksOff, recentWeeklyMinutes }: AthleteCard): boolean =>
  (weeksOff ?? 0) > 0 || recentWeeklyMinutes === 0;

export const isBackToRiding = (athlete: AthleteCard): boolean =>
  isBackFromTimeOff(athlete) || athlete.recentRiding === "starting-again";
