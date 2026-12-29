import type { AthleteCard, AthleteRule, DateWindow } from "../../../src/plan-scorecard/athlete.js";
import { weekdayName } from "../../../src/plan-scorecard/civil-date.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import type { WrittenPlan } from "../plans/written-plan.js";

const FOCUS = {
  "raise-ftp": "a higher FTP",
  endurance: "endurance",
  climbing: "climbing",
  general: "general fitness",
} as const;

const RIDING = {
  regular: "rides regularly",
  occasional: "rides now and then",
  "starting-again": "starts riding again",
} as const;

const hoursText = (minutes: number) => `${Number((minutes / 60).toFixed(1))} hours`;
const listText = (items: readonly string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

function weeksText({ from, to }: DateWindow, { weeks }: ScorecardPlan): string {
  const among = weeks.filter(
    ({ start, end }) => (from === null || end >= from) && (to === null || start <= to),
  );
  if (among.length === 0) return "outside the plan";
  const [first, last] = [among[0].number, among[among.length - 1].number];
  return first === last ? `in week ${first}` : `in weeks ${first} to ${last}`;
}

function limitText(rule: AthleteRule, plan: ScorecardPlan): string {
  switch (rule.kind) {
    case "weekday-blocked":
      return `no riding on ${weekdayName(rule.weekday)}`;
    case "weekday-minutes":
      return `at most ${rule.minutes} minutes on ${weekdayName(rule.weekday)}`;
    case "weekday-without-hard":
      return `no hard riding on ${weekdayName(rule.weekday)}`;
    case "dates-blocked":
      return `days off ${weeksText(rule, plan)}`;
    case "dates-minutes":
      return `days with at most ${rule.minutes} minutes ${weeksText(rule, plan)}`;
    case "dates-without-hard":
      return `days without hard riding ${weeksText(rule, plan)}`;
    case "group-ride":
      return `own group ride on ${weekdayName(rule.weekday)}, ${rule.minutes} minutes, ${rule.effort}`;
  }
}

function goalText({ goal, eventType }: AthleteCard, plan: ScorecardPlan): string {
  if (goal.kind === "focus") return `Goal: ${FOCUS[goal.focus]}.`;
  const type = eventType === undefined ? "" : `, a ${eventType.replaceAll("-", " ")}`;
  return `Goal: an event ${weeksText({ from: goal.date, to: goal.date }, plan)}${type}.`;
}

function recentText(athlete: AthleteCard): string {
  const { recentRiding, recentWeeklyMinutes, longestRecentRideMinutes, weeksOff } = athlete;
  const known = [
    ...(weeksOff === undefined ? [] : [`${weeksOff} weeks off`]),
    ...(recentWeeklyMinutes === undefined ? [] : [`${recentWeeklyMinutes} minutes a week`]),
    ...(longestRecentRideMinutes === undefined
      ? []
      : [`longest ride ${longestRecentRideMinutes} minutes`]),
  ];
  const lately = known.length === 0 ? "" : ` Lately: ${known.join(", ")}.`;
  return `The athlete ${RIDING[recentRiding]}.${lately}`;
}

export function athleteText({ plan, athlete }: WrittenPlan): string {
  const { rideDays, maxHardSessionsPerWeek: mostHard, rules } = athlete;
  const days =
    rideDays.kind === "flexible"
      ? "the rides have no fixed day"
      : `rides on ${listText(rideDays.weekdays.map(weekdayName))}`;
  const limits = [
    ...(mostHard === null ? [] : [`at most ${mostHard} hard rides a week`]),
    ...(athlete.testFirst === true ? ["a fitness test first"] : []),
    ...rules.map((rule) => limitText(rule, plan)),
  ];
  return [
    goalText(athlete, plan),
    `At most ${hoursText(athlete.weeklyMinutesLimit)} a week and ${hoursText(athlete.longestRideMinutes)} a ride; ${days}.`,
    ...(limits.length === 0 ? [] : [`Also asked for: ${limits.join("; ")}.`]),
    recentText(athlete),
  ].join(" ");
}
