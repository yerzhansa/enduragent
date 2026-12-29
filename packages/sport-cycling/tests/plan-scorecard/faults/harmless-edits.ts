import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { dateAfter, DAYS_IN_A_WEEK } from "../../../src/plan-scorecard/civil-date.js";
import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { withSteps } from "./fault.js";

export interface HarmlessEdit {
  readonly name: string;
  readonly apply: (written: WrittenPlan) => WrittenPlan;
}

const eachSession = (
  plan: ScorecardPlan,
  edit: (session: PlanSession) => PlanSession,
): ScorecardPlan => ({
  ...plan,
  weeks: plan.weeks.map((week) => ({ ...week, sessions: week.sessions.map(edit) })),
});

const renamed = ({ plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan: eachSession(plan, (session) => ({ ...session, name: `Ride ${session.id}` })),
  athlete,
});

const WEEKS_LATER = 4;
const later = (date: string) => dateAfter(date, WEEKS_LATER * DAYS_IN_A_WEEK);
const laterIfAny = (date: string | null) => (date === null ? null : later(date));

const laterRule = (rule: AthleteRule): AthleteRule =>
  "from" in rule ? { ...rule, from: laterIfAny(rule.from), to: laterIfAny(rule.to) } : rule;

function laterCard(athlete: AthleteCard): AthleteCard {
  const { goal, today, chosenStart, rules } = athlete;
  return {
    ...athlete,
    rules: rules.map(laterRule),
    goal: goal.kind === "event" ? { ...goal, date: later(goal.date) } : goal,
    ...(today === undefined ? {} : { today: later(today) }),
    ...(chosenStart === undefined ? {} : { chosenStart: later(chosenStart) }),
  };
}

function movedLater({ plan, athlete }: WrittenPlan): WrittenPlan {
  const { weeks } = eachSession(plan, (session) => ({
    ...session,
    date: laterIfAny(session.date),
  }));
  return {
    plan: {
      ...plan,
      weeks: weeks.map((week) => ({ ...week, start: later(week.start), end: later(week.end) })),
    },
    athlete: laterCard(athlete),
  };
}

const withOtherFtp = ({ plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan,
  athlete: { ...athlete, ftpWatts: (athlete.ftpWatts ?? 200) + 60 },
});

const isEasy = (session: PlanSession) =>
  session.role === "training" && effortOf(session, PROVISIONAL_THRESHOLDS) === "not-hard";

export function equalEasyRides({ sessions }: PlanWeek): readonly [PlanSession, PlanSession] | null {
  const easy = sessions.filter(isEasy);
  for (const [index, first] of easy.entries()) {
    const second = easy
      .slice(index + 1)
      .find(({ minutes, date }) => minutes === first.minutes && date !== first.date);
    if (second !== undefined) return [first, second];
  }
  return null;
}

const byDate = (left: PlanSession, right: PlanSession) =>
  (left.date ?? "").localeCompare(right.date ?? "");

function withDaysSwapped(week: PlanWeek): PlanWeek {
  const pair = equalEasyRides(week);
  if (pair === null) return week;
  const [first, second] = pair;
  const others = week.sessions.filter((session) => session !== first && session !== second);
  const swapped = [
    { ...first, date: second.date },
    { ...second, date: first.date },
  ];
  return { ...week, sessions: [...others, ...swapped].sort(byDate) };
}

const withEqualDaysSwapped = ({ plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan: { ...plan, weeks: plan.weeks.map(withDaysSwapped) },
  athlete,
});

const roundedDown = ({ plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan: eachSession(plan, (session) => {
    if (!isEasy(session) || session.steps?.length !== 1) return session;
    const minutes = Math.floor(session.minutes / 5) * 5;
    return withSteps(session, [{ ...session.steps[0], minutes }]);
  }),
  athlete,
});

export const inOtherOrder = ({ plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan: {
    ...plan,
    weeks: plan.weeks.map((week) => ({ ...week, sessions: [...week.sessions].reverse() })),
  },
  athlete,
});

export const HARMLESS_EDITS: readonly HarmlessEdit[] = [
  { name: "rename every session", apply: renamed },
  { name: "move the start and the event 4 weeks later", apply: movedLater },
  { name: "change the threshold power", apply: withOtherFtp },
  { name: "swap two equal easy days", apply: withEqualDaysSwapped },
  { name: "round easy rides down to 5 minutes", apply: roundedDown },
  { name: "turn around the order of the rides in each week", apply: inOtherOrder },
];
