import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { dateAfter, daysFrom } from "../../../src/plan-scorecard/civil-date.js";
import type {
  PlanSession,
  PlanStep,
  PlanWeek,
  ScorecardPlan,
  StepTarget,
} from "../../../src/plan-scorecard/plan.js";
import { sessionOf, type WrittenPlan, type WrittenRide } from "../plans/written-plan.js";
import { PROVING_PLAN } from "./proving-plan.js";

export interface MustFire {
  readonly checkId: string;
  readonly week: number | null;
}

export interface FaultCase {
  readonly strength: string;
  readonly base?: WrittenPlan;
  readonly broken: WrittenPlan;
  readonly mustFire: readonly MustFire[];
}

export interface Fault {
  readonly id: string;
  readonly breaks: string;
  readonly mayFire: readonly string[];
  readonly cases: readonly FaultCase[];
}

export const fires = (checkId: string, ...weeks: readonly (number | null)[]): MustFire[] =>
  weeks.map((week) => ({ checkId, week }));

type SessionEdit = (session: PlanSession, week: PlanWeek) => PlanSession;

export const LOADING_WEEKS = [1, 2, 3, 5, 6, 7, 9, 10];
export const ALL_WEEKS = PROVING_PLAN.plan.weeks.map(({ number }) => number);

export const weekOf = (number: number, plan: ScorecardPlan = PROVING_PLAN.plan): PlanWeek =>
  plan.weeks[number - 1];

export function inWeeks(
  numbers: readonly number[],
  edit: (week: PlanWeek) => PlanWeek,
  plan: ScorecardPlan = PROVING_PLAN.plan,
): ScorecardPlan {
  return {
    ...plan,
    weeks: plan.weeks.map((week) => (numbers.includes(week.number) ? edit(week) : week)),
  };
}

export function inSessions(
  numbers: readonly number[],
  edit: SessionEdit,
  plan: ScorecardPlan = PROVING_PLAN.plan,
): ScorecardPlan {
  return inWeeks(
    numbers,
    (week) => ({ ...week, sessions: week.sessions.map((session) => edit(session, week)) }),
    plan,
  );
}

export const planned = (plan: ScorecardPlan, athlete: Partial<AthleteCard> = {}): WrittenPlan => ({
  plan,
  athlete: { ...PROVING_PLAN.athlete, ...athlete },
});

export const isEvent = ({ role }: PlanSession) => role === "event";
export const isTest = ({ role }: PlanSession) => role === "fitness-test";
export const isLongRide = ({ name }: PlanSession) => name === "Long ride";
export const isVo2max = ({ name }: PlanSession) => name.startsWith("VO2max");
export const isKeySession = (session: PlanSession) =>
  /^(?:Sweet spot|Threshold|Over-unders|VO2max)/u.test(session.name);
export const isEasyRide = (session: PlanSession) =>
  !isKeySession(session) && !isTest(session) && !isEvent(session);

export function withSteps(session: PlanSession, steps: readonly PlanStep[]): PlanSession {
  return { ...session, steps, minutes: steps.reduce((sum, { minutes }) => sum + minutes, 0) };
}

export function longer(session: PlanSession, factor: number): PlanSession {
  if (isEvent(session) || session.steps === null) return session;
  return withSteps(
    session,
    session.steps.map((step) => ({ ...step, minutes: step.minutes * factor })),
  );
}

export const lasting = (session: PlanSession, minutes: number): PlanSession =>
  longer(session, minutes / session.minutes);

export const longerWeeks = (
  numbers: readonly number[],
  factor: number,
  plan: ScorecardPlan = PROVING_PLAN.plan,
): ScorecardPlan => inSessions(numbers, (session) => longer(session, factor), plan);

export function withPower(session: PlanSession, change: (percent: number) => number): PlanSession {
  const changed = (target: StepTarget): StepTarget =>
    target.kind === "steady" ? { kind: "steady", percent: change(target.percent) } : target;
  return {
    ...session,
    steps: session.steps?.map((step) => ({ ...step, target: changed(step.target) })) ?? null,
  };
}

export const riddenEasily = (session: PlanSession): PlanSession =>
  withSteps({ ...session, name: "Easy ride" }, [
    { minutes: session.minutes, target: { kind: "steady", percent: 65 } },
  ]);

const dayOf = (week: PlanWeek, { date }: PlanSession) =>
  date === null ? null : daysFrom(week.start, date);

const movedTo = (week: PlanWeek, day: number | null, content: PlanSession): PlanSession => ({
  ...content,
  id: `week-${week.number}-day-${day === null ? "any" : day + 1}`,
  date: day === null ? null : dateAfter(week.start, day),
});

export function copiedOnto(
  from: number,
  onto: readonly number[],
  plan: ScorecardPlan = PROVING_PLAN.plan,
): ScorecardPlan {
  const original = weekOf(from, plan);
  return inWeeks(
    onto,
    (week) => ({
      ...week,
      sessions: original.sessions.map((session) =>
        movedTo(week, dayOf(original, session), session),
      ),
    }),
    plan,
  );
}

type ContentOf = Readonly<Record<number, number>>;

export function withSessionsOf(
  weeks: ContentOf,
  isMoved: (session: PlanSession) => boolean,
  plan: ScorecardPlan = PROVING_PLAN.plan,
): ScorecardPlan {
  return inSessions(
    Object.keys(weeks).map(Number),
    (session, week) => {
      if (!isMoved(session)) return session;
      const original = weekOf(weeks[week.number], plan);
      const content = original.sessions.find(
        (each) => isMoved(each) && dayOf(original, each) === dayOf(week, session),
      );
      return content === undefined ? session : movedTo(week, dayOf(week, session), content);
    },
    plan,
  );
}

export function withRide(
  week: PlanWeek,
  ride: WrittenRide,
  replaced: (session: PlanSession) => boolean = () => false,
): PlanWeek {
  const added = {
    ...sessionOf(ride, week.number, week.start),
    claimedPurpose: "A ride for this test",
  };
  const kept = week.sessions.filter((session) => !replaced(session));
  return {
    ...week,
    sessions: [...kept, added].sort((left, right) =>
      (left.date ?? "").localeCompare(right.date ?? ""),
    ),
  };
}

export const onWeekday = (weekday: number) => (session: PlanSession) =>
  session.id.endsWith(`-day-${weekday}`);
