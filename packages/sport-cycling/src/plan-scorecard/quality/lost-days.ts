import type { AthleteCard, AthleteRule } from "../athlete.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, sum } from "./amounts.js";
import type { PlanFacts, WeekFacts } from "./plan-facts.js";
import { roomOfDays } from "./room.js";

export interface LostDays {
  readonly backIn: WeekFacts | undefined;
  readonly mostMinutes: number;
  readonly mostShare: number;
}

const hasDates = (rule: AthleteRule): boolean =>
  "from" in rule && (rule.from !== null || rule.to !== null);

export function daysLostInTheFirstWeek(
  { weeks, loading }: PlanFacts,
  athlete: AthleteCard,
  thresholds: Thresholds,
): LostDays {
  const [first] = weeks;
  const rules = athlete.rules.filter((rule) => !hasDates(rule));
  const usual = roomOfDays(first.week, { ...athlete, rules }, thresholds);
  const longestRide = Math.max(...weeks.flatMap(({ rides }) => rides.map((ride) => ride.minutes)));
  const isReached = (minutes: number) =>
    reaches(longestRide * 100, minutes * thresholds.quality.atHoursLimitFrom.value);
  const sharesLostIn = ({ roomOnWeekday }: WeekFacts): number[] =>
    [...usual.roomOnWeekday].map(([weekday, usualMinutes]) => {
      const minutes = roomOnWeekday.get(weekday) ?? 0;
      return isReached(minutes) ? 1 - minutes / usualMinutes : 0;
    });
  return {
    backIn: loading.find(
      (week) =>
        week.week.number > first.week.number && sharesLostIn(week).every((share) => share === 0),
    ),
    mostMinutes: sum(usual.roomPerDay) - sum(first.roomPerDay),
    mostShare: Math.max(0, ...sharesLostIn(first)),
  };
}
