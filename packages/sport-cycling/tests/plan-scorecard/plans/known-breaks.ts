import type { DisputedCheck } from "../../../src/plan-scorecard/result.js";

export interface KnownBreak extends DisputedCheck {
  readonly weeks: readonly (number | null)[];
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
