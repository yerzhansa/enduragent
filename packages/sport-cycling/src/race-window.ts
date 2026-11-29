import { addCivilDays, dateKeyFromText } from "@enduragent/kernel/planning";

export const PLAN_CHANGE_RACE_WINDOW_DAYS = 7;

export function raceWindowStartKey(eventDate: string): number {
  return addCivilDays(dateKeyFromText(eventDate), 1 - PLAN_CHANGE_RACE_WINDOW_DAYS);
}
