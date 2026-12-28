import type { AthleteCard, AthleteGoal, EventType } from "../athlete.js";
import { holdsDate } from "../civil-date.js";
import type { WorkTargetType } from "../hard-session-type.js";
import { judged, notApplicable, notMeasurable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { exceeds, reaches, shownOutside } from "./amounts.js";
import type { KeySession } from "./key-sessions.js";
import {
  holdsAnUnclearRide,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
  type WeekFacts,
} from "./plan-facts.js";
import { EVENT_TYPE } from "./taper-size.js";

type Focus = Extract<AthleteGoal, { readonly kind: "focus" }>["focus"];
type SpecificWork = readonly WorkTargetType[] | { readonly missing: string } | null;

const LONG_STEADY_WORK: readonly WorkTargetType[] = ["threshold", "over-under"];
const REPEATED_SURGES: readonly WorkTargetType[] = ["vo2max", "anaerobic"];
const CLIMB_LENGTH = { missing: "how long the climbs of the goal are" };
const EVENT_DURATION = { missing: "how long the athlete expects the event to take" };

const FOR_A_FOCUS: Readonly<Record<Focus, SpecificWork>> = {
  "raise-ftp": LONG_STEADY_WORK,
  climbing: CLIMB_LENGTH,
  endurance: { missing: "how long the athlete wants to ride" },
  general: null,
};
const FOR_AN_EVENT: Readonly<Record<EventType, SpecificWork>> = {
  "time-trial": LONG_STEADY_WORK,
  criterium: REPEATED_SURGES,
  "road-race": REPEATED_SURGES,
  "gran-fondo": CLIMB_LENGTH,
  century: EVENT_DURATION,
  "stage-race": EVENT_DURATION,
  ultra: EVENT_DURATION,
};

function specificWorkFor({ goal, eventType }: AthleteCard): SpecificWork {
  if (goal.kind === "focus") return FOR_A_FOCUS[goal.focus];
  return eventType === undefined ? { missing: EVENT_TYPE } : FOR_AN_EVENT[eventType];
}

export const specificWorkLate: PlanCheck = {
  id: "specific-work-late",
  tier: "quality",
  safety: false,
  statement:
    "At least half of the key sessions in the last 4 weeks before the taper are the work the goal needs, and less than a quarter in the first third of the plan.",
  run: (plan, athlete, thresholds) => {
    const { phasesFrom, partsOfAPlan, lateWeeks, lateSpecificFrom, earlySpecificBelow } =
      thresholds.quality;
    const wanted = specificWorkFor(athlete);
    if (wanted === null) return notApplicable("The athlete's goal asks for no kind of work.");
    if ("missing" in wanted) return notMeasurable(wanted.missing);
    if (plan.weeks.length < phasesFrom.value)
      return notApplicable(`The plan is shorter than ${phasesFrom.value} weeks.`);
    const { weeks: allWeeks, eventDate } = planFactsOf(plan, athlete, thresholds);
    const weeks = allWeeks.filter(
      ({ kind, week }) => kind !== "taper" && !holdsDate(week, eventDate),
    );
    const early = weeks.slice(0, Math.floor(plan.weeks.length / partsOfAPlan.value));
    const late = weeks.slice(-lateWeeks.value);
    const keySessionsOf = (part: readonly WeekFacts[]) =>
      part.flatMap(({ keySessions }) => keySessions);
    if (holdsAnUnclearRide([...early, ...late])) return notMeasurable(STEPS_OF_HARD_RIDES);
    if (keySessionsOf(late).length === 0 && keySessionsOf(early).length === 0)
      return notApplicable("The plan has no key session early or late.");
    const shareOf = (sessions: readonly KeySession[]) =>
      sessions.length === 0
        ? 0
        : (sessions.filter(({ type }) => wanted.includes(type)).length * 100) / sessions.length;
    const lateShare = shareOf(keySessionsOf(late));
    const earlyShare = shareOf(keySessionsOf(early));
    const kinds = wanted.join(" or ");
    const violations: Violation[] = [];
    if (!reaches(lateShare, lateSpecificFrom.value))
      violations.push({
        place: weekPlace(late[0].week),
        problem: `too small a share of the key sessions from here to the taper is ${kinds} work, which the goal needs`,
        ...shownOutside(lateShare, { atLeast: lateSpecificFrom.value }),
        unit: lateSpecificFrom.unit,
        source: lateSpecificFrom.source,
      });
    if (reaches(earlyShare, earlySpecificBelow.value) && exceeds(earlyShare, 0))
      violations.push({
        place: weekPlace(early[0].week),
        problem: `too large a share of the key sessions in the first third is ${kinds} work, which belongs late`,
        ...shownOutside(earlyShare, { below: earlySpecificBelow.value }),
        unit: earlySpecificBelow.unit,
        source: earlySpecificBelow.source,
      });
    return judged(violations, 2);
  },
};
