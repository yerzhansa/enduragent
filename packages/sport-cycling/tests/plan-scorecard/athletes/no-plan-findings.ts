import { defaultStart, type CreationBuildInput } from "../../../src/creation-build-input.js";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import { dateAfter, datesOf, weekdayOf } from "../../../src/plan-scorecard/civil-date.js";
import { blockedBy, groupRidesOn } from "../../../src/plan-scorecard/day-limits.js";
import { athleteCardOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import { athleteWith, type PromiseFinding } from "./promise-findings.js";

export interface NoPlanFinding extends Pick<PromiseFinding, "id" | "reason" | "example"> {
  readonly explains: (input: CreationBuildInput) => boolean;
}

interface OpenDays {
  readonly training: boolean;
  readonly groupRide: boolean;
  readonly event: boolean;
}

const PLANNER_SEARCH_DAYS = 370;

export const RIGHTLY_REFUSED = "RIGHT, no day is open";

function openDaysOf(input: CreationBuildInput): OpenDays {
  const { goal, week, overrides, today, firstDay } = input;
  const card = athleteCardOf(input);
  const eventDate = goal.kind === "event" ? goal.date : null;
  const start = overrides.start ?? defaultStart(today, firstDay, eventDate);
  const end = eventDate ?? dateAfter(start, PLANNER_SEARCH_DAYS);
  const open = datesOf({ start, end }).filter((date) => blockedBy(card, date) === null);
  const beforeTheEvent = open.filter((date) => date !== eventDate);
  return {
    training: beforeTheEvent.some(
      (date) => week.mode === "flexible" || week.usableWeekdays.includes(weekdayOf(date)),
    ),
    groupRide: beforeTheEvent.some((date) => groupRidesOn(card, weekdayOf(date)).length > 0),
    event: open.length > beforeTheEvent.length,
  };
}

const getsAPlan = (input: CreationBuildInput) => buildCreationDraft(input).kind === "draft";

const withoutRulesAfter = (date: string, input: CreationBuildInput): CreationBuildInput => ({
  ...input,
  limits: {
    rules: input.limits.rules.filter(
      (rule) => !("start" in rule) || rule.start === undefined || rule.start <= date,
    ),
  },
});

export const NO_PLAN_FINDINGS: readonly NoPlanFinding[] = [
  {
    id: "no-plan-because-of-a-day-off-after-the-event",
    reason:
      "The same search does not stop at the event. A day off after the event moves the start past the event, and the planner asks for a later event date. Without that day off the athlete gets a plan with the event in it.",
    explains: (input) =>
      input.goal.kind === "event" && getsAPlan(withoutRulesAfter(input.goal.date, input)),
    example: athleteWith({
      goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1999-01-09" },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [2],
        baseline: "regular",
      },
      limits: { rules: [{ kind: "time-off", start: "1999-01-12", end: "1999-01-12" }] },
      overrides: { start: "1999-01-06" },
    }),
  },
  {
    id: "no-plan-although-a-group-ride-has-a-day",
    reason:
      "The planner looks for the first day to ride only among the chosen ride days. When all of them are blocked it says that nothing fits, although it puts group rides and the event on other days too. With the same days limited to 1 minute the athlete does get a plan, group rides included.",
    explains: (input) => openDaysOf(input).groupRide,
    example: athleteWith({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [2],
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "weekday-unavailable", day: 2 },
          { kind: "fixed-ride", day: 6, minutes: 90, effort: "easy" },
        ],
      },
    }),
  },
  {
    id: "no-plan-although-the-event-has-a-day",
    reason:
      "The limits leave no day for training, and only the day of the event is open. The planner says that nothing fits. With the same days limited to 1 minute it does plan the event. Whether a plan with nothing but the event helps anyone is a choice about the product.",
    explains: (input) => openDaysOf(input).event,
    example: athleteWith({
      goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1999-01-31" },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [2],
        baseline: "regular",
      },
      limits: { rules: [{ kind: "weekday-unavailable", day: 2 }] },
    }),
  },
];

export function whyNoPlan(input: CreationBuildInput): string | null {
  const known = NO_PLAN_FINDINGS.find(({ explains }) => explains(input));
  if (known !== undefined) return known.id;
  return openDaysOf(input).training ? null : RIGHTLY_REFUSED;
}
