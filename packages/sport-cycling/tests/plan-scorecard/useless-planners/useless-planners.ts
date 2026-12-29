import { dateAfter, DAYS_IN_A_WEEK } from "../../../src/plan-scorecard/civil-date.js";
import type {
  PlanSession,
  PlanStep,
  PlanWeek,
  ScorecardPlan,
} from "../../../src/plan-scorecard/plan.js";
import { PLAN_A } from "../plans/plan-a.js";
import { SOUND_PLAN } from "../plans/sound-plan.js";
import { todaysPlanner, type Planner } from "../relations/pair-run.js";
import { randomRides } from "./random-rides.js";

const WEEKS = 12;
const EASY_UP_TO = 75;
const MOST_EASY_MINUTES_ADDED = 3;
const MOST_POINTS_ADDED = 2;

type ChangeSession = (session: PlanSession, week: number) => PlanSession;

function oneWeekRepeated(plan: ScorecardPlan, change: ChangeSession): ScorecardPlan {
  const [first] = plan.weeks;
  const rides = first.sessions.filter(({ role }) => role === "training");
  const weeks = Array.from({ length: WEEKS }, (_, index): PlanWeek => {
    const later = index * DAYS_IN_A_WEEK;
    return {
      ...first,
      number: index + 1,
      start: dateAfter(first.start, later),
      end: dateAfter(first.end, later),
      sessions: rides.map((ride) =>
        change({ ...ride, date: ride.date === null ? null : dateAfter(ride.date, later) }, index),
      ),
    };
  });
  return { ...plan, weeks };
}

const isWork = ({ target }: PlanStep) =>
  (target.kind === "range" && target.high > EASY_UP_TO) ||
  (target.kind === "steady" && target.percent > EASY_UP_TO);

function withMorePower(step: PlanStep, points: number): PlanStep {
  const { target } = step;
  if (target.kind === "steady")
    return { ...step, target: { ...target, percent: target.percent + points } };
  if (target.kind === "range")
    return { ...step, target: { ...target, low: target.low + points, high: target.high + points } };
  return step;
}

function slightlyChanged(session: PlanSession, week: number): PlanSession {
  const { steps, minutes } = session;
  if (steps === null) return session;
  if (steps.some(isWork)) {
    const points = week % (MOST_POINTS_ADDED + 1);
    const changed = steps.map((step) => (isWork(step) ? withMorePower(step, points) : step));
    return { ...session, steps: changed };
  }
  const added = week % (MOST_EASY_MINUTES_ADDED + 1);
  const [first, ...rest] = steps;
  return {
    ...session,
    minutes: minutes + added,
    steps: [{ ...first, minutes: first.minutes + added }, ...rest],
  };
}

const repeated =
  (change: ChangeSession): Planner =>
  (input) => {
    const plan = todaysPlanner(input);
    return plan === null ? null : oneWeekRepeated(plan, change);
  };

export interface UselessPlanner {
  readonly name: string;
  readonly planner: Planner;
  readonly mustFail: readonly string[];
}

export const SMALL_CHANGES = "one week repeated with small changes";
export const TODAYS_PLANNER = "today's planner";

export const USELESS_PLANNERS: readonly UselessPlanner[] = [
  {
    name: "the same plan for everyone",
    planner: () => SOUND_PLAN,
    mustFail: ["plans-follow-the-athlete"],
  },
  {
    name: "one week repeated",
    planner: repeated((session) => session),
    mustFail: ["weeks-not-copied"],
  },
  {
    name: SMALL_CHANGES,
    planner: repeated(slightlyChanged),
    mustFail: ["weeks-not-copied"],
  },
  {
    name: "random rides that keep every promise",
    planner: randomRides,
    mustFail: ["load-ramp", "plans-follow-the-athlete"],
  },
  {
    name: "a good plan, whoever asks",
    planner: () => PLAN_A.plan,
    mustFail: ["plans-follow-the-athlete"],
  },
  { name: TODAYS_PLANNER, planner: todaysPlanner, mustFail: ["weeks-not-copied"] },
];
