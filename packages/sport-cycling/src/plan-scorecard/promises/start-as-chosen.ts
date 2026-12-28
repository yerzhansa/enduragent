import type { AthleteCard } from "../athlete.js";
import { dateAfter, datesOf, DAYS_IN_A_WEEK, daysFrom, weekdayOf } from "../civil-date.js";
import { blockedBy } from "../day-limits.js";
import { appPromise, judged, notApplicable, notMeasurable, WHOLE_PLAN } from "../outcome.js";
import type { EvidenceSource, PlanCheck, Violation } from "../result.js";

const WEEKS_IN_A_YEAR = 53;

interface WantedStart {
  readonly date: string;
  readonly source: EvidenceSource;
}

function wantedStart(today: string, athlete: AthleteCard): WantedStart | null {
  const { chosenStart, weekStartsOn, goal } = athlete;
  const orToday = (date: string) => (goal.kind === "event" && date > goal.date ? today : date);
  if (chosenStart !== undefined) {
    const daysLate = Math.max(0, daysFrom(chosenStart, today));
    const moved = dateAfter(chosenStart, Math.ceil(daysLate / DAYS_IN_A_WEEK) * DAYS_IN_A_WEEK);
    return {
      date: daysLate === 0 ? chosenStart : orToday(moved),
      source: { kind: "athlete-answer", answer: `start on ${chosenStart}` },
    };
  }
  if (weekStartsOn === undefined) return null;
  const daysToGo = (weekStartsOn - weekdayOf(today) + DAYS_IN_A_WEEK) % DAYS_IN_A_WEEK;
  return {
    date: orToday(dateAfter(today, daysToGo)),
    source: appPromise("creation-draft-rules.test.ts"),
  };
}

function hasADayToRide(start: string, athlete: AthleteCard): boolean {
  const { rideDays } = athlete;
  return datesOf({ start, end: dateAfter(start, DAYS_IN_A_WEEK - 1) }).some(
    (date) =>
      blockedBy(athlete, date) === null &&
      (rideDays.kind === "flexible" || rideDays.weekdays.includes(weekdayOf(date))),
  );
}

function promisedStart(first: string, athlete: AthleteCard): string | null {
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
    "The plan never starts before today, and it starts on the day the athlete chose, or else on the next first day of their week, moved only by whole weeks past today or past weeks with no day to ride.",
  run: (plan, athlete) => {
    const start = plan.weeks.at(0)?.start;
    const { today } = athlete;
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
    const wanted = wantedStart(today, athlete);
    const promised = wanted === null ? null : promisedStart(wanted.date, athlete);
    if (wanted !== null && promised !== null && promised !== start)
      violations.push({
        place: WHOLE_PLAN,
        problem: `the plan starts on ${start}, counted in days after ${promised}`,
        measured: daysFrom(promised, start),
        expected: { atLeast: 0, atMost: 0 },
        unit: "days",
        source: wanted.source,
      });
    return judged(violations, 1, wanted === null ? "the first day of the athlete's week" : null);
  },
};
