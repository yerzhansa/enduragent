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
const SMALL_CHANGES = [
  { easyMinutes: 0, power: 0, daysLater: 0 },
  { easyMinutes: 1, power: 1, daysLater: 1 },
  { easyMinutes: 0, power: 2, daysLater: 0 },
  { easyMinutes: 1, power: 0, daysLater: 1 },
] as const;

type SmallChange = (typeof SMALL_CHANGES)[number];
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

const isWork = ({ target }: PlanStep) => target.kind === "steady" && target.percent > EASY_UP_TO;

function slightlyChanged(session: PlanSession, { easyMinutes, power }: SmallChange): PlanSession {
  const { steps, minutes } = session;
  if (steps === null) return session;
  if (steps.some(isWork))
    return {
      ...session,
      steps: steps.map((step) =>
        step.target.kind === "steady" && isWork(step)
          ? { ...step, target: { ...step.target, percent: step.target.percent + power } }
          : step,
      ),
    };
  const [first, ...rest] = steps;
  return {
    ...session,
    minutes: minutes + easyMinutes,
    steps: [{ ...first, minutes: first.minutes + easyMinutes }, ...rest],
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
  readonly mustFail: string;
}

export const USELESS_PLANNERS: readonly UselessPlanner[] = [
  {
    name: "the same plan for everyone",
    planner: () => SOUND_PLAN,
    mustFail: "plans-follow-the-athlete",
  },
  {
    name: "one week repeated",
    planner: repeated((session) => session),
    mustFail: "weeks-not-copied",
  },
  {
    name: "one week repeated with small changes",
    planner: repeated((session, week) =>
      slightlyChanged(session, SMALL_CHANGES[week % SMALL_CHANGES.length]),
    ),
    mustFail: "weeks-not-copied",
  },
  {
    name: "random rides that keep every promise",
    planner: randomRides,
    mustFail: "load-ramp",
  },
  {
    name: "a good plan, whoever asks",
    planner: () => PLAN_A.plan,
    mustFail: "plans-follow-the-athlete",
  },
  { name: "today's planner", planner: todaysPlanner, mustFail: "weeks-not-copied" },
];
