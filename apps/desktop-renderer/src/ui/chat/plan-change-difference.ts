import type { Phrasebook } from "@enduragent/i18n/messages";
import type {
  PlanChangeIntent,
  PlanChangeModel,
  PlanChangeWorkout,
} from "@enduragent/coach-contract";

const LIMIT_CHANGES: ReadonlySet<PlanChangeModel["intent"]["kind"]> = new Set([
  "weekday-duration",
  "weekday-unavailable",
  "hard-weekday",
  "weekly-duration",
  "longest-workout",
  "easy-ride",
  "supporting-event",
] satisfies PlanChangeIntent["kind"][]);

function workoutValue(
  workout: PlanChangeWorkout | null,
  { say, format }: Phrasebook,
  formatCivilDate: (value: string) => string,
): string {
  if (workout === null) return say("chat.planChange.notInPlan");
  const date =
    workout.date === null ? say("chat.planChange.undated") : formatCivilDate(workout.date);
  return say(
    workout.power === null ? "chat.planChange.workoutValue" : "chat.planChange.workoutPower",
    {
      date,
      minutes: format.number(workout.minutes, { useGrouping: false }),
      watts: workout.power === null ? "" : format.number(workout.power, { useGrouping: false }),
    },
  );
}

export function differenceText(
  change: Pick<PlanChangeModel, "intent">,
  row: PlanChangeModel["diff"][number],
  phrasebook: Phrasebook,
  formatCivilDate: (value: string) => string,
): string {
  const { say } = phrasebook;
  const { before, after } = row;
  if (before?.kind === "ftp-test" && LIMIT_CHANGES.has(change.intent.kind)) {
    if (after === null)
      return row.reason === "race-window"
        ? say("chat.planChange.ftpTestRemovedRaceWindow")
        : row.reason === "weekly-hours"
          ? say("chat.planChange.ftpTestRemovedWeeklyHours")
          : row.reason === "hard-week-done"
            ? say("chat.planChange.ftpTestRemovedHardWeekDone")
            : say("chat.planChange.ftpTestRemoved");
    if (after.date !== null && after.date !== before.date)
      return say("chat.planChange.ftpTestMoved", { date: formatCivilDate(after.date) });
  }
  return say(
    before && after && before.name !== after.name
      ? "chat.planChange.renamedDifference"
      : "chat.planChange.difference",
    {
      before: workoutValue(before, phrasebook, formatCivilDate),
      after: workoutValue(after, phrasebook, formatCivilDate),
      name: after?.name ?? "",
    },
  );
}
