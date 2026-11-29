import type {
  PlanCalendarPlannedStep,
  PlanCalendarRideHeartRate,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type {
  DifferenceCell,
  DoneCell,
  PlannedCell,
  RowLabel,
  UnderLine,
} from "../../activity-review/planned-done";
import { useCalendarText } from "../calendar/calendar-text";

export interface PlannedDoneText {
  length(seconds: number): string;
  clock(seconds: number): string;
  watts(value: number): string;
  label(label: RowLabel): readonly string[];
  planned(cell: PlannedCell): string;
  done(cell: DoneCell): string;
  difference(cell: DifferenceCell): string;
  underLine(line: Exclude<UnderLine, null>): string;
  heartRate(planned: number, done: number, heartRate: PlanCalendarRideHeartRate): string;
}

const SECONDS_PER_MINUTE = 60;
const MINUTE_SECONDS_UNTIL = 10 * SECONDS_PER_MINUTE;
const MINUTES_UNTIL = 60;
const MOST_REPS_LISTED = 6;

const DASHES = /[-\u2010\u2012-\u2014\u301c\uff5e]/gu;

function joined(text: string): string {
  return text.replace(DASHES, "\u2060$&\u2060");
}

function unbroken(text: string): string {
  return joined(text.replaceAll(" ", "\u00a0"));
}

function numbered(label: string): readonly string[] {
  return joined(label)
    .split(/ (?=\d)/u)
    .map((run, index) => (index === 0 ? run : `\u00a0${run}`));
}

export function usePlannedDoneText(): PlannedDoneText {
  const { say, format } = usePhrasebook();
  const calendar = useCalendarText();
  const whole = (value: number) => format.number(value, { useGrouping: false });
  const number = (value: number) => unbroken(format.number(value, { maximumFractionDigits: 0 }));
  const watts = (value: number) =>
    unbroken(
      say("activity.review.stats.watts", {
        watts: format.number(value, { maximumFractionDigits: 0 }),
      }),
    );
  const spokenLength = (seconds: number): string => {
    if (seconds < SECONDS_PER_MINUTE) {
      return say("activity.review.planned.length.seconds", { seconds: whole(seconds) });
    }
    if (seconds < MINUTE_SECONDS_UNTIL) {
      const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
      const rest = seconds % SECONDS_PER_MINUTE;
      return rest === 0
        ? say("activity.review.planned.length.minutes", { minutes: whole(minutes) })
        : say("activity.review.planned.length.minutesSeconds", {
            minutes: whole(minutes),
            seconds: whole(rest),
          });
    }
    const minutes = Math.round(seconds / SECONDS_PER_MINUTE);
    return minutes < MINUTES_UNTIL
      ? say("activity.review.planned.length.minutes", { minutes: whole(minutes) })
      : calendar.duration(seconds);
  };
  const length = (seconds: number): string => unbroken(spokenLength(seconds));
  const spokenTarget = (step: PlanCalendarPlannedStep): string | null => {
    const planned = step.watts;
    if (planned !== null) {
      switch (planned.kind) {
        case "steady":
          return say("plan.calendar.workout.watts", { watts: whole(planned.watts) });
        case "range":
          return say("plan.calendar.workout.wattsRange", {
            low: whole(planned.low),
            high: whole(planned.high),
          });
        case "ramp":
          return say("plan.calendar.workout.wattsRamp", {
            from: whole(planned.from),
            to: whole(planned.to),
          });
      }
    }
    const percent = step.target;
    switch (percent.kind) {
      case "steady":
        return say("plan.calendar.workout.percent", { percent: whole(percent.percent) });
      case "range":
        return say("plan.calendar.workout.percentRange", {
          low: whole(percent.low),
          high: whole(percent.high),
        });
      case "ramp":
        return say("plan.calendar.workout.percentRamp", {
          from: whole(percent.from),
          to: whole(percent.to),
        });
      case "max":
        return null;
    }
  };
  const target = (step: PlanCalendarPlannedStep): string | null => {
    const text = spokenTarget(step);
    return text === null ? null : unbroken(text);
  };
  const donePower = (values: readonly number[]): string | null => {
    const last = values.at(-1);
    if (last === undefined) return null;
    if (values.length <= MOST_REPS_LISTED) {
      return format.list([...values.slice(0, -1).map(number), watts(last)], {
        type: "conjunction",
        style: "narrow",
      });
    }
    const low = Math.min(...values);
    const high = Math.max(...values);
    return low === high
      ? watts(low)
      : unbroken(say("plan.calendar.workout.wattsRange", { low: whole(low), high: whole(high) }));
  };
  const plannedStep = (step: PlanCalendarPlannedStep, text: string): string => {
    if (step.part === "recovery" || step.part === "cool-down") {
      return say("activity.review.planned.cell.easy", { length: text });
    }
    const goal = target(step);
    if (goal === null) return text;
    return step.part === "warm-up"
      ? say("activity.review.planned.cell.with", { length: text, target: goal })
      : say("activity.review.planned.cell.at", { length: text, target: goal });
  };
  const repeated = (count: number, seconds: number) =>
    say("activity.review.planned.cell.repeat", { times: whole(count), length: length(seconds) });
  const withLoad = (seconds: number | null, load: number | null): string => {
    if (seconds === null) return say("activity.review.stats.notRecorded");
    return load === null
      ? length(seconds)
      : say("activity.review.planned.cell.load", {
          length: length(seconds),
          load: format.number(load, { maximumFractionDigits: 0 }),
        });
  };
  const partLabel = (step: PlanCalendarPlannedStep): string => {
    if (step.target.kind === "max") return say("plan.calendar.workout.part.allOut");
    switch (step.part) {
      case "warm-up":
        return say("plan.calendar.workout.part.warmUp");
      case "main":
        return say("plan.calendar.workout.part.main");
      case "interval":
        return say("plan.calendar.workout.part.interval");
      case "recovery":
        return say("plan.calendar.workout.part.recovery");
      case "cool-down":
        return say("plan.calendar.workout.part.coolDown");
    }
  };
  const repsLabel = (reps: readonly number[]): string => {
    const first = reps[0] ?? 0;
    const last = reps.at(-1) ?? first;
    if (reps.length === 1) return say("activity.review.planned.step.rep", { rep: whole(first) });
    return reps.length === 2
      ? say("activity.review.planned.step.repsTwo", { first: whole(first), second: whole(last) })
      : say("activity.review.planned.step.reps", { first: whole(first), last: whole(last) });
  };
  return {
    length,
    clock: (seconds) =>
      `${whole(Math.floor(seconds / SECONDS_PER_MINUTE))}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}`,
    watts,
    label(label) {
      switch (label.kind) {
        case "step":
          return [partLabel(label.step)];
        case "reps":
          return numbered(repsLabel(label.reps));
        case "recoveries":
          return label.reps.length === 1
            ? numbered(
                say("activity.review.planned.step.recovery", { rep: whole(label.reps[0] ?? 0) }),
              )
            : [say("activity.review.planned.step.recoveries")];
        case "whole":
          return [say("activity.review.planned.step.whole")];
      }
    },
    planned(cell) {
      switch (cell.kind) {
        case "step":
          return plannedStep(cell.step, length(cell.seconds));
        case "repeat":
          return plannedStep(cell.step, repeated(cell.count, cell.step.seconds));
        case "whole":
          return cell.seconds === null ? "" : withLoad(cell.seconds, cell.load);
      }
    },
    done(cell) {
      switch (cell.kind) {
        case "not-done":
          return say("activity.review.planned.notDone");
        case "done": {
          const power = donePower(cell.watts);
          if (power === null) return length(cell.seconds);
          return cell.work
            ? say("activity.review.planned.cell.at", {
                length: length(cell.seconds),
                target: power,
              })
            : say("activity.review.planned.cell.with", {
                length: length(cell.seconds),
                target: power,
              });
        }
        case "repeat":
          return cell.watts === null
            ? repeated(cell.count, cell.seconds)
            : say("activity.review.planned.cell.with", {
                length: repeated(cell.count, cell.seconds),
                target: watts(cell.watts),
              });
        case "whole":
          return withLoad(cell.seconds, cell.load);
      }
    },
    difference(cell) {
      switch (cell.kind) {
        case "as-planned":
          return say("activity.review.planned.diff.asPlanned");
        case "not-done":
          return unbroken(say("activity.review.planned.notDone"));
        case "unknown":
          return "";
        case "off": {
          const lengthText =
            cell.length === null
              ? null
              : unbroken(
                  cell.length.kind === "short"
                    ? say("activity.review.planned.diff.short", {
                        length: spokenLength(cell.length.seconds),
                      })
                    : say("activity.review.planned.diff.long", {
                        length: spokenLength(cell.length.seconds),
                      }),
                );
          const powerText =
            cell.power === null
              ? null
              : unbroken(
                  cell.power.kind === "below"
                    ? say("activity.review.planned.diff.below", { watts: whole(cell.power.watts) })
                    : say("activity.review.planned.diff.above", { watts: whole(cell.power.watts) }),
                );
          if (lengthText !== null && powerText !== null) {
            return say("activity.review.planned.diff.both", {
              length: lengthText,
              power: powerText,
            });
          }
          return lengthText ?? powerText ?? say("activity.review.planned.diff.asPlanned");
        }
      }
    },
    underLine(line) {
      switch (line) {
        case "reading":
          return say("activity.review.planned.line.reading");
        case "failed":
          return say("activity.review.planned.line.failed");
        case "one-lap":
          return say("activity.review.planned.line.oneLap");
        case "no-laps":
          return say("activity.review.planned.line.noLaps");
        case "laps-dont-match":
          return say("activity.review.planned.line.lapsDontMatch");
        case "no-power-or-heart-rate":
          return say("activity.review.planned.line.noPowerOrHeartRate");
        case "no-heart-rate-zones":
          return say("activity.review.planned.line.noHeartRateZones");
        case "no-power-over-time":
          return say("activity.review.planned.line.noPowerOverTime");
        case "ftp-test":
          return say("activity.review.planned.heartRate.ftpTest");
      }
    },
    heartRate(planned, done, heartRate) {
      const values = {
        planned: length(planned),
        done: length(done),
        percent: whole(heartRate.percent),
      };
      return heartRate.fromZone === heartRate.toZone
        ? say("activity.review.planned.heartRate.zone", {
            ...values,
            zone: whole(heartRate.fromZone),
          })
        : say("activity.review.planned.heartRate.zones", {
            ...values,
            from: whole(heartRate.fromZone),
            to: whole(heartRate.toZone),
          });
    },
  };
}
