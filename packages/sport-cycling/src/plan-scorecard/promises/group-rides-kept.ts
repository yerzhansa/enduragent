import type { AthleteCard } from "../athlete.js";
import { weekdayName, weekdayOf } from "../civil-date.js";
import {
  blockedBy,
  eventDateIn,
  groupRidesOn,
  hardBlockedBy,
  minutesLimitOn,
  type GroupRide,
} from "../day-limits.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, sessionPlace, weekPlace } from "../outcome.js";
import type { PlanSession, PlanWeek } from "../plan.js";
import type { EvidenceSource, PlanCheck, Violation } from "../result.js";
import { groupRideDatesIn, isAthletesOwn, minutesOf, undatedOwnIn } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";

const DAY = "the day of each group ride and event";
const EFFORT = "the effort of a ride that has no steps";

type Kept = "yes" | "no" | "needs-a-day" | "needs-an-effort";

interface GroupWeek {
  readonly week: PlanWeek;
  readonly athlete: AthleteCard;
  readonly thresholds: Thresholds;
  readonly isFull: boolean;
  readonly mayBeFull: boolean;
}

interface Findings {
  readonly compared: number;
  readonly violations: readonly Violation[];
  readonly missing: string | null;
}

function answerOf(rides: readonly GroupRide[]): EvidenceSource {
  const texts = rides.map(
    ({ weekday, minutes, effort }) =>
      `${effort} group ride of ${minutes} minutes on ${weekdayName(weekday)}`,
  );
  return { kind: "athlete-answer", answer: texts.join(" or ") };
}

function groupRidesNamedBy({ rules }: AthleteCard): GroupRide[] {
  return rules.filter((rule): rule is GroupRide => rule.kind === "group-ride");
}

function namedOnlyThese(athlete: AthleteCard): EvidenceSource {
  const named = groupRidesNamedBy(athlete);
  return named.length === 0 ? { kind: "athlete-answer", answer: "no group ride" } : answerOf(named);
}

function shortestFor(asked: GroupRide, date: string, athlete: AthleteCard): number {
  return Math.min(
    asked.minutes,
    athlete.longestRideMinutes,
    minutesLimitOn(athlete, date)?.minutes ?? Number.POSITIVE_INFINITY,
  );
}

function minutesKept(
  asked: GroupRide,
  ride: PlanSession,
  date: string,
  { athlete, isFull, mayBeFull }: GroupWeek,
): Kept {
  if (ride.minutes > asked.minutes) return "no";
  if (isFull || ride.minutes >= shortestFor(asked, date, athlete)) return "yes";
  return mayBeFull ? "needs-a-day" : "no";
}

function effortKept(
  asked: GroupRide,
  ride: PlanSession,
  date: string,
  { athlete, thresholds }: GroupWeek,
): Kept {
  const effort = effortOf(ride, thresholds);
  if (effort === "unknown") return "needs-an-effort";
  const wanted = asked.effort === "hard" && hardBlockedBy(athlete, date) === null;
  return wanted === (effort === "hard") ? "yes" : "no";
}

function rideOn(date: string, ride: PlanSession, group: GroupWeek): Omit<Findings, "compared"> {
  const { week, athlete } = group;
  const answers = groupRidesOn(athlete, weekdayOf(date));
  const compared = answers.map((asked) => ({
    asked,
    kept: [minutesKept(asked, ride, date, group), effortKept(asked, ride, date, group)] as const,
  }));
  if (compared.some(({ kept }) => kept.every((part) => part === "yes")))
    return { violations: [], missing: null };
  const open = compared.find(({ kept }) => !kept.includes("no"));
  if (open !== undefined)
    return {
      violations: [],
      missing: open.kept.includes("needs-a-day") ? DAY : EFFORT,
    };

  const closest = compared.find(({ kept }) => kept.some((part) => part !== "no")) ?? compared[0];
  const [minutes, effort] = closest.kept;
  const place = sessionPlace(week, ride);
  const source = answerOf(answers);
  const violations: Violation[] = [];
  if (minutes === "no")
    violations.push({
      place,
      problem: "the group ride does not have the minutes the athlete confirmed",
      measured: ride.minutes,
      expected: {
        atLeast: shortestFor(closest.asked, date, athlete),
        atMost: closest.asked.minutes,
      },
      unit: "minutes",
      source,
    });
  if (effort === "no")
    violations.push({
      place,
      problem: "the group ride does not have the effort the athlete confirmed",
      measured: 0,
      expected: { atLeast: 1 },
      unit: "sessions",
      source,
    });
  return { violations, missing: null };
}

function notOnce(week: PlanWeek, date: string, measured: number, athlete: AthleteCard): Violation {
  return {
    place: weekPlace(week),
    problem: `the athlete's group ride is not on ${date} exactly once`,
    measured,
    expected: { atLeast: 1, atMost: 1 },
    unit: "sessions",
    source: answerOf(groupRidesOn(athlete, weekdayOf(date))),
  };
}

function askedDatesIn(week: PlanWeek, athlete: AthleteCard, eventDate: string | null): string[] {
  return groupRideDatesIn(week, athlete).filter(
    (date) =>
      (eventDate === null || date < eventDate) &&
      blockedBy(athlete, date) === null &&
      minutesLimitOn(athlete, date)?.minutes !== 0,
  );
}

function onAskedDates(group: GroupWeek, dates: readonly string[]): Findings {
  const { week, athlete, isFull, mayBeFull } = group;
  const withoutADay = undatedOwnIn(week).filter(({ role }) => role === "group-ride").length;
  const violations: Violation[] = [];
  let missing: string | null = null;
  let empty = 0;
  for (const date of dates) {
    const rides = week.sessions.filter((ride) => ride.role === "group-ride" && ride.date === date);
    const [ride] = rides;
    if (rides.length === 1 && ride !== undefined) {
      const found = rideOn(date, ride, group);
      violations.push(...found.violations);
      missing ??= found.missing;
    } else if (rides.length > 1) violations.push(notOnce(week, date, rides.length, athlete));
    else if (!isFull) {
      empty += 1;
      if (empty > withoutADay && !mayBeFull) violations.push(notOnce(week, date, 0, athlete));
      else missing ??= DAY;
    }
  }
  return { compared: dates.length, violations, missing };
}

function nobodyNamed({ week, athlete }: GroupWeek): Findings {
  const rides = week.sessions.filter(({ role }) => role === "group-ride");
  const free = groupRideDatesIn(week, athlete).filter(
    (date) => !rides.some((ride) => ride.date === date),
  ).length;
  const unnamed = [
    ...rides.filter((ride) => ride.date !== null && !isAthletesOwn(ride, athlete)),
    ...rides.filter((ride) => ride.date === null).slice(free),
  ];
  const undated = rides.some((ride) => ride.date === null);
  return {
    compared: rides.length,
    violations: unnamed.map((ride) => ({
      place: sessionPlace(week, ride),
      problem: "the plan calls the ride a group ride, but the athlete named none for this day",
      measured: 1,
      expected: { atMost: 0 },
      unit: "sessions",
      source: namedOnlyThese(athlete),
    })),
    missing: undated ? DAY : null,
  };
}

export const groupRidesKept: PlanCheck = {
  id: "group-rides-kept",
  tier: "promise",
  safety: false,
  statement:
    "Each group ride is on its weekday every week, as long and as hard as the athlete confirmed, unless the athlete's own limits leave no room; the plan holds no other group ride.",
  run: (plan, athlete, thresholds) => {
    const eventDate = eventDateIn(plan, athlete);
    const findings = plan.weeks.flatMap((week) => {
      const own = week.sessions.filter((session) => isAthletesOwn(session, athlete));
      const dated = minutesOf(own);
      const group: GroupWeek = {
        week,
        athlete,
        thresholds,
        isFull: dated >= athlete.weeklyMinutesLimit,
        mayBeFull: dated + minutesOf(undatedOwnIn(week)) >= athlete.weeklyMinutesLimit,
      };
      return [onAskedDates(group, askedDatesIn(week, athlete, eventDate)), nobodyNamed(group)];
    });
    const compared = findings.reduce((sum, part) => sum + part.compared, 0);
    if (compared === 0) return notApplicable("The athlete has no group ride in this plan.");
    return judged(
      findings.flatMap(({ violations }) => violations),
      compared,
      findings.map(({ missing }) => missing).find((missing) => missing !== null) ?? null,
    );
  },
};
