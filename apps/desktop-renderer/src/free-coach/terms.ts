export const FREE_COACH_NAME = "Free Coach";

export function freeCoachUsedUp(credits: number | null): boolean {
  return credits === 0;
}
