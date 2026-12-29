import { judged, notApplicable, notMeasurable, sessionPlace, weekPlace } from "../outcome.js";
import type { PlanSession } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { sessionsOf } from "../sessions.js";
import { holdsAnUnclearRide, planFactsOf, STEPS_OF_HARD_RIDES } from "./plan-facts.js";

const reasonOf = ({ claimedPurpose }: PlanSession) => (claimedPurpose ?? "").trim();

export const keySessionsSayWhy: PlanCheck = {
  id: "key-sessions-say-why",
  tier: "quality",
  safety: false,
  statement:
    "Each key session states a reason, and at most two key sessions of a week share the same one.",
  run: (plan, athlete, thresholds) => {
    const { weeks } = planFactsOf(plan, athlete, thresholds);
    const keySessions = weeks.flatMap((facts) => facts.keySessions);
    const missing = holdsAnUnclearRide(weeks) ? STEPS_OF_HARD_RIDES : null;
    if (keySessions.length === 0 && missing === null)
      return notApplicable("The plan has no key session.");
    if (sessionsOf(plan).every(({ session }) => session.claimedPurpose === null))
      return notMeasurable("the reason for each session, which this plan does not state");
    const { value, unit, source } = thresholds.quality.sameReasonUpTo;
    const silent = keySessions
      .filter(({ session }) => reasonOf(session) === "")
      .map(({ week, session }): Violation => ({
        place: sessionPlace(week, session),
        problem: "the key session states no reason",
        measured: 0,
        expected: { atLeast: 1 },
        unit,
        source,
      }));
    const repeated = plan.weeks.flatMap((week): Violation[] => {
      const reasons = keySessions
        .filter((each) => each.week === week)
        .map(({ session }) => reasonOf(session));
      return [...new Set(reasons)].flatMap((reason) => {
        const measured = reasons.filter((each) => each === reason).length;
        if (reason === "" || measured <= value) return [];
        return [
          {
            place: weekPlace(week),
            problem: `too many key sessions of the week share the reason "${reason}"`,
            measured,
            expected: { atMost: value },
            unit,
            source,
          },
        ];
      });
    });
    return judged([...silent, ...repeated], keySessions.length, missing);
  },
};
