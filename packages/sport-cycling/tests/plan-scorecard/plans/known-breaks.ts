export interface KnownBreak {
  readonly plan: string;
  readonly checkId: string;
  readonly weeks: readonly number[];
  readonly reason: string;
}

export const KNOWN_BREAKS: readonly KnownBreak[] = [
  {
    plan: "Plan A",
    checkId: "weekly-hours",
    weeks: [3, 6, 7, 9, 10, 12],
    reason:
      "The plan's author calls its rider an 8-hour rider but lists weeks of 8.5 and 9 hours, so it is unclear whether 8 hours is a limit or a usual week. Week 12 is over because the app counts the event's own minutes too.",
  },
];

export function knownBreaksOf(plan: string): readonly KnownBreak[] {
  return KNOWN_BREAKS.filter((known) => known.plan === plan);
}
