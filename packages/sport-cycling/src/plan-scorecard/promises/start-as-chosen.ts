import type { AthleteCard } from "../athlete.js";
import { dateAfter, datesOf, DAYS_IN_A_WEEK, daysFrom, weekdayOf } from "../civil-date.js";
import { blockedBy } from "../day-limits.js";
import { appPromise, judged, notApplicable, notMeasurable, WHOLE_PLAN } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";

const WEEKS_IN_A_YEAR = 53;

function firstPossibleStart(chosen: string, today: string, { goal }: AthleteCard): string {
  const daysLate = daysFrom(chosen, today);
  if (daysLate <= 0) return chosen;
  const moved = dateAfter(chosen, Math.ceil(daysLate / DAYS_IN_A_WEEK) * DAYS_IN_A_WEEK);
  return goal.kind === "event" && moved > goal.date ? today : moved;
}

function hasADayToRide(start: string, athlete: AthleteCard): boolean {
  const { rideDays } = athlete;
  return datesOf({ start, end: dateAfter(start, DAYS_IN_A_WEEK - 1) }).some(
    (date) =>
      blockedBy(athlete, date) === null &&
      (rideDays.kind === "flexible" || rideDays.weekdays.includes(weekdayOf(date))),
  );
}

function promisedStart(chosen: string, today: string, athlete: AthleteCard): string | null {
  const first = firstPossibleStart(chosen, today, athlete);
  const starts = Array.from({ length: WEEKS_IN_A_YEAR }, (_, week) =>
    dateAfter(first, week * DAYS_IN_A_WEEK),
  );
  return starts.find((start) => hasADayToRide(start, athlete)) ?? null;
}

export const startAsChosen: PlanCheck = {
  id: "start-as-chosen",
  tier: "promise",
  safety: false,
  statement:
    "The plan never starts before today, and it starts on the day the athlete chose, moved only by whole weeks past today or past weeks with no day to ride.",
  run: (plan, athlete) => {
    const start = plan.weeks.at(0)?.start;
    const { today, chosenStart } = athlete;
    if (start === undefined) return notApplicable("The plan has no weeks.");
    if (today === undefined) return notMeasurable("today's date");
    const violations: Violation[] = [];
    const early = daysFrom(today, start);
    if (early < 0)
      violations.push({
        place: WHOLE_PLAN,
        problem: `the plan starts on ${start}, counted in days after today`,
        measured: early,
        expected: { atLeast: 0 },
        unit: "days",
        source: appPromise("creation-draft-rules.test.ts"),
      });
    const promised = chosenStart === undefined ? null : promisedStart(chosenStart, today, athlete);
    if (chosenStart !== undefined && promised !== null && promised !== start)
      violations.push({
        place: WHOLE_PLAN,
        problem: `the plan starts on ${start}, counted in days after ${promised}`,
        measured: daysFrom(promised, start),
        expected: { atLeast: 0, atMost: 0 },
        unit: "days",
        source: { kind: "athlete-answer", answer: `start on ${chosenStart}` },
      });
    return judged(violations, 1);
  },
};
