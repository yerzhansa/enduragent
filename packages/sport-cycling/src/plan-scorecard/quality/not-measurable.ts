import { notApplicable, notMeasurable } from "../outcome.js";
import type { PlanCheck } from "../result.js";

export const firstWeekHardDays: PlanCheck = {
  id: "first-week-hard-days",
  tier: "quality",
  safety: true,
  statement: "The first week has at most one hard day more than the athlete's recent weeks.",
  run: () => notMeasurable("how many hard days a week the athlete rode in recent weeks"),
};

export const fitnessBelowCeiling: PlanCheck = {
  id: "fitness-below-ceiling",
  tier: "quality",
  safety: false,
  statement:
    "The fitness the plan leads to stays below what the athlete's hours can hold. The hours themselves are kept by the promises weekly-hours, day-minutes and longest-ride.",
  run: () => notMeasurable("the athlete's long-term training load today"),
};

export const longRideBelowEventCap: PlanCheck = {
  id: "long-ride-below-event-cap",
  tier: "quality",
  safety: false,
  statement: "The longest ride is no longer than the event needs.",
  run: (_plan, { goal }) =>
    goal.kind === "event"
      ? notMeasurable("how long the athlete expects the event to take")
      : notApplicable("The athlete has no event."),
};

export const goalInReach: PlanCheck = {
  id: "goal-in-reach",
  tier: "quality",
  safety: false,
  statement:
    "When the athlete cannot reach the goal in time, the plan says so and offers a smaller goal or a later date.",
  run: (_plan, { goal }) =>
    notMeasurable(
      goal.kind === "event"
        ? "what the event asks for, such as its distance and climbing"
        : "what the athlete wants to be able to do at the end of the plan",
    ),
};
