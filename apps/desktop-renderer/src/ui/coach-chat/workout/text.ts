import type { WorkoutFacts, WorkoutStepView } from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { dateKeyOf } from "../../../coach-chat/rows";
import { useCalendarText } from "../../calendar/calendar-text";

export type Power = NonNullable<WorkoutFacts["power"]>;
export type PowerUnit = Power["unit"];
export type Step = Extract<WorkoutStepView, { kind: "step" }>;

const CAPTION: Readonly<Record<PowerUnit, CatalogKey>> = {
  watts: "coachChat.workout.chartWatts",
  percent_ftp: "coachChat.workout.chartFtp",
  zone: "coachChat.workout.chartZone",
};

const INTENT: Readonly<Record<Step["intent"], CatalogKey>> = {
  warmup: "coachChat.workout.intent.warmup",
  work: "coachChat.workout.intent.work",
  recovery: "coachChat.workout.intent.recovery",
  cooldown: "coachChat.workout.intent.cooldown",
  steady: "coachChat.workout.intent.steady",
};

const NUMBER: Readonly<Record<number, CatalogKey>> = {
  2: "coachChat.workout.number.two",
  3: "coachChat.workout.number.three",
  4: "coachChat.workout.number.four",
  5: "coachChat.workout.number.five",
  6: "coachChat.workout.number.six",
  7: "coachChat.workout.number.seven",
  8: "coachChat.workout.number.eight",
  9: "coachChat.workout.number.nine",
  10: "coachChat.workout.number.ten",
};

/** The steps in the order they run, with each repeat written out. */
export function runOrder(steps: readonly WorkoutStepView[]): Step[] {
  return steps.flatMap((step) =>
    step.kind === "step"
      ? [step]
      : Array.from({ length: step.times }, () => runOrder(step.steps)).flat(),
  );
}

function sameShape(a: readonly WorkoutStepView[], b: readonly WorkoutStepView[]): boolean {
  return (
    a.length === b.length &&
    a.every((step, index) => {
      const other = b[index];
      if (other === undefined || other.kind !== step.kind) return false;
      return step.kind === "step" || sameShape(step.steps, (other as typeof step).steps);
    })
  );
}

export function sameSteps(a: readonly WorkoutStepView[], b: readonly WorkoutStepView[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function useWorkoutText() {
  const { say, format } = usePhrasebook();
  const calendar = useCalendarText();
  const number = (value: number) => format.number(value, { useGrouping: false });
  const day = (date: string) => calendar.weekdayDayMonth(dateKeyOf(date));

  const duration = (seconds: number): string => {
    const minutes = Math.round(seconds / 60);
    return minutes >= 60 && minutes % 60 === 0
      ? say("coachChat.workout.hours", { hours: minutes / 60 })
      : calendar.duration(seconds);
  };

  const amount = (unit: PowerUnit, low: number, high: number): string => {
    const [one, range]: [CatalogKey, CatalogKey] =
      unit === "watts"
        ? ["coachChat.workout.watts", "coachChat.workout.wattsRange"]
        : unit === "percent_ftp"
          ? ["coachChat.workout.percent", "coachChat.workout.percentRange"]
          : ["coachChat.workout.zone", "coachChat.workout.zoneRange"];
    return low === high
      ? say(one, { watts: number(low), percent: number(low), zone: number(low) })
      : say(range, { low: number(low), high: number(high) });
  };

  const target = (step: Step): string => {
    const { target } = step;
    const text =
      target.kind === "free"
        ? say("coachChat.workout.freeRide")
        : target.kind === "max"
          ? say("coachChat.workout.maxEffort")
          : target.kind === "steady"
            ? amount(target.unit, target.low, target.high)
            : say(
                target.unit === "watts"
                  ? "coachChat.workout.wattsRamp"
                  : target.unit === "percent_ftp"
                    ? "coachChat.workout.percentRamp"
                    : "coachChat.workout.zoneRamp",
                { from: number(target.from), to: number(target.to) },
              );
    const rpm = step.cadenceRpm;
    if (rpm === null) return text;
    const cadence =
      rpm.low === rpm.high ? number(rpm.low) : `${number(rpm.low)}–${number(rpm.high)}`;
    return say("coachChat.workout.cadence", { target: text, cadence });
  };

  const stepName = (step: Step) => step.label ?? say(INTENT[step.intent]);

  /** What changed between two versions of a workout, as the board writes it: "Repeats 4 → 2". */
  const changes = (
    before: WorkoutFacts,
    after: WorkoutFacts,
    withDuration: boolean,
  ): string | null => {
    const parts: string[] = [];
    const differenceOf = (label: string, from: string, to: string) =>
      parts.push(say("coachChat.workout.differenceOf", { label, before: from, after: to }));
    if (withDuration && before.durationSeconds !== after.durationSeconds) {
      differenceOf(
        say("coachChat.workout.duration"),
        duration(before.durationSeconds),
        duration(after.durationSeconds),
      );
    }
    const walk = (from: readonly WorkoutStepView[], to: readonly WorkoutStepView[]) =>
      from.forEach((step, index) => {
        const next = to[index];
        if (next === undefined) return;
        if (step.kind === "repeat" && next.kind === "repeat") {
          if (step.times !== next.times) {
            differenceOf(say("coachChat.workout.repeats"), number(step.times), number(next.times));
          }
          walk(step.steps, next.steps);
        } else if (step.kind === "step" && next.kind === "step" && step.seconds !== next.seconds) {
          differenceOf(stepName(next), duration(step.seconds), duration(next.seconds));
        }
      });
    if (sameShape(before.steps, after.steps)) walk(before.steps, after.steps);
    return parts.length === 0 ? null : parts.join(" · ");
  };

  return {
    say,
    day,
    duration,
    clock: (seconds: number) => {
      const minutes = Math.round(seconds / 60);
      return `${number(Math.floor(minutes / 60))}:${String(minutes % 60).padStart(2, "0")}`;
    },
    power: (power: Power) =>
      power.unit === "percent_ftp"
        ? say("coachChat.workout.ofFtp", { percent: amount(power.unit, power.low, power.high) })
        : amount(power.unit, power.low, power.high),
    load: (load: number) => number(load),
    caption: (unit: PowerUnit) => say(CAPTION[unit]),
    target,
    stepName,
    changes,
    count: (count: number) => {
      const key = NUMBER[count];
      return key === undefined ? number(count) : say(key);
    },
    dates(dates: readonly string[]): string {
      const sorted = [...dates].sort();
      const first = sorted[0] ?? "";
      const last = sorted.at(-1) ?? first;
      if (first === last) return day(first);
      const start = dateKeyOf(first);
      const sameMonth = first.slice(0, 7) === last.slice(0, 7);
      return say("coachChat.workout.dateRange", {
        start: sameMonth ? calendar.weekdayDay(start) : calendar.weekdayDayMonth(start),
        end: day(last),
      });
    },
  };
}

export type WorkoutText = ReturnType<typeof useWorkoutText>;
